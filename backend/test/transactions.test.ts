import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Reconciler } from '../src/reconciler';
import { RequestStore } from '../src/store';
import { toResponse, TransactionService, type WriteRequest } from '../src/transactions';
import { business, FakeLedger, orderer5xx, ordererLost, peerDown } from './fakes';

const OWNER = 'carrier_drv_01';
let ledger: FakeLedger;
let store: RequestStore;
let reconciler: Reconciler;
let service: TransactionService;
const log = () => undefined;
const start = (dbPath = ':memory:') => {
  store = new RequestStore(dbPath);
  reconciler = new Reconciler(store, (_owner, txId) => ledger.transaction(txId), 180, log);
  service = new TransactionService(store, reconciler, () => ledger, log);
};
const run = (over: Partial<WriteRequest> = {}) =>
  service.execute({ owner: OWNER, requestId: 'r1', method: 'POST', path: '/p', body: { a: 1, b: 2 }, fn: 'F', args: ['x'], ...over });
const row = () => store.get(OWNER, 'r1')!;

beforeEach(() => {
  jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate'] });
  ledger = new FakeLedger();
  start();
});
afterEach(() => { reconciler.stop(); store.close(); jest.useRealTimers(); });

describe('거래 단계별 결과', () => {
  test('성공하면 200과 체인코드 결과를 돌려준다', async () => {
    const { httpStatus, body } = toResponse(await run());
    expect(httpStatus).toBe(200);
    expect(body).toMatchObject({ status: 'COMMITTED', validationCode: 0, result: { ok: true }, txId: expect.stringMatching(/1$/) });
    expect(body).not.toHaveProperty('error');
  });
  test('제출 직전에 SUBMITTING과 txId가 저장되어 있다', async () => {
    let saved;
    ledger.onSubmit = async () => { saved = row(); };
    await run();
    expect(saved).toMatchObject({ status: 'SUBMITTING', txId: expect.stringMatching(/1$/) });
  });
  test.each<[number, string, number]>([[11, 'INVALID_MVCC', 409], [10, 'INVALID_ENDORSEMENT_POLICY', 422], [12, 'INVALID_OTHER', 422]])(
    '검증 코드 %i → %s', async (code, status, http) => {
      ledger.onStatus = async () => code;
      const { httpStatus, body } = toResponse(await run());
      expect(httpStatus).toBe(http);
      expect(body).toMatchObject({ status, validationCode: code, error: { code: status, message: expect.any(String) } });
      expect(body).not.toHaveProperty('result');
    });
  test('체인코드 거부는 제출하지 않고 그 코드로 응답한다', async () => {
    ledger.onEndorse = async () => { throw business('PORTTRUST_ERR:403:UNASSIGNED_DRIVER:배정되지 않은 기사'); };
    const { httpStatus, body } = toResponse(await run());
    expect([httpStatus, body.status, body.error]).toEqual([403, 'FAILED_ENDORSEMENT', { code: 'UNASSIGNED_DRIVER', message: '배정되지 않은 기사' }]);
    expect(ledger.submits).toBe(0);
  });
  test('Peer 중단은 503, 체인코드 예외는 500', async () => {
    ledger.onEndorse = async () => { throw peerDown(); };
    expect(toResponse(await run())).toMatchObject({ httpStatus: 503, body: { error: { code: 'FAILED_ENDORSEMENT' } } });
    ledger.onEndorse = async () => { throw business('boom'); };
    expect(toResponse(await run({ requestId: 'r2' }))).toMatchObject({ httpStatus: 500, body: { status: 'FAILED_ENDORSEMENT', error: { code: 'CHAINCODE_ERROR' } } });
  });
  test('Orderer가 확실히 거부하면 503으로 끝내고 확인을 이어 가지 않는다', async () => {
    ledger.onSubmit = async () => { throw orderer5xx(); };
    ledger.onTransaction = jest.fn(async () => null);
    expect(toResponse(await run())).toMatchObject({ httpStatus: 503, body: { status: 'FAILED_SUBMIT', error: { code: 'ORDERER_REJECTED' } } });
    await jest.advanceTimersByTimeAsync(60_000);
    expect(ledger.onTransaction).not.toHaveBeenCalled();
  });
  test.each<[string, string, () => void]>([
    ['UNKNOWN', '제출 중 통신 실패', () => { ledger.onSubmit = async () => { throw ordererLost(); }; }],
    ['PENDING', '커밋 대기 시간 초과', () => { ledger.onStatus = async () => { throw peerDown(); }; }],
  ])('%s: %s는 202이며 다시 제출하지 않고 원장에서 확인한다', async (status, _name, arrange) => {
    arrange();
    const { httpStatus, body } = toResponse(await run());
    expect([httpStatus, body.status]).toEqual([202, status]);
    expect(body).not.toHaveProperty('result');
    ledger.onTransaction = async () => ({ validationCode: 0, endorsingMsps: [] });
    await jest.advanceTimersByTimeAsync(2_000);
    expect(toResponse(row())).toMatchObject({ httpStatus: 200, body: { status: 'COMMITTED', result: { ok: true } } });
    expect(ledger.submits).toBe(1);
  });
});

