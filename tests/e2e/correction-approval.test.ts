// 시나리오 7: 정정은 제안만으로 효력이 없고, 한 번에 1건이며, 상대 기관이 합의해야 해소된다. 원본은 바뀌지 않는다.
import { H, record, signIn, type Client, type Handover, type Parties } from '../support/api';

let p: Parties;
beforeAll(async () => { p = await signIn(); });

/** 정정으로 절대 바뀌면 안 되는 값 */
const original = ({ handoverId, containerNo, sealNo, assignedCarrierMsp, assignedDriverId, terminalCheck, carrierCheck, evidences, approvals,
  payloadFrozen, frozenPayloadHash, currentPayloadHash, txProposalTime }: Handover) => ({ handoverId, containerNo, sealNo, assignedCarrierMsp,
  assignedDriverId, terminalCheck, carrierCheck, evidences, approvals, payloadFrozen, frozenPayloadHash, currentPayloadHash, txProposalTime });
const corrections = (id: string) => p.mon.get(H(id, 'corrections'));
const decide = (client: Client, correctionId: string, action: string, reason = '사유') => client.write(`/api/corrections/${correctionId}/${action}`, { reason });
const code = ({ http, body }: { http: number; body: any }) => `${http} ${body.error?.code ?? body.status}`;

async function dispute(h: Handover): Promise<Handover> {
  await p.drv.commit(H(h.handoverId, 'disputes'), { reason: '봉인번호 오입력', evidences: [await p.drv.evidence()] });
  return p.agreed(h.handoverId);
}
const proposal = (resolutionType: string, sealNo: string) =>
  ({ resolutionType, reason: '현장 재확인', proposedChanges: { summary: `봉인번호 ${sealNo}`, adjustedFields: { sealNo } } });
async function propose(id: string, body: object): Promise<string> {
  const { result } = await p.op.commit(H(id, 'corrections'), body);
  await p.agreed(id);
  return result.correctionId;
}

test('CONFIRM_HANDOVER: 중복 제안·자기 승인·미배정 승인을 막고, 철회 후 재제안에 합의하면 완료로 돌아간다', async () => {
  const before = await p.handedOver();
  const id = before.handoverId;
  await dispute(before);
  const first = await propose(id, proposal('CONFIRM_HANDOVER', 'SL2026BUS008'));
  expect(await p.agreed(id)).toMatchObject({ status: 'DISPUTED', activeCorrectionId: first, resolvedCorrectionId: null });

  const blocked = {
    '(a) 진행 중 중복 제안(제안 기관)': code(await p.op.write(H(id, 'corrections'), proposal('CONFIRM_HANDOVER', 'SL2026BUS007'))),
    '(a) 진행 중 중복 제안(상대 기관)': code(await p.drv.write(H(id, 'corrections'), proposal('CANCEL_BY_AGREEMENT', 'SL2026BUS007'))),
    '(b) 제안 기관의 자기 승인': code(await decide(p.op, first, 'approve')),
    '(b) 제안 기관의 자기 반려': code(await decide(p.op, first, 'reject')),
    '(b) 미배정 기사의 승인': code(await decide(p.drv2, first, 'approve')),
    '(c) 상대 기관의 철회': code(await decide(p.drv, first, 'withdraw')),
  };
  expect(Object.values(blocked)).toEqual(['409 ACTIVE_CORRECTION_EXISTS', '409 ACTIVE_CORRECTION_EXISTS', '403 SELF_APPROVAL_FORBIDDEN',
    '403 SELF_APPROVAL_FORBIDDEN', '403 UNASSIGNED_DRIVER', '403 WRONG_MSP']);

  expect(code(await decide(p.op, first, 'withdraw', '번호를 잘못 적음'))).toBe('200 COMMITTED');
  expect(await p.agreed(id)).toMatchObject({ status: 'DISPUTED', activeCorrectionId: null, resolvedCorrectionId: null });
  expect(code(await decide(p.drv, first, 'approve'))).toBe('409 INVALID_STATE_TRANSITION'); // 철회된 제안은 되살릴 수 없다.
  const second = await propose(id, proposal('CONFIRM_HANDOVER', 'SL2026BUS009'));
  expect([first, second]).toEqual([`${id}:1`, `${id}:2`]);
  const accepted = await decide(p.drv, second, 'approve', '동의');
  expect(code(accepted)).toBe('200 COMMITTED');

  const after = await p.agreed(id);
  expect(after).toMatchObject({ status: 'HANDED_OVER', disputedFromStatus: null, activeCorrectionId: null, resolvedCorrectionId: second });
  expect(original(after)).toEqual(original(before));
  const records = await corrections(id);
  expect(records.map((c: any) => [c.seq, c.status])).toEqual([[1, 'CORRECTION_WITHDRAWN'], [2, 'CORRECTION_ACCEPTED']]);
  expect(records[0]).toMatchObject({ withdrawnBy: { enrollmentId: 'term_op_01', reason: '번호를 잘못 적음' }, counterPartyDecision: null });
  expect(records[1]).toMatchObject({
    proposedChanges: { adjustedFields: { sealNo: 'SL2026BUS009' } }, counterPartyDecision: { enrollmentId: 'carrier_drv_01', decision: 'APPROVED' },
  });
  // 정정 기록과 인계 상태는 한 거래로 함께 바뀌었다.
  const [latest] = await p.mon.get(H(id, 'history'));
  expect([latest.txId, records[1].counterPartyDecision.txId]).toEqual([accepted.body.txId, accepted.body.txId]);
  record('7a-confirm-handover', { blocked, before, after, disputes: await p.mon.get(H(id, 'disputes')), corrections: records });
});

