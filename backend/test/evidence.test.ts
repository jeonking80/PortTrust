import { appendFileSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, unlinkSync, chmodSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { EvidenceStorage } from '../src/evidence';

const MSP = 'TerminalOrgMSP';
let root: string;
let storage: EvidenceStorage;
beforeEach(() => { root = mkdtempSync(path.join(tmpdir(), 'porttrust-')); storage = new EvidenceStorage(root); });
afterEach(() => rmSync(root, { recursive: true, force: true }));
const save = (content = '사진') => storage.save(MSP, Buffer.from(content));

test('저장한 파일은 VERIFIED이고 다시 올려도 기존 파일을 유지한다', async () => {
  const e = await save();
  expect(e.contentAddressedKey).toBe(`terminal/${e.sha256Hash.slice(0, 2)}/${e.sha256Hash}`);
  expect(await storage.verify(e.contentAddressedKey, e.sha256Hash)).toBe('VERIFIED');
  const file = path.join(root, e.contentAddressedKey);
  const { ino } = statSync(file);
  expect(await save()).toEqual(e);
  expect(statSync(file).ino).toBe(ino);
  expect(readdirSync(path.dirname(file))).toEqual([e.sha256Hash]); // 임시 파일이 남지 않는다.
});
test('동시에 올려도 파일은 하나다', async () => {
  const [e] = await Promise.all(Array.from({ length: 10 }, () => save()));
  expect(readdirSync(path.dirname(path.join(root, e.contentAddressedKey)))).toEqual([e.sha256Hash]);
});
test('변조는 MISMATCH이고 원본을 다시 올려도 덮어쓰지 않는다', async () => {
  const e = await save();
  const file = path.join(root, e.contentAddressedKey);
  chmodSync(file, 0o644);
  appendFileSync(file, 'x');
  expect(await storage.verify(e.contentAddressedKey, e.sha256Hash)).toBe('MISMATCH');
  await expect(save()).rejects.toMatchObject({ httpStatus: 500, code: 'EVIDENCE_CORRUPTED_ON_DISK' });
  await expect(storage.requireStored(MSP, e)).rejects.toMatchObject({ code: 'EVIDENCE_CORRUPTED_ON_DISK' });
  expect(readFileSync(file, 'utf8')).toBe('사진x');
});
test('확인과 저장 사이에 다른 파일이 생겨도 덮어쓰지 않는다', async () => {
  const e = await save();
  const file = path.join(root, e.contentAddressedKey);
  chmodSync(file, 0o644);
  appendFileSync(file, 'x');
  jest.spyOn(storage, 'verify').mockResolvedValueOnce('MISSING');
  await expect(save()).rejects.toMatchObject({ code: 'EVIDENCE_CORRUPTED_ON_DISK' });
  expect(readFileSync(file, 'utf8')).toBe('사진x');
  expect(readdirSync(path.dirname(file))).toEqual([e.sha256Hash]);
});
test('유실은 MISSING, 읽을 수 없으면 UNREADABLE로 변조와 구분한다', async () => {
  const e = await save();
  const file = path.join(root, e.contentAddressedKey);
  unlinkSync(file);
  expect(await storage.verify(e.contentAddressedKey, e.sha256Hash)).toBe('MISSING');
  mkdirSync(file);
  expect(await storage.verify(e.contentAddressedKey, e.sha256Hash)).toBe('UNREADABLE');
  expect(await storage.verify('../../etc/passwd', e.sha256Hash)).toBe('UNREADABLE');
});
test('원장의 해시와 같은 파일만 내용을 돌려준다', async () => {
  const e = await save();
  const read = () => storage.read(e.contentAddressedKey, e.sha256Hash);
  expect((await read()).toString()).toBe('사진');
  await expect(storage.read('../../etc/passwd', e.sha256Hash)).rejects.toMatchObject({ httpStatus: 500, code: 'EVIDENCE_UNREADABLE' });
  const file = path.join(root, e.contentAddressedKey);
  chmodSync(file, 0o644);
  appendFileSync(file, 'x');
  await expect(read()).rejects.toMatchObject({ httpStatus: 500, code: 'EVIDENCE_CORRUPTED_ON_DISK' });
  unlinkSync(file);
  await expect(read()).rejects.toMatchObject({ httpStatus: 404, code: 'EVIDENCE_MISSING' });
});
test('원장에 올리기 전에 파일·해시·크기·기관이 맞는지 확인한다', async () => {
  const e = await save();
  await expect(storage.requireStored(MSP, e)).resolves.toBeUndefined();
  const other = (await storage.save('CarrierOrgMSP', Buffer.from('다른 파일')));
  for (const wrong of [
    { ...e, sizeBytes: 1 }, { ...e, sha256Hash: other.sha256Hash }, { ...e, contentAddressedKey: '../x' }, other, {}, null,
    { ...e, sha256Hash: 'a'.repeat(64), contentAddressedKey: `terminal/aa/${'a'.repeat(64)}` },
  ]) {
    await expect(storage.requireStored(MSP, wrong)).rejects.toMatchObject({ httpStatus: 400, code: 'EVIDENCE_NOT_UPLOADED' });
  }
});
