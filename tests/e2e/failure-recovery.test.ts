// 시나리오 5와 6(a)(b): 실제 컨테이너를 멈춰, 모르는 것을 완료나 실패로 표시하지 않고 복구 후 바로잡는지 본다.
// 네트워크 전체에 영향을 주므로 다른 시험과 함께 실행하지 않는다. API는 TX_RECONCILE_TIMEOUT_SEC=10, SYNC_STALL_THRESHOLD_SEC=5로 띄운다.
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { docker, H, NORMAL_CHECK, record, signIn, sleep, unique, until, type Parties } from '../support/api';
import { openDashboard } from '../support/dashboard';
import { afterEndorse, openFabric, openService, openSoleEndorser } from '../support/fabric';

const ROOT = path.resolve(__dirname, '../..');
const TERMINAL = ['peer0.terminal', 'api-terminal'];
let p: Parties;
let fabric: ReturnType<typeof openFabric>;
let dashboard: Awaited<ReturnType<typeof openDashboard>>;
beforeAll(async () => {
  p = await signIn();
  fabric = openFabric(ROOT);
  dashboard = await openDashboard();
  await p.matched();
});
afterAll(async () => { fabric.close(); await dashboard.close(); });
// 중간에 실패해도 네트워크를 멈춘 채로 두지 않는다.
afterEach(() => { docker('start', 'orderer.porttrust', 'peer0.carrier', ...TERMINAL); });

const operator = () => fabric.ledger('terminal', 'term_op_01');
const newRegistration = async (): Promise<[string, string]> => {
  const { handoverId, ...input } = await p.registration();
  return [handoverId, JSON.stringify(input)];
};
const request = (requestId: string) => p.op.get(`/api/requests/${requestId}`);
const verifyLedger = () => {
  const { status, stdout } = spawnSync(path.join(ROOT, 'scripts/verify-ledger-sync.sh'), { encoding: 'utf8' });
  return { exitCode: status, output: stdout.trim().split('\n') };
};
/** Peer가 다시 켜진 뒤 서로를 찾을 때까지 보증은 503으로 확정 실패한다. 찾는 시점은 Peer마다 다르므로 양쪽에서 새 인계로 확인한다. */
const writable = async () => {
  const accepted = (name: string, write: () => Promise<{ http: number }>) => until(name, async () => {
    const { http } = await write();
    if (http !== 200 && http !== 503) throw new Error(`예상하지 못한 응답 ${http}`);
    return http === 200;
  }, 90);
  const body = await p.registration();
  await accepted('터미널 쓰기 가능', () => p.op.write('/api/handovers', body));
  await p.agreed(body.handoverId);
  await accepted('운송사 쓰기 가능', () => p.drv.write(H(body.handoverId, 'carrier-check'), { carrierCheck: NORMAL_CHECK }));
  await p.agreed(body.handoverId);
};
/** API가 남긴 보증 실패 사유. 접속 정보나 요청 내용은 남기지 않는다. */
const endorsementFailures = (since: string) => ['api-terminal', 'api-carrier'].flatMap((name) =>
  docker('logs', '--since', since, name).split('\n').filter((line) => line.includes('보증 실패')).map((line) => `${name}: ${line.split(': ').slice(1).join(': ')}`));

