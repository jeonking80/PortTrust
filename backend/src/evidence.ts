// 증빙 파일 저장과 검증 (기획서 3.5). 파일 경로는 내용의 SHA-256으로 정해지고, 한 번 쓴 파일은 덮어쓰지 않는다.
import { createHash, randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { link, mkdir, open, readFile, stat, unlink } from 'node:fs/promises';
import path from 'node:path';
import { contentAddressedKey, isSha256Hex, type EvidenceMeta } from '../../shared/src';
import { ApiError } from './errors';

export type EvidenceResult = 'VERIFIED' | 'MISMATCH' | 'MISSING' | 'UNREADABLE';

// 원장 값이라도 경로로 쓰기 전에 형식을 확인한다.
const KEY = /^(terminal|carrier)\/[0-9a-f]{2}\/[0-9a-f]{64}$/;
const unreadable = () => new ApiError(500, 'EVIDENCE_UNREADABLE', '저장된 증빙 파일을 읽을 수 없습니다.');
const errorCode = (error: unknown) => (error as NodeJS.ErrnoException).code;

export class EvidenceStorage {
  constructor(private readonly root: string) {}

  /** 저장하고 원장에 넣을 정보를 돌려준다. 같은 내용이 이미 있으면 그대로 둔다. */
  async save(orgMsp: string, content: Buffer): Promise<{ sha256Hash: string; contentAddressedKey: string; sizeBytes: number }> {
    const sha256Hash = createHash('sha256').update(content).digest('hex');
    const key = contentAddressedKey(orgMsp, sha256Hash);
    const saved = { sha256Hash, contentAddressedKey: key, sizeBytes: content.length };
    if (await this.isStored(key, sha256Hash)) return saved;

    const target = path.join(this.root, key);
    const temp = path.join(path.dirname(target), `.${randomUUID()}.tmp`);
    await mkdir(path.dirname(target), { recursive: true });
    try {
      const file = await open(temp, 'wx', 0o444);
      try {
        await file.writeFile(content);
        await file.sync();
      } finally {
        await file.close();
      }
      // rename과 달리 link는 대상이 있으면 실패하므로 동시에 올려도 덮어쓰지 않는다.
      await link(temp, target).catch(async (error) => {
        if (errorCode(error) !== 'EEXIST' || !(await this.isStored(key, sha256Hash))) throw error;
      });
    } finally {
      await unlink(temp).catch(() => undefined);
    }
    return saved;
  }

  /** 화면에 보여줄 내용. 읽은 내용 자체의 해시가 원장과 같을 때만 내보내므로 변조된 파일이 원본처럼 보이지 않는다. */
  async read(key: string, sha256Hash: string): Promise<Buffer> {
    let content;
    try {
      if (!KEY.test(key)) throw new Error('증빙 경로 형식 오류');
      content = await readFile(path.join(this.root, key));
    } catch (error) {
      if (errorCode(error) === 'ENOENT') throw new ApiError(404, 'EVIDENCE_MISSING', '저장된 증빙 파일이 없습니다.');
      throw unreadable();
    }
    if (createHash('sha256').update(content).digest('hex') !== sha256Hash) {
      throw new ApiError(500, 'EVIDENCE_CORRUPTED_ON_DISK', '저장된 증빙 파일이 변조되어 보여줄 수 없습니다.');
    }
    return content;
  }

  async verify(key: string, sha256Hash: string): Promise<EvidenceResult> {
    if (!KEY.test(key)) return 'UNREADABLE';
    const hash = createHash('sha256');
    try {
      for await (const chunk of createReadStream(path.join(this.root, key))) hash.update(chunk as Buffer);
    } catch (error) {
      return errorCode(error) === 'ENOENT' ? 'MISSING' : 'UNREADABLE';
    }
    return hash.digest('hex') === sha256Hash ? 'VERIFIED' : 'MISMATCH';
  }

  /** 원장에 올리기 전에 증빙이 실제로 저장되어 있고 크기가 맞는지 확인한다. */
  async requireStored(orgMsp: string, evidence: Partial<EvidenceMeta> | null): Promise<void> {
    const { contentAddressedKey: key, sha256Hash, sizeBytes } = evidence ?? {};
    // 입력끼리 어긋난 것을 파일 변조로 오인하지 않도록 먼저 거른다.
    if (typeof sha256Hash !== 'string' || !isSha256Hex(sha256Hash) || key !== contentAddressedKey(orgMsp, sha256Hash)
      || !(await this.isStored(key, sha256Hash)) || (await stat(path.join(this.root, key))).size !== sizeBytes) {
      throw new ApiError(400, 'EVIDENCE_NOT_UPLOADED', '업로드된 증빙 파일과 일치하지 않습니다. 먼저 증빙을 업로드하세요.');
    }
  }

  private async isStored(key: string, sha256Hash: string): Promise<boolean> {
    switch (await this.verify(key, sha256Hash)) {
      case 'VERIFIED': return true;
      case 'MISSING': return false;
      case 'MISMATCH':
        throw new ApiError(500, 'EVIDENCE_CORRUPTED_ON_DISK', '저장된 증빙 파일이 변조되었습니다. 흔적을 보존하기 위해 덮어쓰지 않습니다.');
      default:
        throw unreadable();
    }
  }
}
