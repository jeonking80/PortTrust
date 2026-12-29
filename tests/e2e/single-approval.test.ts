// 시나리오 1: 한 기관의 승인이나 한 Peer의 보증만으로는 인계가 완료되지 않는다.
import path from 'node:path';
import { H, NORMAL_CHECK, record, signIn, unique, type Parties } from '../support/api';
import { openFabric, openService, openSoleEndorser } from '../support/fabric';

const ROOT = path.resolve(__dirname, '../..');
let p: Parties;
beforeAll(async () => { p = await signIn(); });

test('(a) 터미널만 승인하면 양측 Peer가 보증했어도 PARTIALLY_APPROVED에 머문다', async () => {
  const h = await p.checked();
  const { txId } = await p.op.commit(H(h.handoverId, 'approve'), { expectedPayloadHash: h.currentPayloadHash });
  const after = await p.agreed(h.handoverId);
  expect(after).toMatchObject({ status: 'PARTIALLY_APPROVED', approvals: { terminal: { enrollmentId: 'term_op_01' }, carrier: null } });
  // 같은 거래의 기술 보증은 두 기관이다. 보증이 업무 승인을 대신하지 않는다.
  const tx = await p.transaction(txId);
  expect(tx.terminal).toMatchObject({ validationCode: 0, endorsingMsps: ['CarrierOrgMSP', 'TerminalOrgMSP'] });
  expect(tx.carrier).toEqual(tx.terminal);
  record('1a-single-approval', { status: after.status, approvals: { terminal: true, carrier: false }, endorsement: tx });
  expect((await p.approve(p.drv, after)).status).toBe('HANDED_OVER');
});

test('(b) 한쪽 Peer만 보증한 등록과 승인은 커밋 검증에서 코드 10으로 무효가 되고 HTTP 422다', async () => {
  const fabric = openFabric(ROOT);
  const sole = openSoleEndorser(ROOT, 'terminal', 'term_op_01', fabric.ledger('terminal', 'term_op_01'));
  const service = openService(() => sole.ledger);
  try {
    const [{ handoverId, ...input }, target] = await Promise.all([p.registration(), p.checked()]);
    const replies = await Promise.all([
      service.write('term_op_01', unique('R'), 'RegisterHandover', [handoverId, JSON.stringify(input)]),
      service.write('term_op_01', unique('R'), 'ApproveByTerminal', [target.handoverId, target.currentPayloadHash]),
    ]);
    const ledger = [];
    for (const r of replies) {
      expect(r).toMatchObject({ http: 422, body: { status: 'INVALID_ENDORSEMENT_POLICY', validationCode: 10 } });
      const tx = await p.transaction(r.body.txId);
      for (const peer of [tx.terminal, tx.carrier]) expect(peer).toMatchObject({ validationCode: 10, endorsingMsps: ['TerminalOrgMSP'] });
      ledger.push(tx);
    }
    record('1b-endorsement-policy-failure', { replies, ledger });
    // 원장 상태는 그대로다. 컨테이너도 잠기지 않아 정상 절차로 등록할 수 있다.
    expect((await p.op.send('GET', H(handoverId))).http).toBe(404);
    expect(await p.agreed(target.handoverId)).toEqual(target);
    await p.op.commit('/api/handovers', { handoverId, ...input });
    await p.agreed(handoverId);
    await p.drv.commit(H(handoverId, 'carrier-check'), { carrierCheck: NORMAL_CHECK });
  } finally {
    service.close(); sole.close(); fabric.close();
  }
});