describe('5(b) 제출·커밋 확인 시간 초과', () => {
  test('응답을 잃은 제출은 202 UNKNOWN이고, 다시 보내도 새로 제출하지 않으며, 원장에서 찾아 확정한다', async () => {
    let submits = 0;
    const lossy = afterEndorse(operator(), async (endorsed) => ({
      ...endorsed,
      submit: async () => {
        submits++;
        await endorsed.submit(); // Orderer는 받았지만 응답이 돌아오지 않은 상황
        throw Object.assign(new Error('4 DEADLINE_EXCEEDED'), { code: 4, details: [] });
      },
    }));
    const driver = fabric.ledger('carrier', 'carrier_drv_01');
    const service = openService((owner) => (owner === 'term_op_01' ? lossy : driver));
    try {
      const args = await newRegistration();
      const requestId = unique('LOST');
      const first = await service.write('term_op_01', requestId, 'RegisterHandover', args);
      expect(first).toMatchObject({ http: 202, body: { status: 'UNKNOWN' } });
      expect(first.body.result).toBeUndefined();
      const again = await service.write('term_op_01', requestId, 'RegisterHandover', args);
      expect([again.http < 300, again.body.txId, submits]).toEqual([true, first.body.txId, 1]);
      await expect(service.write('term_op_01', requestId, 'RegisterHandover', await newRegistration()))
        .rejects.toMatchObject({ httpStatus: 409, code: 'IDEMPOTENCY_KEY_CONFLICT' });
      // 다른 사용자의 같은 번호는 별개의 요청이다. 앞사람의 결과를 받지 않고 자기 권한으로 평가된다.
      expect(await service.write('carrier_drv_01', requestId, 'RegisterHandover', args)).toMatchObject({ http: 403, body: { error: { code: 'WRONG_MSP' } } });
      const settled = await until('자동 확정', async () => { const r = service.store.get('term_op_01', requestId)!; return r.status === 'COMMITTED' && r; }, 30);
      expect([settled.txId, submits]).toEqual([first.body.txId, 1]);
      expect(await service.write('term_op_01', requestId, 'RegisterHandover', args)).toMatchObject({ http: 200, body: { result: { handoverId: args[0] } } });
      expect(await p.op.get(H(args[0], 'history'))).toHaveLength(1);
    } finally {
      service.close();
    }
  });

  test('커밋 확인이 시간 초과되면 202 PENDING이고, 원장에서 찾아 확정한다', async () => {
    const impatient = openFabric(ROOT, { commitStatus: 1 }); // 실제 Gateway의 제한 시간을 1ms로 줄인다.
    const service = openService(() => impatient.ledger('terminal', 'term_op_01'));
    try {
      const requestId = unique('PENDING');
      const first = await service.write('term_op_01', requestId, 'RegisterHandover', await newRegistration());
      expect(first).toMatchObject({ http: 202, body: { status: 'PENDING' } });
      await until('자동 확정', async () => service.store.get('term_op_01', requestId)!.status === 'COMMITTED', 30);
    } finally {
      service.close(); impatient.close();
    }
  });

  test('만료된 뒤에 늦게 커밋된 거래는 소유자의 수동 재확인으로 바로잡는다', async () => {
    let submitLate!: () => Promise<unknown>;
    const undelivered = afterEndorse(operator(), async (endorsed) => {
      submitLate = () => endorsed.submit();
      return { ...endorsed, submit: async () => { throw Object.assign(new Error('4 DEADLINE_EXCEEDED'), { code: 4, details: [] }); } };
    });
    const service = openService(() => undelivered, 2);
    try {
      const requestId = unique('LATE');
      const first = await service.write('term_op_01', requestId, 'RegisterHandover', await newRegistration());
      const row = () => service.store.get('term_op_01', requestId)!;
      // 실제 qscc의 "그런 거래가 없다"는 답이 이어진 시간만 센다.
      await until('만료', async () => row().status === 'UNKNOWN_EXPIRED', 30);
      expect(await service.reconciler.checkNow(row())).toMatchObject({ lookup: 'NOT_FOUND', row: { status: 'UNKNOWN_EXPIRED' } });
      await submitLate();
      await p.transaction(first.body.txId);
      expect(await service.reconciler.checkNow(row())).toMatchObject({ lookup: 'FOUND', row: { status: 'COMMITTED', txId: first.body.txId } });
    } finally {
      service.close();
    }
  });
});

test('6(a) 정상: 관제와 독립 비교가 모두 MATCHED', async () => {
  const status = await p.matched();
  expect(status.peers.terminal.commitHash).toMatch(/^[0-9a-f]{64}$/);
  expect(status.peers.carrier).toEqual(status.peers.terminal);
  const verified = verifyLedger();
  record('6a-matched', { status, verified });
  expect(verified.exitCode).toBe(0);
  expect(verified.output).toContain('판정: MATCHED (' + status.ledger.comparedBlock + '번 블록 비교)');
  await dashboard.capture('6a-dashboard-matched', 'MATCHED', 'UP');
});

