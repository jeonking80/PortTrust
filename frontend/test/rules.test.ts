import { describe, expect, test } from 'vitest';
import { availableActions, compare, completedSteps, nextStep, normalizeContainerNo, reportedProblems } from '../src/rules';
import { buildTimeline } from '../src/timeline';
import { actor, carrierCheck, correction, dispute, handover, time } from './helpers';

const approval = (org: 'terminal' | 'carrier', txId = 'a') => ({ ...actor(org, txId), role: 'r', approvedPayloadHash: 'h' });

describe('상태별 작업 (기획서 2.2)', () => {
  test.each([
    ['REGISTERED', {}, ['cancel'], ['check']],
    ['CARRIER_CHECKED', {}, ['approve', 'dispute'], ['approve', 'check', 'dispute']],
    ['PARTIALLY_APPROVED', { approvals: { terminal: approval('terminal'), carrier: null } }, ['dispute'], ['approve', 'dispute']],
    ['HANDED_OVER', {}, ['dispute'], ['dispute']],
    ['DISPUTED', {}, ['propose'], ['propose']],
    ['CANCELLED', {}, ['reregister'], []],
    ['CANCELLED', { supersededByHandoverId: 'H-2' }, [], []],
  ] as const)('%s %j', (status, over, terminal, carrier) => {
    const h = handover({ status, ...over } as never);
    expect(availableActions('terminal', h, null)).toEqual(terminal);
    expect(availableActions('carrier', h, null)).toEqual(carrier);
  });
  test('진행 중인 정정은 제안한 쪽이 철회하고 상대가 결정한다', () => {
    const h = handover({ status: 'DISPUTED', activeCorrectionId: 'H-1:1' });
    expect(availableActions('terminal', h, correction())).toEqual(['withdraw']);
    expect(availableActions('carrier', h, correction())).toEqual(['decide']);
    expect(availableActions('carrier', h, null)).toEqual([]);
    expect(availableActions('carrier', { ...h, activeCorrectionId: 'H-1:2' }, correction())).toEqual([]);
  });
});

describe('양측 비교와 합의 정정 표시', () => {
  const accepted = (adjustedFields: Record<string, unknown>) => correction({ status: 'CORRECTION_ACCEPTED', proposedChanges: { summary: 's', adjustedFields } });
  const row = (c: ReturnType<typeof compare>, label: string) => c.rows.find((r) => r.label === label)!;
  test('원본과 합의한 값을 함께 보여주고, 자리가 없는 항목도 빠뜨리지 않는다', () => {
    const c = compare(handover(), accepted({ sealNo: 'SL2026BUS009', 'terminalCheck.exteriorDamage': true, memo: { a: 1 } }));
    expect(row(c, '봉인번호').terminal).toMatchObject({ text: 'SL2026BUS001', agreed: 'SL2026BUS009' });
    expect(row(c, '외관 파손').terminal).toMatchObject({ text: '없음', agreed: '있음', tone: 'good' });
    expect(c.facts[0]).toMatchObject({ key: 'containerNo', text: 'CSQU3054383', agreed: null });
    expect(c.others).toMatchObject([{ label: 'memo', text: '-', agreed: '{"a":1}' }]);
  });
  test('합의되지 않은 제안은 표시하지 않는다', () => {
    const c = compare(handover(), correction());
    expect([...c.facts, ...c.rows.flatMap((r) => [r.terminal, r.carrier])].every((cell) => !cell?.agreed)).toBe(true);
  });
  test('운송사가 확인한 뒤에만 다른 값을 표시하며, 특이사항은 비교하지 않는다', () => {
    const differs = (h: ReturnType<typeof handover>) => compare(h, null).rows.filter((r) => r.differs).map((r) => r.label);
    expect(differs(handover())).toEqual([]);
    expect(differs(handover({ carrierCheck: { ...carrierCheck, exteriorDamage: true, notes: '긁힘' } }))).toEqual(['외관 파손']);
    expect(row(compare(handover(), null), '바닥 청결').carrier).toBeNull();
  });
});