test('CANCEL_BY_AGREEMENT: 반려 후 재제안에 합의하면 취소되고, 같은 컨테이너로 한 번만 다시 등록할 수 있다', async () => {
  const before = await p.approve(p.op, await p.checked());
  const id = before.handoverId;
  await dispute(before);
  const first = await propose(id, proposal('CANCEL_BY_AGREEMENT', 'SL2026BUS002'));
  expect(code(await decide(p.drv, first, 'reject', '봉인 사진 필요'))).toBe('200 COMMITTED');
  expect(await p.agreed(id)).toMatchObject({ status: 'DISPUTED', activeCorrectionId: null });
  const containerNo = before.containerNo;
  expect(code(await p.op.write('/api/handovers', await p.registration({ containerNo })))).toBe('409 CONTAINER_ALREADY_ACTIVE');
  const second = await propose(id, proposal('CANCEL_BY_AGREEMENT', 'SL2026BUS002'));
  expect(code(await decide(p.drv, second, 'approve'))).toBe('200 COMMITTED');

  const cancelled = await p.agreed(id);
  expect(cancelled).toMatchObject({ status: 'CANCELLED', cancelReason: 'CANCEL_BY_AGREEMENT: 현장 재확인', resolvedCorrectionId: second });
  expect(original(cancelled)).toEqual(original(before));
  const replacement = await p.registered({ containerNo, supersedesHandoverId: id, sealNo: 'SL2026BUS002' });
  expect(replacement.supersedesHandoverId).toBe(id);
  const superseded = await p.agreed(id);
  expect(superseded.supersededByHandoverId).toBe(replacement.handoverId);
  // 대체 건을 취소해 컨테이너가 비어도 원래 건은 두 번 대체할 수 없다.
  await p.op.commit(H(replacement.handoverId, 'cancel'), { reason: '배차 변경' });
  await p.agreed(replacement.handoverId);
  const again = code(await p.op.write('/api/handovers', await p.registration({ containerNo, supersedesHandoverId: id })));
  expect(again).toBe('409 SUPERSEDE_NOT_ALLOWED');
  record('7b-cancel-by-agreement', { before, after: superseded, replacement, secondReplacement: again, corrections: await corrections(id) });
});

test('완료된 인계를 뒤늦게 합의 취소해도, 같은 컨테이너의 다음 인계는 잠금이 풀리지 않는다', async () => {
  const old = await p.handedOver();
  const next = await p.registered({ containerNo: old.containerNo });
  await dispute(old);
  const correctionId = await propose(old.handoverId, proposal('CANCEL_BY_AGREEMENT', 'SL2026BUS003'));
  expect(code(await decide(p.drv, correctionId, 'approve'))).toBe('200 COMMITTED');
  expect((await p.agreed(old.handoverId)).status).toBe('CANCELLED');
  expect(await p.agreed(next.handoverId)).toEqual(next);
  expect(code(await p.op.write('/api/handovers', await p.registration({ containerNo: old.containerNo })))).toBe('409 CONTAINER_ALREADY_ACTIVE');
});