test('5(a)(d), 6(b) 운송사 Peer 중단: 쓰기는 503, 관제는 DOWN/UNAVAILABLE → SYNCING → SYNC_STALLED → MATCHED', async () => {
  const h = await p.checked();
  const started = Date.now();
  const series: object[] = [];
  const observe = async (event = '') => {
    const { peers, ledger } = await p.status();
    const height = (peer: { status: string; height: number | null }) => peer.height ?? peer.status;
    const entry = { sec: Math.round((Date.now() - started) / 100) / 10, terminal: height(peers.terminal), carrier: height(peers.carrier), ledger: ledger.status, ...(event && { event }) };
    series.push(entry);
    return entry;
  };
  const reach = (ledger: string) => until(ledger, async () => (await observe()).ledger === ledger, 90, 500);
  await observe('정상');

  docker('stop', 'peer0.carrier');
  await reach('UNAVAILABLE');
  expect((await p.status()).peers).toMatchObject({ terminal: { status: 'UP' }, carrier: { status: 'DOWN' } });
  const refused = await Promise.all([
    p.registration().then((body) => p.op.write('/api/handovers', body)),
    p.op.write(H(h.handoverId, 'approve'), { expectedPayloadHash: h.currentPayloadHash }),
    p.drv.write(H(h.handoverId, 'approve'), { expectedPayloadHash: h.currentPayloadHash }),
  ]);
  for (const r of refused) expect(r).toMatchObject({ http: 503, body: { status: 'FAILED_ENDORSEMENT', error: { code: 'FAILED_ENDORSEMENT' } } });
  expect(await p.op.get(H(h.handoverId))).toEqual(h);
  const verified = verifyLedger();
  expect(verified.exitCode).toBe(1);
  expect(verified.output).toContain('판정: UNAVAILABLE');
  await dashboard.capture('6b-dashboard-unavailable', 'UNAVAILABLE', 'DOWN');

  // 한쪽 보증만 받은 거래는 무효지만 블록에는 남는다. 이것으로 터미널의 원장만 앞서가게 만든다.
  const sole = openSoleEndorser(ROOT, 'terminal', 'term_op_01', operator());
  const service = openService(() => sole.ledger);
  try {
    for (let i = 0; i < 2; i++) {
      expect((await service.write('term_op_01', unique('R'), 'RegisterHandover', await newRegistration())).body.validationCode).toBe(10);
    }
  } finally {
    service.close(); sole.close();
  }
  await observe('운송사 Peer가 멈춘 동안 블록 2개 생성');
  // Orderer를 멈춘 채 켜면 밀린 블록을 받지 못해 뒤처진 상태가 유지된다.
  docker('stop', 'orderer.porttrust');
  docker('start', 'peer0.carrier');
  await reach('SYNCING');
  await reach('SYNC_STALLED');
  await dashboard.capture('5d-dashboard-sync-stalled', 'SYNC_STALLED', 'UP');
  docker('start', 'orderer.porttrust');
  await observe('Orderer 복구');
  await reach('MATCHED');
  await writable();
  await reach('MATCHED');
  record('5-peer-outage', { refused: refused.map((r) => ({ http: r.http, status: r.body.status })), series, verifiedWhileDown: verified });
  const states = series.map((s: any) => s.ledger).filter((s, i, all) => s !== all[i - 1]);
  expect(states.slice(0, 5)).toEqual(['MATCHED', 'UNAVAILABLE', 'SYNCING', 'SYNC_STALLED', 'MATCHED']);
  // 중단 전에 거부된 승인은 복구 후 새 요청 번호로 이어서 할 수 있다.
  expect((await p.approve(p.op, h)).status).toBe('PARTIALLY_APPROVED');
});