test('누가 할 차례인지 상태와 진행 중인 정정으로 정한다', () => {
  const one = { approvals: { terminal: approval('terminal'), carrier: null } };
  const turns = (over: object, active: Parameters<typeof nextStep>[2] = null) => (['terminal', 'carrier', 'monitor'] as const).map((p) => nextStep(p, handover(over), active).turn);
  expect(turns({})).toEqual(['other', 'me', 'other']);
  expect(turns({ status: 'CARRIER_CHECKED' })).toEqual(['me', 'me', 'other']);
  expect(turns({ status: 'PARTIALLY_APPROVED', ...one })).toEqual(['other', 'me', 'other']);
  expect(turns({ status: 'HANDED_OVER' })).toEqual(['done', 'done', 'done']);
  expect(turns({ status: 'DISPUTED' })).toEqual(['talk', 'talk', 'talk']);
  expect(turns({ status: 'DISPUTED', activeCorrectionId: 'H-1:1' })).toEqual(['talk', 'talk', 'talk']); // 목록에서는 누가 제안했는지 모른다
  expect(turns({ status: 'DISPUTED', activeCorrectionId: 'H-1:1' }, correction())).toEqual(['other', 'me', 'talk']);
  expect(nextStep('terminal', handover({ status: 'PARTIALLY_APPROVED', ...one }), null).short).toBe('운송사 승인 대기');
});

test('진행 단계, 신고된 문제, 컨테이너 번호 정리', () => {
  expect([{}, { carrierCheck }, { carrierCheck, approvals: { terminal: approval('terminal'), carrier: approval('carrier') } }].map((over) => completedSteps(handover(over)))).toEqual([1, 2, 4]);
  expect(reportedProblems(handover())).toEqual([]);
  expect(reportedProblems(handover({ terminalCheck: { exteriorDamage: true, doorLockOk: false, sealIntact: false, floorClean: false, notes: '', reportedAt: null } })))
    .toEqual(['외관 파손', '봉인 훼손', '도어 잠금 이상', '바닥 오염']);
  expect(normalizeContainerNo(' csqu 305438-3 ')).toBe('CSQU3054383');
});

test('이력에 이의 제기와 정정 기록을 합친다', () => {
  const steps = [
    { status: 'REGISTERED', terminalCheck: { ...handover().terminalCheck, reportedAt: time(59) } },
    { status: 'CARRIER_CHECKED', carrierCheck },
    { status: 'CARRIER_CHECKED', carrierCheck: { ...carrierCheck, notes: '보완' } },
    { status: 'PARTIALLY_APPROVED', approvals: { terminal: approval('terminal', 't3'), carrier: null } },
    { status: 'HANDED_OVER', approvals: { terminal: approval('terminal', 't3'), carrier: approval('carrier', 't4') } },
    { status: 'DISPUTED' }, { status: 'DISPUTED' }, { status: 'CANCELLED', cancelReason: 'x' }, { status: 'CANCELLED', supersededByHandoverId: 'H-2' },
  ];
  let value = handover();
  const history = steps.map((step, i) => {
    value = { ...value, ...step } as never;
    return { txId: `t${i}`, txProposalTime: time(i), value };
  }).reverse();
  const events = buildTimeline(history,
    [dispute({ raisedBy: { ...actor('carrier', 't5'), role: 'r' }, observedCheck: { ...carrierCheck, sealMatched: false, reportedAt: time(58) } })],
    [correction({ proposedBy: actor('terminal', 't6'), counterPartyDecision: { ...actor('carrier', 't7'), decision: 'APPROVED', reason: null } })]);
  expect(events.map((e) => [e.title, e.enrollmentId]).reverse()).toEqual([
    ['반출 등록', null], ['현장 확인', 'carrier_drv_01'], ['현장 확인 다시 기록', 'carrier_drv_01'], ['업무 승인', 'term_op_01'],
    ['업무 승인', 'carrier_drv_01'], ['이의 제기 1차', 'carrier_drv_01'], ['정정 제안 1차 (완료 유지)', 'term_op_01'],
    ['정정 1차 합의', 'carrier_drv_01'], ['재등록으로 대체됨', null],
  ]);
  expect(events.map((e) => e.reportedAt).reverse()).toEqual([time(59), null, null, undefined, undefined, time(58), undefined, undefined, undefined]);
  expect(events[3].details[1]).toContain('봉인번호 일치 불일치');
});
