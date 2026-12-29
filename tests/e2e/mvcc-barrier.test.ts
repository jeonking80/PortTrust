// 시나리오 3: 두 거래가 모두 보증을 받은 뒤에만 제출되게 막아, MVCC 충돌을 매번 똑같이 재현한다.
import path from 'node:path';
import type { Ledger } from '../../backend/src/fabric';
import { H, record, signIn, unique, type Parties } from '../support/api';
import { afterEndorse, barrier, openFabric, openService } from '../support/fabric';

const COMMITTED = '200 COMMITTED 0';
const MVCC_CONFLICT = '409 INVALID_MVCC 11';
const summary = (r: { http: number; body: Record<string, any> }) => `${r.http} ${r.body.status} ${r.body.validationCode}`;

let p: Parties;
let fabric: ReturnType<typeof openFabric>;
beforeAll(async () => { p = await signIn(); fabric = openFabric(path.resolve(__dirname, '../..')); });
afterAll(() => fabric.close());

interface Contender { ledger: Ledger; owner: string; fn: string; args: string[] }
async function race(contenders: Contender[]) {
  const gate = barrier(contenders.length);
  const replies = await Promise.all(contenders.map(async ({ ledger, owner, fn, args }) => {
    const times = { endorsedAt: 0, submittedAt: 0 };
    const service = openService(() => afterEndorse(ledger, async (endorsed) => {
      times.endorsedAt = performance.now();
      await gate();
      return { ...endorsed, submit: () => { times.submittedAt = performance.now(); return endorsed.submit(); } };
    }));
    try {
      const reply = await service.write(owner, unique('R'), fn, args);
      return { fn, ...reply, ...times };
    } finally {
      service.close();
    }
  }));
  // 늦은 보증이 끝난 뒤에야 첫 제출이 있었다. 둘 다 같은 버전을 읽었다는 뜻이다.
  expect(Math.max(...replies.map((r) => r.endorsedAt))).toBeLessThanOrEqual(Math.min(...replies.map((r) => r.submittedAt)));
  expect(replies.map(summary).sort()).toEqual([COMMITTED, MVCC_CONFLICT]);
  const winner = replies.find((r) => r.http === 200)!;
  const loser = replies.find((r) => r.http === 409)!;
  const [won, lost] = await Promise.all([p.transaction(winner.body.txId), p.transaction(loser.body.txId)]);
  // 진 거래도 양측 보증은 정상이었고, 충돌 때문에만 무효가 됐다.
  expect(won.carrier).toMatchObject({ validationCode: 0 });
  expect(lost.carrier).toMatchObject({ validationCode: 11, endorsingMsps: ['CarrierOrgMSP', 'TerminalOrgMSP'] });
  const firstSubmit = Math.min(...replies.map((r) => r.submittedAt));
  return {
    winner, loser,
    evidence: replies.map((r) => ({
      fn: r.fn, http: r.http, status: r.body.status, validationCode: r.body.validationCode, txId: r.body.txId,
      endorsedMsBeforeFirstSubmit: Math.round(firstSubmit - r.endorsedAt), submittedMsAfterFirstSubmit: Math.round(r.submittedAt - firstSubmit),
    })),
  };
}

test('같은 인계를 양측이 동시에 승인하면 항상 1건만 커밋된다 (5회)', async () => {
  const rounds = await Promise.all(Array.from({ length: 5 }, async () => {
    const h = await p.checked();
    const { evidence } = await race([
      { ledger: fabric.ledger('terminal', 'term_op_01'), owner: 'term_op_01', fn: 'ApproveByTerminal', args: [h.handoverId, h.currentPayloadHash] },
      { ledger: fabric.ledger('carrier', 'carrier_drv_01'), owner: 'carrier_drv_01', fn: 'ApproveByCarrier', args: [h.handoverId, h.currentPayloadHash] },
    ]);
    const after = await p.agreed(h.handoverId);
    expect(after.status).toBe('PARTIALLY_APPROVED');
    expect([after.approvals.terminal, after.approvals.carrier].filter(Boolean)).toHaveLength(1);
    const history = (await p.mon.get(H(h.handoverId, 'history'))).map((e: any) => e.value.status);
    expect(history).toEqual(['PARTIALLY_APPROVED', 'CARRIER_CHECKED', 'REGISTERED']);
    // 진 쪽은 최신 상태를 보고 다시 승인해 완료할 수 있다.
    expect((await p.approve(after.approvals.terminal ? p.drv : p.op, after)).status).toBe('HANDED_OVER');
    return { handoverId: h.handoverId, evidence, history };
  }));
  record('3a-mvcc-approval', rounds);
});

test('같은 컨테이너를 동시에 등록하면 항상 1건만 커밋된다 (5회)', async () => {
  const rounds = await Promise.all(Array.from({ length: 5 }, async () => {
    const [a, b] = await Promise.all([p.registration(), p.registration()]);
    const ledger = fabric.ledger('terminal', 'term_op_01');
    const { winner, evidence } = await race([a, b].map(({ handoverId, ...input }) => ({
      ledger, owner: 'term_op_01', fn: 'RegisterHandover', args: [handoverId, JSON.stringify({ ...input, containerNo: a.containerNo })],
    })));
    await p.agreed(winner.body.result.handoverId);
    const { items } = await p.mon.get(`/api/handovers?containerNo=${a.containerNo}`);
    expect(items.map((h: any) => h.handoverId)).toEqual([winner.body.result.handoverId]);
    return { containerNo: a.containerNo, evidence };
  }));
  record('3b-mvcc-container', rounds);
});

test('보증만 받아 둔 등록은, 그 사이 같은 컨테이너가 등록·취소되었으면 늦게 제출해도 무효다', async () => {
  const { handoverId, ...input } = await p.registration();
  let release!: () => void;
  let endorsed!: () => void;
  const held = new Promise<void>((resolve) => { release = resolve; });
  const ready = new Promise<void>((resolve) => { endorsed = resolve; });
  const service = openService(() => afterEndorse(fabric.ledger('terminal', 'term_op_01'), async (e) => { endorsed(); await held; return e; }));
  try {
    const late = service.write('term_op_01', unique('R'), 'RegisterHandover', [handoverId, JSON.stringify(input)]);
    await ready;
    const between = await p.registered({ containerNo: input.containerNo });
    await p.op.commit(H(between.handoverId, 'cancel'), { reason: '배차 변경' });
    // 겉보기에는 보증 때와 같은 '비어 있음'이지만 원장의 버전이 달라 무효가 되어야 한다.
    expect((await p.agreed(between.handoverId)).status).toBe('CANCELLED');
    release();
    const reply = await late;
    expect(summary(reply)).toBe(MVCC_CONFLICT);
    const tx = await p.transaction(reply.body.txId);
    expect([tx.terminal.validationCode, tx.carrier.validationCode]).toEqual([11, 11]);
    expect((await p.op.send('GET', H(handoverId))).http).toBe(404);
    record('3c-mvcc-late-commit', { reply, ledger: tx });
  } finally {
    service.close();
  }
});