describe('멱등 처리', () => {
  test('같은 요청은 새 거래 없이 저장된 결과를 돌려준다(필드 순서 무관)', async () => {
    const first = toResponse(await run());
    expect(toResponse(await run({ body: { b: 2, a: 1 } }))).toEqual(first);
    expect(ledger.calls).toHaveLength(1);
  });
  test('실패한 결과도 처음과 똑같이 돌려준다', async () => {
    ledger.onEndorse = async () => { throw business('PORTTRUST_ERR:409:ALREADY_DISPUTED:x'); };
    const first = toResponse(await run());
    ledger.onEndorse = async () => '{}';
    expect(toResponse(await run())).toEqual(first);
  });
  test.each<[string, Partial<WriteRequest>]>([['본문', { body: { a: 2 } }], ['경로', { path: '/q' }], ['메서드', { method: 'PUT' }]])(
    '같은 번호로 %s이 다르면 409', async (_name, over) => {
      await run();
      await expect(run(over)).rejects.toMatchObject({ httpStatus: 409, code: 'IDEMPOTENCY_KEY_CONFLICT' });
      expect(ledger.calls).toHaveLength(1);
    });
  test('동시에 도착해도 한 번만 실행한다', async () => {
    const results = await Promise.all([run(), run(), run()]);
    expect(ledger.calls).toHaveLength(1);
    expect(results.map((r) => toResponse(r).httpStatus).sort()).toEqual([200, 202, 202]);
  });
  test('다른 사용자의 같은 번호는 별도로 처리한다', async () => {
    await run();
    ledger.onEndorse = async () => { throw business('PORTTRUST_ERR:403:UNASSIGNED_DRIVER:x'); };
    expect(toResponse(await run({ owner: 'carrier_drv_02' })).httpStatus).toBe(403);
    expect(row().status).toBe('COMMITTED');
  });
  test('사전 확인에 실패하면 요청 번호를 쓰지 않고, 재요청에서는 다시 확인하지 않는다', async () => {
    await expect(run({ precheck: async () => { throw new Error('증빙 없음'); } })).rejects.toThrow('증빙 없음');
    expect(row()).toBeUndefined();
    await run();
    const precheck = jest.fn();
    await run({ precheck });
    expect(precheck).not.toHaveBeenCalled();
  });
});

