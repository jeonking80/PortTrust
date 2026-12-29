// Gate 2: 분리 API 3기를 실제 네트워크에서 확인한다. 이 PC에서 실행하며, 장애는 컨테이너를 실제로 멈춰 만든다.
// 규칙의 세부 조합은 단위테스트가 맡고, 여기서는 격리·실제 오류 형태·장애 복구를 본다.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';

const accounts = Object.fromEntries(readFileSync(path.join(import.meta.dirname, '../../network/demo-accounts.txt'), 'utf8')
  .trim().split('\n').map((line) => line.split(' ')).map(([, user, password]) => [user, password]));
const PORTS = { terminal: 4001, carrier: 4002, monitor: 4003 };
const run = Date.now().toString(36);
const id = (n) => `G2-${run}-${n}`;
const ok = (m) => console.log(`[확인] ${m}`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const docker = (...args) => execFileSync('docker', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const inside = (container, script) => {
  try { return docker('exec', container, 'sh', '-c', script); } catch (e) { return `ERR ${e.stderr}`; }
};

async function until(name, probe, seconds = 60) {
  for (const end = Date.now() + seconds * 1000; ; await sleep(500)) {
    let last;
    try { last = await probe(); if (last) return last; } catch (e) { last = e.message; }
    assert.ok(Date.now() < end, `시간 초과: ${name} (마지막: ${JSON.stringify(last)})`);
  }
}

class Client {
  constructor(instance, user) { this.instance = instance; this.user = user; }
  async send(method, route, body, headers = {}) {
    const raw = body instanceof Buffer;
    const response = await fetch(`http://127.0.0.1:${PORTS[this.instance]}${route}`, {
      method,
      headers: { ...(this.cookie && { cookie: this.cookie }), ...(body && !raw && { 'content-type': 'application/json' }), ...headers },
      body: raw ? body : body && JSON.stringify(body),
    });
    const text = await response.text();
    return { http: response.status, headers: response.headers, body: text ? JSON.parse(text) : null };
  }
  async login() {
    const r = await this.send('POST', '/api/auth/login', { userId: this.user, password: accounts[this.user] });
    assert.equal(r.http, 200);
    this.cookie = r.headers.get('set-cookie').split(';')[0];
    return this;
  }
  async get(route) { const r = await this.send('GET', route); assert.equal(r.http, 200, JSON.stringify(r.body)); return r.body; }
  write(requestId, route, body) { return this.send('POST', route, body, { 'idempotency-key': requestId }); }
  async upload(content) {
    const r = await this.send('POST', `/api/evidences?fileName=${encodeURIComponent('현장 사진.jpg')}`, Buffer.from(content), { 'content-type': 'image/jpeg' });
    return r;
  }
}
const expect = (r, http, code) => {
  assert.equal(r.http, http, JSON.stringify(r.body));
  if (code) assert.equal(r.body.error?.code ?? r.body.status, code, JSON.stringify(r.body));
  return r.body;
};

const [op, drv, drv2, mon] = await Promise.all([['terminal', 'operator01'], ['carrier', 'driver01'], ['carrier', 'driver02'], ['monitor', 'auditor01']]
  .map(([instance, user]) => new Client(instance, user).login()));

const photo = expect(await op.upload(`photo-${run}`), 201);
const evidence = { evidenceId: 'EV-1', ...photo };
const registration = (handoverId, containerNo) => ({
  handoverId, containerNo, sealNo: 'SL2026BUS001', assignedCarrierMsp: 'CarrierOrgMSP', assignedDriverId: 'carrier_drv_01',
  terminalCheck: { exteriorDamage: false, doorLockOk: true, sealIntact: true, floorClean: true, notes: '이상 없음' }, evidences: [evidence],
});
const register = (n, containerNo) => op.write(id(n), '/api/handovers', registration(id(n), containerNo));
const requestOf = (client, requestId) => client.get(`/api/requests/${requestId}`);
/** 양측 Peer가 같은 높이가 될 때까지 기다린다. 상대 Peer에 아직 반영되지 않은 내용으로 요청하는 것을 막는다. */
const synced = () => until('원장 일치', async () => (await mon.get('/api/monitor/status')).ledger.status === 'MATCHED');
/** Peer 재시작 후 원장 높이가 같아져도 Peer끼리 서로를 다시 찾기 전에는 보증이 503으로 실패한다. 등록이 될 때까지 기다린다. */
const writable = () => until('등록 가능', async () => {
  const r = await register(`W${Date.now()}`, 'TGHU7599330');
  assert.ok([200, 503].includes(r.http), JSON.stringify(r.body));
  return r.http === 200 && r.body;
});

// 1. 조직별 격리 (기획서 6.2)
assert.equal(inside('api-terminal', 'ls /keys /tls'), '/keys:\nterminal\n\n/tls:\nterminal.crt');
assert.equal(inside('api-carrier', 'ls /keys /tls'), '/keys:\ncarrier\n\n/tls:\ncarrier.crt');
for (const [container, target] of [['api-terminal', '/evidence/carrier'], ['api-carrier', '/evidence/terminal'], ['api-monitor', '/evidence/terminal'],
  ['api-monitor', '/evidence/carrier'], ['api-terminal', '/keys/terminal/term_op_01'], ['api-terminal', '/app']]) {
  assert.match(inside(container, `touch ${target}/x`), /Read-only file system/, `${container} ${target}`);
}
assert.doesNotMatch(docker('inspect', 'api-terminal'), /carrier_drv|INTERNAL_TOKEN_CARRIER|api-carrier-db/);
assert.doesNotMatch(docker('inspect', 'api-carrier'), /term_op_01|INTERNAL_TOKEN_TERMINAL|api-terminal-db/);
assert.doesNotMatch(docker('inspect', 'api-monitor'), /term_op_01|carrier_drv|-db/);
ok('조직별 개인키·DB·내부 토큰 분리, 다른 조직 증빙과 키 폴더는 쓰기 불가');

// 2. 정상 인계와 멱등 처리
const A = id('A');
expect(await new Client('terminal').write('x', '/api/handovers', {}), 401, 'UNAUTHENTICATED');
expect(await mon.write('x', '/api/handovers', {}), 403, 'READ_ONLY_INSTANCE');
const first = expect(await register('A', 'CSQU3054383'), 200, 'COMMITTED');
assert.equal(first.result.status, 'REGISTERED');
assert.deepEqual(expect(await register('A', 'CSQU3054383'), 200), first);
expect(await op.write(A, '/api/handovers', registration(A, 'MSKU9070323')), 409, 'IDEMPOTENCY_KEY_CONFLICT');
expect(await register('A2', 'CSQU3054383'), 409, 'CONTAINER_ALREADY_ACTIVE');
expect(await drv.write(id('w'), '/api/handovers', registration(id('w'), 'MSKU9070323')), 400, 'EVIDENCE_NOT_UPLOADED');
await synced();
const check = { observedSealNo: 'SL2026BUS001', sealIntact: true, exteriorDamage: false, additionalDamage: false, doorLockOk: true };
expect(await drv.write(id('check'), `/api/handovers/${A}/carrier-check`, { carrierCheck: check }), 200);
expect(await drv2.write(id('check'), `/api/handovers/${A}/carrier-check`, { carrierCheck: check }), 403, 'UNASSIGNED_DRIVER');
expect(await drv.write(id('none'), `/api/handovers/${id('none')}/approve`, { expectedPayloadHash: '0'.repeat(64) }), 404, 'NOT_FOUND');
await synced();
const { currentPayloadHash: expectedPayloadHash } = await op.get(`/api/handovers/${A}`);
// 양측이 동시에 승인하면 한쪽만 커밋되고, 진 쪽은 새 요청 번호로 다시 승인한다.
const approve = (client, n) => client.write(id(n), `/api/handovers/${A}/approve`, { expectedPayloadHash });
const both = await Promise.all([approve(op, 'ap1'), approve(drv, 'ap1')]);
assert.deepEqual(both.map((r) => `${r.http} ${r.body.status}`).sort(), ['200 COMMITTED', '409 INVALID_MVCC']);
await synced();
const last = expect(await approve(both[0].http === 409 ? op : drv, 'ap2'), 200);
assert.equal(last.result.status, 'HANDED_OVER');
ok('정상 인계 완료, 같은 요청은 같은 결과, 미배정 기사 403, 동시 승인은 1건만 커밋(다른 쪽 409 INVALID_MVCC)');

// 3. 관제
await synced();
const status = await mon.get('/api/monitor/status');
assert.match(status.peers.terminal.commitHash, /^[0-9a-f]{64}$/);
assert.deepEqual(status.peers.terminal, status.peers.carrier);
const tx = await mon.get(`/api/ledger/transactions/${last.txId}`);
assert.deepEqual(tx.terminal, tx.carrier);
assert.deepEqual([tx.terminal.result, tx.terminal.endorsingMsps], ['FOUND', ['CarrierOrgMSP', 'TerminalOrgMSP']]);
assert.equal((await mon.get(`/api/ledger/transactions/${'0'.repeat(64)}`)).carrier.result, 'NOT_FOUND');
const collected = await mon.get('/api/monitor/requests');
assert.ok(collected.terminal.items.some((r) => r.requestId === A) && collected.carrier.items.some((r) => r.requestId === id('check')));
assert.equal((await mon.get(`/api/handovers/${A}/history`)).length, 4);
ok(`관제: MATCHED, COMMIT_HASH ${status.peers.terminal.commitHash.slice(0, 16)}…, 거래 보증 기관 2곳, 양 조직 요청 집계`);

// 4. 증빙 3상태
const verify = async () => (await mon.get(`/api/handovers/${A}/evidences/verification`)).items[0].result;
const file = `/evidence/${photo.contentAddressedKey}`;
assert.equal(await verify(), 'VERIFIED');
inside('api-terminal', `chmod u+w ${file} && printf x >> ${file}`);
assert.equal(await verify(), 'MISMATCH');
expect(await op.upload(`photo-${run}`), 500, 'EVIDENCE_CORRUPTED_ON_DISK');
inside('api-terminal', `rm -f ${file}`);
assert.equal(await verify(), 'MISSING');
expect(await op.upload(`photo-${run}`), 201);
assert.equal(await verify(), 'VERIFIED');
ok('증빙 VERIFIED → MISMATCH(덮어쓰기 차단) → MISSING → 재업로드 후 VERIFIED');

// 5. 운송사 Peer 중단: 우회하지 않고 DOWN으로 보이며, 쓰기는 503으로 확정 실패한다.
docker('stop', 'peer0.carrier');
await until('carrier DOWN', async () => (await mon.get('/api/monitor/status')).peers.carrier.status === 'DOWN');
const down = await mon.get('/api/monitor/status');
assert.deepEqual([down.peers.terminal.status, down.ledger.status], ['UP', 'UNAVAILABLE']);
expect(await register('P', 'TGHU7599330'), 503, 'FAILED_ENDORSEMENT');
expect(await drv.send('GET', `/api/handovers/${A}`), 503, 'FAILED_ENDORSEMENT');
await op.get(`/api/handovers/${A}`);
docker('stop', 'api-carrier');
const partial = await mon.get('/api/monitor/requests');
assert.deepEqual([partial.terminal.available, partial.carrier.available], [true, false]);
docker('start', 'peer0.carrier', 'api-carrier');
await synced();
const recovered = await writable();
ok(`peer0.carrier 중단: 관제 DOWN/UNAVAILABLE, 등록 503, 한쪽 API만 멈춰도 집계 유지 → 복구 후 MATCHED, 등록 ${recovered.status}`);

// 6. Orderer 장애: 확실한 거부와 결과 미확인을 구분한다.
await synced();
docker('stop', 'orderer.porttrust');
const lost = expect(await register('U', 'MSKU9070323'), 202, 'UNKNOWN');
docker('start', 'orderer.porttrust');
const seen = new Set();
await until('Raft 리더 없음 → 접수 거부 → 정상 접수', async () => {
  const r = await op.write(id(`c${Date.now()}`), `/api/handovers/${recovered.result.handoverId}/cancel`, { reason: '배차 변경' });
  seen.add(`${r.http} ${r.body.status}`);
  return r.http === 200;
});
console.log(`[실측] Orderer 재시작 직후 응답: ${[...seen].join(' → ')}`);
assert.ok(seen.has('503 FAILED_SUBMIT'), 'Orderer의 접수 거부가 재현되지 않았습니다.');
ok(`Orderer 중단 중 제출은 202 UNKNOWN, 리더 선출 전 거부는 503 FAILED_SUBMIT(ORDERER_REJECTED)`);

// 7. 미확인 요청: 자기 Peer가 멈춘 동안에는 만료하지 않고, API를 강제 종료해도 이어서 확인한다. 재제출은 없다.
docker('stop', 'peer0.terminal');
const paused = await until('확인 일시 정지', async () => {
  const r = await requestOf(op, lost.requestId);
  return r.reconcileState === 'PAUSED_PEER_UNAVAILABLE' && r;
});
docker('kill', 'api-terminal');
docker('start', 'peer0.terminal', 'api-terminal');
await until('재로그인', () => op.login());
const expired = await until('만료', async () => { const r = await requestOf(op, lost.requestId); return r.status === 'UNKNOWN_EXPIRED' && r; });
assert.ok(expired.reconcileElapsedValidSec > paused.reconcileElapsedValidSec);
assert.equal(expired.txId, lost.txId);
const rechecked = expect(await op.send('POST', `/api/requests/${lost.requestId}/reconcile`), 200);
assert.deepEqual([rechecked.lookup, rechecked.status], ['NOT_FOUND', 'UNKNOWN_EXPIRED']);
expect(await op.send('GET', `/api/handovers/${id('U')}`), 404, 'NOT_FOUND');
ok(`Peer 중단 중 만료 정지 → API 강제 종료 후 이어서 확인 → 유효 시간 ${expired.reconcileElapsedValidSec}초에 UNKNOWN_EXPIRED, 원장에 없음`);

// 8. 제출 직후 API가 강제 종료되어 응답을 못 받은 거래: 재시작하면 저장해 둔 txId로 찾아 커밋된 것으로 확정한다.
await synced();
await writable();
const unanswered = register('K', 'MSKU9070323').then(() => 'answered', () => 'lost');
const submitting = await until('제출', async () => {
  const r = await op.send('GET', `/api/requests/${id('K')}`);
  return r.body.status === 'SUBMITTING' && r.body;
}, 10);
await sleep(300); // Orderer 접수는 수십 ms, 블록 생성은 약 2초 걸린다.
docker('kill', 'api-terminal');
assert.equal(await unanswered, 'lost');
docker('start', 'api-terminal');
await until('재로그인', () => op.login());
const found = await until('커밋 확인', async () => { const r = await requestOf(op, id('K')); return r.status === 'COMMITTED' && r; });
assert.equal(found.txId, submitting.txId);
assert.equal(found.result.handoverId, id('K'));
assert.deepEqual(expect(await register('K', 'MSKU9070323'), 200), found);
assert.equal((await op.get(`/api/handovers/${id('K')}/history`)).length, 1);
ok('제출 직후 API 강제 종료 → 재시작 후 같은 txId로 COMMITTED 확정, 재요청해도 원장 거래는 1건');