test('한쪽 Peer만 재시작해도 진행 중이던 인계를 이어서 처리한다', async () => {
  // 켜져 있던 Peer는 캐시에서, 재시작한 Peer는 CouchDB에서 상태를 읽는다. JSON 키 순서가 달라도 보증이 같아야 한다.
  const [checked, partial, handed] = await Promise.all([p.checked(), p.checked().then((h) => p.approve(p.op, h)), p.handedOver()]);
  await p.drv.commit(H(handed.handoverId, 'disputes'), { reason: '봉인번호 오입력', evidences: [await p.drv.evidence()] });
  await p.agreed(handed.handoverId);
  const correction = await p.op.commit(H(handed.handoverId, 'corrections'), {
    resolutionType: 'CONFIRM_HANDOVER', reason: '재확인', proposedChanges: { summary: '봉인번호', adjustedFields: { sealNo: 'S9', notes: '비고', a: 1 } },
  });
  await p.agreed(handed.handoverId);
  const restartedAt = new Date().toISOString();
  docker('restart', 'peer0.carrier');
  await p.matched();
  await writable();
  const whileRecovering = endorsementFailures(restartedAt);
  const recoveredAt = new Date().toISOString();
  const writes: [string, () => Promise<{ http: number; body: any }>][] = [
    ['승인', () => p.op.write(H(checked.handoverId, 'approve'), { expectedPayloadHash: checked.currentPayloadHash })],
    ['완료 승인', () => p.drv.write(H(partial.handoverId, 'approve'), { expectedPayloadHash: partial.currentPayloadHash })],
    ['정정 합의', () => p.drv.write(`/api/corrections/${correction.result.correctionId}/approve`, { reason: '동의' })],
  ];
  const outcomes: Record<string, string[]> = {};
  await Promise.all(writes.map(async ([name, write]) => {
    outcomes[name] = [];
    for (let i = 0; i < 5; i++) {
      const r = await write();
      outcomes[name].push(`${r.http} ${r.body.status}`);
      if (r.http === 200) break;
      await sleep(4_000);
    }
  }));
  record('5e-peer-restart', { outcomes, endorsementFailures: { whileRecovering, afterRecovery: endorsementFailures(recoveredAt) } });
  expect(outcomes).toEqual({ 승인: ['200 COMMITTED'], '완료 승인': ['200 COMMITTED'], '정정 합의': ['200 COMMITTED'] });
});

test('5(c) 보증을 기다리던 중 API가 강제 종료되면 재시작 때 FAILED_INTERRUPTED로 끝낸다', async () => {
  const requestId = unique('INIT');
  const body = await p.registration();
  docker('pause', 'peer0.carrier'); // 연결은 살아 있지만 답이 없어 보증이 끝나지 않는다.
  try {
    const lost = p.op.write('/api/handovers', body, requestId).then(() => 'answered', () => 'lost');
    await until('INIT', async () => (await p.op.send('GET', `/api/requests/${requestId}`)).body.status === 'INIT', 10);
    docker('kill', 'api-terminal');
    expect(await lost).toBe('lost');
  } finally {
    docker('unpause', 'peer0.carrier');
  }
  docker('start', 'api-terminal');
  await until('재로그인', () => p.op.login());
  expect(await request(requestId)).toMatchObject({ status: 'FAILED_INTERRUPTED', txId: null });
  expect(await p.op.write('/api/handovers', body, requestId)).toMatchObject({ http: 503, body: { status: 'FAILED_INTERRUPTED' } });
  await writable();
  expect((await p.op.send('GET', H(body.handoverId))).http).toBe(404);
});

test('5(c) 자기 Peer가 멈춘 동안은 만료하지 않고, 재시작 후 이어서 세어 UNKNOWN_EXPIRED로 끝낸다', async () => {
  await p.matched();
  const body = await p.registration();
  const requestId = unique('UNKNOWN');
  docker('stop', 'orderer.porttrust');
  const lost = await p.op.write('/api/handovers', body, requestId);
  expect(lost).toMatchObject({ http: 202, body: { status: 'UNKNOWN' } });
  docker('stop', 'peer0.terminal');
  docker('start', 'orderer.porttrust');
  const paused = await until('일시 정지', async () => { const r = await request(requestId); return r.reconcileState === 'PAUSED_PEER_UNAVAILABLE' && r; });
  await sleep(12_000); // 만료 기준(10초)보다 오래 멈춰 둔다.
  const still = await request(requestId);
  expect(still).toMatchObject({ status: 'UNKNOWN', reconcileState: 'PAUSED_PEER_UNAVAILABLE', reconcileElapsedValidSec: paused.reconcileElapsedValidSec });
  docker('kill', 'api-terminal');
  docker('start', ...TERMINAL);
  await until('재로그인', () => p.op.login());
  const expired = await until('만료', async () => { const r = await request(requestId); return r.status === 'UNKNOWN_EXPIRED' && r; }, 90);
  expect(expired.txId).toBe(lost.body.txId);
  expect(expired.reconcileElapsedValidSec).toBeGreaterThanOrEqual(10);
  const rechecked = await p.op.send('POST', `/api/requests/${requestId}/reconcile`);
  expect(rechecked).toMatchObject({ http: 200, body: { lookup: 'NOT_FOUND', status: 'UNKNOWN_EXPIRED' } });
  expect((await p.op.send('GET', H(body.handoverId))).http).toBe(404); // 자동으로 다시 제출하지 않았다.
  record('5c-expiry', { lost: lost.body, pausedFor12Sec: still, expired, rechecked: rechecked.body });
});