describe('리콘실러', () => {
  const unknown = async () => { ledger.onSubmit = async () => { throw ordererLost(); }; await run(); };

  test('미출현이 180초 넘게 이어져야 만료하고, 늦은 커밋은 수동 재확인으로 바로잡는다', async () => {
    await unknown();
    await jest.advanceTimersByTimeAsync(180_000);
    expect(row()).toMatchObject({ status: 'UNKNOWN', reconcileState: 'POLLING' });
    await jest.advanceTimersByTimeAsync(20_000);
    expect(row()).toMatchObject({ status: 'UNKNOWN_EXPIRED', reconcileState: 'IDLE' });
    expect(row().reconcileElapsedValidSec).toBeGreaterThanOrEqual(180);
    expect(await reconciler.checkNow(row())).toMatchObject({ lookup: 'NOT_FOUND', row: { status: 'UNKNOWN_EXPIRED' } });
    ledger.onTransaction = async () => { throw peerDown(); };
    expect(await reconciler.checkNow(row())).toMatchObject({ lookup: 'PEER_UNAVAILABLE', row: { status: 'UNKNOWN_EXPIRED' } });
    ledger.onTransaction = async () => ({ validationCode: 11, endorsingMsps: [] });
    expect(await reconciler.checkNow(row())).toMatchObject({ lookup: 'FOUND', row: { status: 'INVALID_MVCC', validationCode: 11 } });
    expect(ledger.submits).toBe(1);
  });
  test('수동 재확인으로 확정되면 예약된 확인은 원장에 묻지 않고 끝난다', async () => {
    await unknown();
    ledger.onTransaction = async () => ({ validationCode: 0, endorsingMsps: [] });
    expect((await reconciler.checkNow(row())).lookup).toBe('FOUND');
    const lookup = jest.fn(async () => { throw peerDown(); });
    ledger.onTransaction = lookup;
    await jest.advanceTimersByTimeAsync(60_000);
    expect(lookup).not.toHaveBeenCalled();
    expect(row()).toMatchObject({ status: 'COMMITTED', reconcileState: 'IDLE' });
  });
  test('Peer 장애 시간은 만료에 넣지 않는다', async () => {
    await unknown();
    await jest.advanceTimersByTimeAsync(60_000);
    const before = row().reconcileElapsedValidSec;
    ledger.onTransaction = async () => { throw peerDown(); };
    await jest.advanceTimersByTimeAsync(3_600_000);
    expect(row()).toMatchObject({ status: 'UNKNOWN', reconcileState: 'PAUSED_PEER_UNAVAILABLE', reconcileElapsedValidSec: before });
    ledger.onTransaction = async () => null;
    await jest.advanceTimersByTimeAsync(20_000);
    expect(row()).toMatchObject({ status: 'UNKNOWN', reconcileState: 'POLLING' });
    expect(row().reconcileElapsedValidSec - before).toBeLessThanOrEqual(20);
  });
  test('재시작하면 제출 전 요청은 끝내고, 나머지는 멈춘 시간을 빼고 이어서 확인한다', async () => {
    reconciler.stop(); store.close();
    const dir = mkdtempSync(path.join(tmpdir(), 'porttrust-'));
    try {
      start(path.join(dir, 't.db'));
      store.claim(OWNER, 'init', 'f');
      for (const status of ['SUBMITTING', 'PENDING', 'UNKNOWN'] as const) {
        store.claim(OWNER, status, 'f');
        store.update(OWNER, status, { status, txId: status, reconcileElapsedValidSec: 100 });
      }
      reconciler.stop(); store.close();
      await jest.advanceTimersByTimeAsync(3_600_000);

      start(path.join(dir, 't.db'));
      ledger.onTransaction = async (txId) => (txId === 'PENDING' ? { validationCode: 0, endorsingMsps: [] } : null);
      reconciler.recover();
      expect(toResponse(store.get(OWNER, 'init')!)).toMatchObject({ httpStatus: 503, body: { status: 'FAILED_INTERRUPTED' } });
      await jest.advanceTimersByTimeAsync(10_000);
      expect(store.get(OWNER, 'PENDING')!.status).toBe('COMMITTED');
      expect(store.get(OWNER, 'UNKNOWN')).toMatchObject({ status: 'UNKNOWN', reconcileElapsedValidSec: 105 });
      await jest.advanceTimersByTimeAsync(100_000);
      expect(store.get(OWNER, 'SUBMITTING')!.status).toBe('UNKNOWN_EXPIRED');
      expect(ledger.submits).toBe(0);
    } finally {
      reconciler.stop(); store.close();
      rmSync(dir, { recursive: true });
      start();
    }
  });
  test('확정된 결과는 늦게 도착한 다른 상태로 바뀌지 않는다', async () => {
    await run();
    expect(store.update(OWNER, 'r1', { status: 'PENDING' }).status).toBe('COMMITTED');
    ledger.onTransaction = jest.fn();
    expect((await reconciler.checkNow(row())).lookup).toBe('NOT_NEEDED');
    expect(ledger.onTransaction).not.toHaveBeenCalled();
  });
});
