import { mkdtempSync, readFileSync, rmSync, writeFileSync, chmodSync } from 'node:fs';
import { scryptSync } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type express from 'express';
import { parse } from 'yaml';
import { createApp } from '../src/app';
import { Auth } from '../src/auth';
import { FABRIC_ACCOUNTS, loadConfig, type Instance } from '../src/config';
import { EvidenceStorage } from '../src/evidence';
import { LedgerMonitor } from '../src/monitor';
import { Reconciler } from '../src/reconciler';
import { RequestStore } from '../src/store';
import { TransactionService } from '../src/transactions';
import { business, FakeLedger, peerDown } from './fakes';

const PASSWORD = 'pw';
const salt = '00'.repeat(16);
const hash = `${salt}:${scryptSync(PASSWORD, Buffer.from(salt, 'hex'), 32).toString('hex')}`;
const log = () => undefined;

let root: string;
let ledgers: { terminal: FakeLedger; carrier: FakeLedger };
let apps: Record<Instance, express.Express>;
let urls: Record<Instance, string>;
const cleanups: (() => void)[] = [];

beforeAll(async () => {
  root = mkdtempSync(path.join(tmpdir(), 'porttrust-'));
  ledgers = { terminal: new FakeLedger(), carrier: new FakeLedger() };
  const evidence = new EvidenceStorage(root);
  const auth = (instance: Instance) =>
    new Auth(instance, Object.fromEntries(Object.keys(FABRIC_ACCOUNTS[instance]).map((id) => [id, hash])));
  const org = (instance: 'terminal' | 'carrier') => {
    const ledger = () => ledgers[instance];
    const store = new RequestStore(':memory:');
    const reconciler = new Reconciler(store, (_o, txId) => ledger().transaction(txId), 180, log);
    cleanups.push(() => { reconciler.stop(); store.close(); });
    return createApp({
      instance, auth: auth(instance), evidence, log, ledger, store, reconciler, internalToken: `token-${instance}`,
      transactions: new TransactionService(store, reconciler, ledger, log),
    });
  };
  const listen = async (app: express.Express) => {
    const server = await new Promise<Server>((resolve) => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
    cleanups.push(() => server.close());
    return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  };
  const terminal = org('terminal');
  const carrier = org('carrier');
  const [t, c] = [await listen(terminal), await listen(carrier)];
  const orgApis = { terminal: { url: t, token: 'token-terminal' }, carrier: { url: c, token: 'token-carrier' } };
  const monitor = createApp({
    instance: 'monitor', auth: auth('monitor'), evidence, log, ledgers, orgApis, monitor: new LedgerMonitor(ledgers, 30, log),
  });
  apps = { terminal, carrier, monitor };
  urls = { terminal: t, carrier: c, monitor: await listen(monitor) };
});
afterAll(() => { cleanups.forEach((f) => f()); rmSync(root, { recursive: true, force: true }); });
beforeEach(() => { for (const l of Object.values(ledgers)) Object.assign(l, new FakeLedger()); });

type Options = { cookie?: string; key?: string; headers?: Record<string, string>; raw?: BodyInit };
async function call(instance: Instance, method: string, route: string, body?: unknown, { cookie, key, headers, raw }: Options = {}) {
  const response = await fetch(urls[instance] + route, {
    method,
    headers: {
      ...(body !== undefined && { 'content-type': 'application/json' }), ...(cookie && { cookie }),
      ...(key && { 'idempotency-key': key }), ...headers,
    },
    body: raw ?? (body === undefined ? undefined : JSON.stringify(body)),
  });
  const text = await response.text();
  return { status: response.status, headers: response.headers, body: text ? JSON.parse(text) : null };
}
async function login(instance: Instance, userId: string): Promise<string> {
  const r = await call(instance, 'POST', '/api/auth/login', { userId, password: PASSWORD });
  expect(r.status).toBe(200);
  return r.headers.get('set-cookie')!.split(';')[0];
}
const HASH = { expectedPayloadHash: 'a'.repeat(64) };

describe('로그인', () => {
  test('쿠키는 HttpOnly·SameSite이고 서버가 정한 Fabric 계정으로 연결된다', async () => {
    const r = await call('carrier', 'POST', '/api/auth/login', { userId: 'driver02', password: PASSWORD });
    expect(r.body).toEqual({ instance: 'carrier', userId: 'driver02', enrollmentId: 'carrier_drv_02' });
    expect(r.headers.get('set-cookie')).toMatch(/^porttrust_carrier=[0-9a-f]{64};.*HttpOnly; SameSite=Strict/);
  });
  test.each([['없는 계정', 'nobody', PASSWORD], ['틀린 비밀번호', 'driver01', 'x'], ['다른 인스턴스 계정', 'operator01', PASSWORD],
    ['객체 기본 속성', 'constructor', PASSWORD]])('%s은 401', async (_name, userId, password) => {
    expect(await call('carrier', 'POST', '/api/auth/login', { userId, password })).toMatchObject({ status: 401, body: { error: { code: 'LOGIN_FAILED' } } });
  });
  test('로그아웃하면 같은 쿠키를 다시 쓸 수 없다', async () => {
    const cookie = await login('monitor', 'auditor01');
    expect((await call('monitor', 'GET', '/api/auth/me', undefined, { cookie })).status).toBe(200);
    expect((await call('monitor', 'POST', '/api/auth/logout', undefined, { cookie })).status).toBe(204);
    expect((await call('monitor', 'GET', '/api/auth/me', undefined, { cookie })).status).toBe(401);
  });
  test('계정을 바꾸면 이전 세션은 끝나고, 로그인에 실패하면 유지된다', async () => {
    const cookie = await login('carrier', 'driver01');
    const me = async () => (await call('carrier', 'GET', '/api/auth/me', undefined, { cookie })).status;
    await call('carrier', 'POST', '/api/auth/login', { userId: 'driver02', password: 'x' }, { cookie });
    expect(await me()).toBe(200);
    await call('carrier', 'POST', '/api/auth/login', { userId: 'driver02', password: PASSWORD }, { cookie });
    expect(await me()).toBe(401);
  });
  test('로그인하지 않으면 원장에 묻지 않고 401', async () => {
    expect((await call('terminal', 'POST', '/api/handovers/H/cancel', { reason: 'x' }, { key: 'k' })).status).toBe(401);
    expect((await call('terminal', 'GET', '/api/handovers/H')).status).toBe(401);
    expect((await call('monitor', 'POST', '/api/handovers', {})).status).toBe(401);
    expect(ledgers.terminal.calls).toHaveLength(0);
  });
});

describe('쓰기', () => {
  let cookie: string;
  let n = 0;
  const key = () => `w-${++n}`;
  beforeAll(async () => { cookie = await login('terminal', 'operator01'); });

  test('승인은 인스턴스의 조직 함수로 실행한다', async () => {
    const carrier = await login('carrier', 'driver01');
    expect((await call('terminal', 'POST', '/api/handovers/H-1/approve', HASH, { cookie, key: key() })).status).toBe(200);
    expect((await call('carrier', 'POST', '/api/handovers/H-1/approve', HASH, { cookie: carrier, key: key() })).status).toBe(200);
    expect([ledgers.terminal.calls[0], ledgers.carrier.calls[0]]).toEqual([
      { fn: 'ApproveByTerminal', args: ['H-1', HASH.expectedPayloadHash] }, { fn: 'ApproveByCarrier', args: ['H-1', HASH.expectedPayloadHash] }]);
  });
  test('정정 ID와 선택 사유를 체인코드 인자로 넘긴다', async () => {
    await call('terminal', 'POST', '/api/corrections/H-1%3A2/approve', {}, { cookie, key: key() });
    await call('terminal', 'POST', '/api/corrections/H-1:2/withdraw', { reason: '오기재' }, { cookie, key: key() });
    expect(ledgers.terminal.calls).toEqual([{ fn: 'ApproveCorrection', args: ['H-1:2', ''] }, { fn: 'WithdrawCorrection', args: ['H-1:2', '오기재'] }]);
  });
  test.each<[string, unknown, Options]>([
    ['요청 번호 없음', HASH, {}],
    ['요청 번호 형식', HASH, { key: 'a:b' }],
    ['역할 위조', { ...HASH, role: 'carrier_driver' }, { key: 'x1' }],
    ['계정 위조', { ...HASH, enrollmentId: 'carrier_drv_01' }, { key: 'x2' }],
    ['필드 형식', { expectedPayloadHash: 1 }, { key: 'x3' }],
    ['배열 본문', [], { key: 'x4' }],
    ['본문 없음', undefined, { key: 'x5' }],
    ['깨진 JSON', undefined, { key: 'x6', raw: '{', headers: { 'content-type': 'application/json' } }],
  ])('잘못된 요청은 거래를 만들지 않고 400: %s', async (_name, body, options) => {
    expect(await call('terminal', 'POST', '/api/handovers/H-1/approve', body, { cookie, ...options })).toMatchObject({ status: 400, body: { error: { code: 'INVALID_INPUT' } } });
    expect(ledgers.terminal.calls).toHaveLength(0);
  });
  test('업로드하지 않은 증빙은 원장에 올리지 않는다', async () => {
    const upload = await call('terminal', 'POST', '/api/evidences?fileName=..%2F..%2Fa.jpg', undefined, { cookie, raw: 'photo', headers: { 'content-type': 'image/jpeg' } });
    expect(upload).toMatchObject({ status: 201, body: { fileName: 'a.jpg', mimeType: 'image/jpeg', sizeBytes: 5 } });
    const register = (e: object) => call('terminal', 'POST', '/api/handovers', { handoverId: 'H-1', evidences: [{ evidenceId: 'E', ...e }] }, { cookie, key: key() });
    expect((await register(upload.body)).status).toBe(200);
    expect(await register({ ...upload.body, sizeBytes: 6 })).toMatchObject({ status: 400, body: { error: { code: 'EVIDENCE_NOT_UPLOADED' } } });
    const file = path.join(root, upload.body.contentAddressedKey);
    chmodSync(file, 0o644);
    writeFileSync(file, 'tampered');
    expect(await register(upload.body)).toMatchObject({ status: 500, body: { error: { code: 'EVIDENCE_CORRUPTED_ON_DISK' } } });
    expect(ledgers.terminal.calls).toHaveLength(1);
  });
  test.each<[string, string, string, BodyInit, number]>([
    ['허용하지 않는 형식', 'text/html', 'a.html', 'x', 415], ['빈 파일', 'image/png', 'a.png', '', 400],
    ['10MB 초과', 'image/png', 'a.png', new Uint8Array(10 * 1024 * 1024 + 1), 413], ['이름 없음', 'image/png', '..', 'x', 400],
  ])('업로드 거부: %s', async (_name, type, fileName, raw, status) => {
    expect((await call('terminal', 'POST', `/api/evidences?fileName=${fileName}`, undefined, { cookie, raw, headers: { 'content-type': type } })).status).toBe(status);
  });
});

describe('요청 추적과 격리', () => {
  test('다른 기사의 요청은 없는 것과 같고, 같은 번호도 따로 처리한다', async () => {
    const [one, two] = [await login('carrier', 'driver01'), await login('carrier', 'driver02')];
    await call('carrier', 'POST', '/api/handovers/H-1/approve', HASH, { cookie: one, key: 'mine' });
    expect((await call('carrier', 'GET', '/api/requests/mine', undefined, { cookie: one })).body.status).toBe('COMMITTED');
    expect((await call('carrier', 'GET', '/api/requests/mine', undefined, { cookie: two })).status).toBe(404);
    expect((await call('carrier', 'POST', '/api/requests/mine/reconcile', undefined, { cookie: two })).status).toBe(404);
    expect((await call('carrier', 'GET', '/api/requests', undefined, { cookie: two })).body.items).toEqual([]);
    ledgers.carrier.onEndorse = async () => { throw business('PORTTRUST_ERR:403:UNASSIGNED_DRIVER:x'); };
    expect((await call('carrier', 'POST', '/api/handovers/H-1/approve', HASH, { cookie: two, key: 'mine' })).status).toBe(403);
  });
  test('내부 경로는 자기 조직 토큰만 받고 결과 내용은 내보내지 않는다', async () => {
    const auth = (token: string) => ({ headers: { authorization: `Bearer ${token}` } });
    for (const options of [{}, auth('token-terminal'), auth(''), { cookie: await login('carrier', 'driver01') }]) {
      expect((await call('carrier', 'GET', '/internal/requests', undefined, options)).status).toBe(401);
    }
    const { body } = await call('carrier', 'GET', '/internal/requests/carrier_drv_01:mine', undefined, auth('token-carrier'));
    expect(body).toMatchObject({ orgMsp: 'CarrierOrgMSP', ownerEnrollmentId: 'carrier_drv_01', status: 'COMMITTED' });
    expect(Object.keys(body)).not.toEqual(expect.arrayContaining(['resultJson']));
    expect(body).not.toHaveProperty('result');
    for (const key of ['none', 'carrier_drv_01:mine:x']) {
      expect((await call('carrier', 'GET', `/internal/requests/${key}`, undefined, auth('token-carrier'))).status).toBe(404);
    }
  });
});

describe('조회', () => {
  test('운송사 목록은 배정된 건만, 터미널 목록은 전부 보여준다', async () => {
    const items = [{ handoverId: 'A', assignedDriverId: 'carrier_drv_01' }, { handoverId: 'B', assignedDriverId: 'carrier_drv_02' }];
    for (const l of Object.values(ledgers)) l.onEvaluate = (fn) => (fn === 'FindByContainer' ? items : { items, bookmark: 'next' });
    const ids = async (instance: Instance, user: string, query: string) => {
      const { body } = await call(instance, 'GET', `/api/handovers${query}`, undefined, { cookie: await login(instance, user) });
      return [body.items.map((h: { handoverId: string }) => h.handoverId).join(), body.nextBookmark];
    };
    expect(await ids('terminal', 'operator01', '?pageSize=2')).toEqual(['A,B', 'next']);
    expect(await ids('carrier', 'driver02', '?pageSize=2')).toEqual(['B', 'next']);
    expect(await ids('carrier', 'driver01', '')).toEqual(['A', null]);
    expect(await ids('carrier', 'driver01', '?containerNo=CSQU3054383')).toEqual(['A', null]);
  });
  test('체인코드의 404와 예외를 구분한다', async () => {
    const cookie = await login('terminal', 'operator01');
    ledgers.terminal.onEvaluate = () => { throw business('PORTTRUST_ERR:404:NOT_FOUND:없음'); };
    expect((await call('terminal', 'GET', '/api/handovers/none', undefined, { cookie })).status).toBe(404);
    ledgers.terminal.onEvaluate = () => { throw business('boom'); };
    expect(await call('terminal', 'GET', '/api/handovers/none/history', undefined, { cookie })).toMatchObject({ status: 500, body: { error: { code: 'CHAINCODE_ERROR' } } });
  });
});

describe('관제', () => {
  let cookie: string;
  beforeAll(async () => { cookie = await login('monitor', 'auditor01'); });
  const get = (route: string) => call('monitor', 'GET', route, undefined, { cookie });

  test('쓰기는 전부 403', async () => {
    for (const [method, route] of [['POST', '/api/handovers'], ['POST', '/api/requests/x/reconcile'], ['DELETE', '/api/handovers/H']]) {
      expect(await call('monitor', method, route, {}, { cookie, key: 'k' })).toMatchObject({ status: 403, body: { error: { code: 'READ_ONLY_INSTANCE' } } });
    }
  });
  test('한쪽 Peer가 멈추면 다른 쪽으로 읽고 출처를 밝히되, 업무 오류는 넘기지 않는다', async () => {
    expect((await get('/api/handovers/H')).headers.get('x-ledger-peer')).toBe('peer0.terminal');
    ledgers.terminal.onEvaluate = () => { throw peerDown(); };
    expect((await get('/api/handovers/H')).headers.get('x-ledger-peer')).toBe('peer0.carrier');
    ledgers.carrier.onEvaluate = () => { throw peerDown(); };
    expect((await get('/api/handovers/H')).status).toBe(503);
    ledgers.terminal.onEvaluate = () => { throw business('PORTTRUST_ERR:404:NOT_FOUND:x'); };
    ledgers.carrier.onEvaluate = () => ({});
    expect((await get('/api/handovers/H')).status).toBe(404);
  });
  test('거래 조회는 미출현과 확인 불가를 구분한다', async () => {
    const txId = 'a'.repeat(64);
    ledgers.terminal.onTransaction = async () => ({ validationCode: 0, endorsingMsps: ['CarrierOrgMSP', 'TerminalOrgMSP'] });
    expect((await get(`/api/ledger/transactions/${txId}`)).body).toMatchObject({ terminal: { result: 'FOUND', blockNumber: 7 }, carrier: { result: 'NOT_FOUND' } });
    ledgers.carrier.onTransaction = async () => { throw peerDown(); };
    expect((await get(`/api/ledger/transactions/${txId}`)).body.carrier).toEqual({ result: 'PEER_UNAVAILABLE' });
    expect((await get('/api/ledger/transactions/zz')).status).toBe(400);
  });
  test('조직 API의 요청을 모으고 단건도 조회한다', async () => {
    const { body } = await get('/api/monitor/requests');
    expect([body.terminal.available, body.carrier.available]).toEqual([true, true]);
    expect(body.carrier.items[0]).toMatchObject({ orgMsp: 'CarrierOrgMSP' });
    expect((await get('/api/monitor/requests/carrier/carrier_drv_01:mine')).body.status).toBe('COMMITTED');
    expect((await get('/api/monitor/requests/carrier/carrier_drv_01:none')).status).toBe(404);
    expect((await get('/api/monitor/requests/other/x')).status).toBe(404);
  });
  test('증빙 검증은 이의 제기 증빙까지 결과를 나눠 돌려준다', async () => {
    const saved = await new EvidenceStorage(root).save('CarrierOrgMSP', Buffer.from('verify'));
    const missing = { sha256Hash: 'b'.repeat(64), contentAddressedKey: `carrier/bb/${'b'.repeat(64)}` };
    ledgers.terminal.onEvaluate = (fn) => (fn === 'GetHandover' ? { evidences: [{ evidenceId: 'E1', stage: 'CARRIER', ...saved }] }
      : [{ disputeId: 'H:1', evidences: [{ evidenceId: 'E1', stage: 'DISPUTE', ...missing }] }]);
    expect((await get('/api/handovers/H/evidences/verification')).body.items).toMatchObject([
      { disputeId: null, result: 'VERIFIED' }, { disputeId: 'H:1', result: 'MISSING' }]);
  });
  test('증빙 파일은 그 인계에 등록된 것만, 안전한 형식으로 내보낸다', async () => {
    const storage = new EvidenceStorage(root);
    const photo = { ...(await storage.save('TerminalOrgMSP', Buffer.from('photo-view'))), mimeType: 'image/png', fileName: "반출 사진'(1).png" };
    const html = { ...(await storage.save('CarrierOrgMSP', Buffer.from('<script>'))), mimeType: 'text/html', fileName: 'a.html' };
    const other = await storage.save('CarrierOrgMSP', Buffer.from('다른 인계'));
    for (const l of Object.values(ledgers)) l.onEvaluate = (fn) => (fn === 'GetHandover' ? { evidences: [photo] } : [{ evidences: [html] }]);
    for (const [instance, user] of [['terminal', 'operator01'], ['carrier', 'driver01'], ['monitor', 'auditor01']] as const) {
      const cookie = await login(instance, user);
      const file = (hash: string, c = cookie) => fetch(`${urls[instance]}/api/handovers/H/evidences/${hash}`, { headers: { cookie: c } });
      const ok = await file(photo.sha256Hash);
      expect([ok.status, ok.headers.get('content-type'), await ok.text()]).toEqual([200, 'image/png', 'photo-view']);
      expect(ok.headers.get('content-disposition')).toBe(`inline; filename*=UTF-8''${encodeURIComponent('반출 사진')}%27%281%29.png`);
      const unsafe = await file(html.sha256Hash);
      expect([unsafe.headers.get('content-type'), unsafe.headers.get('content-disposition')!.split(';')[0]]).toEqual(['application/octet-stream', 'attachment']);
      expect((await file(other.sha256Hash)).status).toBe(404);
      expect((await file(photo.sha256Hash, '')).status).toBe(401);
    }
  });
});

test('OpenAPI 명세와 실제 라우트가 인스턴스별로 일치한다', () => {
  const spec = parse(readFileSync(path.join(__dirname, '../openapi.yaml'), 'utf8'));
  for (const instance of ['terminal', 'carrier', 'monitor'] as const) {
    const actual = (apps[instance].router as unknown as { stack: { route?: { path: string; methods: Record<string, boolean> } }[] }).stack
      .flatMap((l) => (l.route ? Object.keys(l.route.methods).map((m) => `${m} ${l.route!.path.replace(/:(\w+)/g, '{$1}')}`) : []));
    const documented = Object.entries(spec.paths as Record<string, Record<string, { 'x-instances': string[] }>>)
      .flatMap(([p, ops]) => Object.entries(ops).filter(([, op]) => op['x-instances'].includes(instance)).map(([m]) => `${m} ${p}`));
    expect(actual.sort()).toEqual(documented.sort());
  }
});

test('설정이 빠지거나 잘못되면 기동하지 않는다', () => {
  const env = { INSTANCE: 'terminal', PASSWORD_HASH_OPERATOR01: hash, INTERNAL_TOKEN_TERMINAL: 't' };
  expect(loadConfig(env)).toMatchObject({ instance: 'terminal', reconcileTimeoutSec: 180, internalTokens: { terminal: 't' } });
  for (const wrong of [{ INSTANCE: 'x' }, { PASSWORD_HASH_OPERATOR01: 'plain' }, { INTERNAL_TOKEN_TERMINAL: '' }, { PORT: 'abc' }]) {
    expect(() => loadConfig({ ...env, ...wrong })).toThrow();
  }
});
