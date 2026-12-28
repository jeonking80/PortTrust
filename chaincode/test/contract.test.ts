import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { contentAddressedKey } from '../../shared/src';
import { HandoverContract } from '../src/contract';
import { carrierAuditor, driver, FakeLedger, otherDriver, terminal, terminalAuditor, type User } from './fake-ledger';

const ID = 'HDV-20261228-0001';
const CONTAINER = 'CSQU3054383';
const LOCK = `activeHandover:${CONTAINER}`;

const evidence = (evidenceId: string, msp: string, over = {}) => {
  const sha256Hash = 'ab'.repeat(32);
  return { evidenceId, fileName: '사진.jpg', mimeType: 'image/jpeg', sizeBytes: 1000, sha256Hash, contentAddressedKey: contentAddressedKey(msp, sha256Hash), ...over };
};
const terminalCheck = { exteriorDamage: false, doorLockOk: true, sealIntact: true, floorClean: true, notes: '', reportedAt: null };
const goodCheck = { observedSealNo: 'SL2026BUS001', sealIntact: true, exteriorDamage: false, additionalDamage: false, doorLockOk: true };
const registration = (over = {}) => JSON.stringify({
  containerNo: CONTAINER, sealNo: ' sl2026bus001 ', assignedCarrierMsp: 'CarrierOrgMSP', assignedDriverId: 'carrier_drv_01',
  terminalCheck, evidences: [evidence('EV-1', terminal.msp)], ...over,
});
const check = (over = {}, evidences: unknown[] = []) => JSON.stringify({ carrierCheck: { ...goodCheck, ...over }, evidences });
const dispute = (user: User, observedCheck?: object) => JSON.stringify({
  reason: '봉인 훼손 발견', evidences: [evidence('DV-1', user.msp)], ...(observedCheck && { observedCheck: { ...goodCheck, ...observedCheck } }),
});
const proposal = (resolutionType: string, over = {}) => JSON.stringify({
  resolutionType, reason: '오입력 확인', proposedChanges: { summary: '봉인번호 정정', adjustedFields: { sealNo: 'SL2026BUS009' } }, ...over,
});

let ledger: FakeLedger;
beforeEach(() => { ledger = new FakeLedger(); });

const fails = async (promise: Promise<unknown>, status: number, code: string) => {
  const before = new Map(ledger.state);
  await expect(promise).rejects.toThrow(new RegExp(`^PORTTRUST_ERR:${status}:${code}:.+`, 's'));
  expect(ledger.state).toEqual(before);
};
const register = (over = {}, id = ID) => ledger.invoke(terminal, 'RegisterHandover', id, registration(over));
const currentHash = async () => (await ledger.invoke(terminal, 'GetHandover', ID)).currentPayloadHash as string;
const toChecked = async (over = {}) => { await register(over); await ledger.invoke(driver, 'RecordCarrierCheck', ID, check()); };
const toPartial = async () => { await toChecked(); await ledger.invoke(terminal, 'ApproveByTerminal', ID, await currentHash()); };
const toHandedOver = async () => { await toPartial(); await ledger.invoke(driver, 'ApproveByCarrier', ID, await currentHash()); };
const toDisputedAfterHandover = async () => { await toHandedOver(); await ledger.invoke(driver, 'RaiseDispute', ID, dispute(driver)); };

describe('권한과 검사 순서', () => {
  const READS = ['GetHandover', 'GetHistory', 'GetDisputesByHandover', 'GetCorrectionsByHandover', 'ListHandovers', 'FindByContainer'];
  // 계약에 함수를 추가하면 자동으로 이 검사에 포함된다.
  const writes = Object.getOwnPropertyNames(HandoverContract.prototype).filter((n) => n !== 'constructor' && !READS.includes(n)) as never[];

  test('쓰기 함수는 명세의 10개다', () => {
    expect([...writes].sort()).toEqual(['ApproveByCarrier', 'ApproveByTerminal', 'ApproveCorrection', 'CancelHandover', 'ProposeCorrection',
      'RaiseDispute', 'RecordCarrierCheck', 'RegisterHandover', 'RejectCorrection', 'WithdrawCorrection']);
  });
  test.each(writes)('%s: auditor와 역할 없는 계정은 입력·존재 여부와 무관하게 403', async (fn) => {
    for (const user of [terminalAuditor, carrierAuditor, { ...terminal, role: null }]) {
      await fails(ledger.invoke(user, fn, '잘못된 입력', '{'), 403, 'UNAUTHORIZED_ROLE');
    }
  });
  test.each(writes.filter((n) => n !== 'RegisterHandover'))('%s: 없는 대상은 404', async (fn: string) => {
    const user = fn === 'RecordCarrierCheck' || fn === 'ApproveByCarrier' ? driver : terminal;
    const target = fn.endsWith('Correction') && fn !== 'ProposeCorrection' ? `${ID}:1` : ID;
    const input: Record<string, string> = {
      RecordCarrierCheck: check(), RaiseDispute: dispute(terminal), ProposeCorrection: proposal('CANCEL_BY_AGREEMENT'),
      ApproveByTerminal: 'a'.repeat(64), ApproveByCarrier: 'a'.repeat(64),
    };
    await fails(ledger.invoke(user, fn as never, target, input[fn] ?? '사유'), 404, 'NOT_FOUND');
  });
  test('다른 기관의 함수는 403 WRONG_MSP', async () => {
    await fails(ledger.invoke(driver, 'RegisterHandover', ID, registration()), 403, 'WRONG_MSP');
    await fails(ledger.invoke(terminal, 'RecordCarrierCheck', ID, check()), 403, 'WRONG_MSP');
    await fails(ledger.invoke(driver, 'CancelHandover', ID, '사유'), 403, 'WRONG_MSP');
  });
  test('소속과 맞지 않는 역할은 403', async () => {
    await fails(ledger.invoke({ ...terminal, role: 'carrier_driver' }, 'RegisterHandover', ID, registration()), 403, 'UNAUTHORIZED_ROLE');
  });
  test('배정되지 않은 기사는 상태보다 먼저 거부된다', async () => {
    await toDisputedAfterHandover();
    await fails(ledger.invoke(otherDriver, 'RecordCarrierCheck', ID, check()), 403, 'UNASSIGNED_DRIVER');
    await fails(ledger.invoke(otherDriver, 'ApproveByCarrier', ID, 'a'.repeat(64)), 403, 'UNASSIGNED_DRIVER');
    await fails(ledger.invoke(otherDriver, 'RaiseDispute', ID, dispute(otherDriver)), 403, 'UNASSIGNED_DRIVER');
    await fails(ledger.invoke(otherDriver, 'ProposeCorrection', ID, proposal('CANCEL_BY_AGREEMENT')), 403, 'UNASSIGNED_DRIVER');
  });
  test('입력 오류는 존재 여부보다 먼저 거부된다', async () => {
    await fails(ledger.invoke(driver, 'RecordCarrierCheck', '없는-인계', '{'), 400, 'INVALID_INPUT');
    await fails(ledger.invoke(terminal, 'ApproveByTerminal', '키:주입', 'a'.repeat(64)), 400, 'INVALID_INPUT');
  });
});

describe('반출 등록', () => {
  test('등록하면 봉인번호를 정규화하고 컨테이너를 잠근다', async () => {
    const h = await register();
    expect(h).toMatchObject({ status: 'REGISTERED', sealNo: 'SL2026BUS001', carrierCheck: null, supersedesHandoverId: null, payloadFrozen: false });
    expect(h.evidences[0]).toMatchObject({ stage: 'TERMINAL', uploadedByMsp: 'TerminalOrgMSP', txProposalTime: h.txProposalTime });
    expect(ledger.get(LOCK)).toEqual({ handoverId: ID });
  });
  test('같은 인계 번호와 진행 중인 컨테이너는 409', async () => {
    await register();
    await fails(register(), 409, 'HANDOVER_ALREADY_EXISTS');
    await fails(register({}, 'HDV-2'), 409, 'CONTAINER_ALREADY_ACTIVE');
  });
  test.each<[string, object]>([
    ['체크디지트', { containerNo: 'CSQU3054384' }],
    ['봉인번호', { sealNo: 'SL-1' }],
    ['운송사', { assignedCarrierMsp: 'TerminalOrgMSP' }],
    ['기사', { assignedDriverId: '' }],
    ['증빙 없음', { evidences: [] }],
    ['증빙 형식', { evidences: [evidence('EV-1', terminal.msp, { mimeType: 'text/html' })] }],
    ['증빙 크기', { evidences: [evidence('EV-1', terminal.msp, { sizeBytes: 10 * 1024 * 1024 + 1 })] }],
    ['증빙 파일 경로', { evidences: [evidence('EV-1', terminal.msp, { fileName: '../a.jpg' })] }],
    ['다른 기관의 증빙 키', { evidences: [evidence('EV-1', driver.msp)] }],
    ['증빙 ID 중복', { evidences: [evidence('EV-1', terminal.msp), evidence('EV-1', terminal.msp)] }],
    ['단계 위조', { evidences: [evidence('EV-1', terminal.msp, { stage: 'CARRIER' })] }],
    ['알 수 없는 필드', { status: 'HANDED_OVER' }],
  ])('잘못된 입력은 400: %s', async (_name, over) => {
    await fails(register(over), 400, 'INVALID_INPUT');
  });
  test('확인 항목이 빠지거나 시각 형식이 틀리면 400', async () => {
    await fails(register({ terminalCheck: { ...terminalCheck, sealIntact: undefined } }), 400, 'INVALID_CHECK_INPUT');
    await fails(register({ terminalCheck: { ...terminalCheck, reportedAt: '2026-12-28 10:00' } }), 400, 'INVALID_CHECK_INPUT');
  });
});

describe('운송사 현장 확인', () => {
  test('정상 확인을 기록하고 승인 전에는 다시 기록할 수 있다', async () => {
    await register();
    await ledger.invoke(driver, 'RecordCarrierCheck', ID, check({}, [evidence('CV-1', driver.msp)]));
    const h = await ledger.invoke(driver, 'RecordCarrierCheck', ID, check({ notes: '재확인' }, [evidence('CV-2', driver.msp)]));
    expect(h).toMatchObject({ status: 'CARRIER_CHECKED', carrierCheck: { sealMatched: true, notes: '재확인', checkedByDriverId: 'carrier_drv_01' } });
    expect(h.evidences.map((e: { evidenceId: string }) => e.evidenceId)).toEqual(['EV-1', 'CV-1', 'CV-2']);
    await fails(ledger.invoke(driver, 'RecordCarrierCheck', ID, check({}, [evidence('EV-1', driver.msp)])), 409, 'EVIDENCE_ID_CONFLICT');
  });
  test('터미널이 신고한 기존 파손은 정상 인계할 수 있다', async () => {
    await register({ terminalCheck: { ...terminalCheck, exteriorDamage: true, doorLockOk: false, sealIntact: false } });
    const h = await ledger.invoke(driver, 'RecordCarrierCheck', ID, check({ exteriorDamage: true, doorLockOk: false, sealIntact: false }));
    expect(h.status).toBe('CARRIER_CHECKED');
  });
  test.each<[string, object]>([
    ['추가 파손만 true', { additionalDamage: true }],
    ['미신고 파손을 추가 파손으로 표시하지 않음', { exteriorDamage: true }],
  ])('모순된 파손 입력은 400: %s', async (_name, over) => {
    await register();
    await fails(ledger.invoke(driver, 'RecordCarrierCheck', ID, check(over)), 400, 'INVALID_CHECK_INPUT');
  });
  const ABNORMAL: [string, object][] = [
    ['봉인번호 불일치(sealMatched 위조)', { observedSealNo: 'SL2026BUS999', sealMatched: true }],
    ['봉인 없음', { observedSealNo: '' }],
    ['봉인 훼손', { sealIntact: false }],
    ['추가 파손', { exteriorDamage: true, additionalDamage: true }],
    ['도어 이상', { doorLockOk: false }],
  ];
  test.each(ABNORMAL)('이상은 확인으로 기록할 수 없고 이의 제기로 처리한다: %s', async (_name, over) => {
    await register();
    await fails(ledger.invoke(driver, 'RecordCarrierCheck', ID, check(over)), 409, 'CHECK_ABNORMAL_USE_DISPUTE');
    const d = await ledger.invoke(driver, 'RaiseDispute', ID, dispute(driver, over));
    expect(d).toMatchObject({ disputeId: `${ID}:1`, raisedFromStatus: 'REGISTERED', evidences: [{ stage: 'DISPUTE' }] });
    expect(d.observedCheck.sealMatched).toBe(!('observedSealNo' in over));
    expect(ledger.get(`handover:${ID}`)).toMatchObject({ status: 'DISPUTED', disputedFromStatus: 'REGISTERED', carrierCheck: null });
    expect(ledger.get(LOCK)).toEqual({ handoverId: ID });
  });
});

describe('승인', () => {
  test('확인 전 승인은 양쪽 모두 409', async () => {
    await register();
    await fails(ledger.invoke(terminal, 'ApproveByTerminal', ID, await currentHash()), 409, 'CARRIER_CHECK_REQUIRED');
    await fails(ledger.invoke(driver, 'ApproveByCarrier', ID, await currentHash()), 409, 'CARRIER_CHECK_REQUIRED');
  });
  test('첫 승인이 내용을 동결하고 두 번째 승인이 완료하며 잠금을 푼다', async () => {
    await toChecked();
    const hash = await currentHash();
    const first = await ledger.invoke(driver, 'ApproveByCarrier', ID, hash);
    expect(first).toMatchObject({ status: 'PARTIALLY_APPROVED', payloadFrozen: true, frozenPayloadHash: hash, approvals: { terminal: null } });
    await fails(ledger.invoke(driver, 'ApproveByCarrier', ID, hash), 409, 'ALREADY_APPROVED_BY_ORG');
    await fails(ledger.invoke(driver, 'RecordCarrierCheck', ID, check()), 409, 'PAYLOAD_FROZEN');
    const done = await ledger.invoke(terminal, 'ApproveByTerminal', ID, hash);
    expect(done).toMatchObject({
      status: 'HANDED_OVER',
      approvals: {
        terminal: { orgMsp: 'TerminalOrgMSP', enrollmentId: 'term_op_01', role: 'terminal_operator', approvedPayloadHash: hash },
        carrier: { orgMsp: 'CarrierOrgMSP', enrollmentId: 'carrier_drv_01', approvedPayloadHash: hash },
      },
    });
    expect(ledger.get(LOCK)).toEqual({ handoverId: null });
    await fails(ledger.invoke(terminal, 'ApproveByTerminal', ID, hash), 409, 'INVALID_STATE_TRANSITION');
  });
  test('검토 후 내용이 바뀌면 승인할 수 없다', async () => {
    await toChecked();
    const reviewed = await currentHash();
    await ledger.invoke(driver, 'RecordCarrierCheck', ID, check({ notes: '변경' }));
    await fails(ledger.invoke(terminal, 'ApproveByTerminal', ID, reviewed), 409, 'PAYLOAD_HASH_MISMATCH');
  });
});

describe('취소와 재등록', () => {
  test('등록 상태에서만 단독 취소할 수 있고 잠금은 삭제가 아니라 null로 푼다', async () => {
    await register();
    const h = await ledger.invoke(terminal, 'CancelHandover', ID, '배차 변경');
    expect(h).toMatchObject({ status: 'CANCELLED', cancelReason: '배차 변경' });
    expect(ledger.get(LOCK)).toEqual({ handoverId: null });
    await fails(ledger.invoke(terminal, 'CancelHandover', ID, '다시'), 409, 'INVALID_STATE_TRANSITION');
    await fails(ledger.invoke(terminal, 'RaiseDispute', ID, dispute(terminal)), 409, 'INVALID_STATE_TRANSITION');
  });
  test('확인 후와 승인 후에는 단독 취소할 수 없다', async () => {
    await toChecked();
    await fails(ledger.invoke(terminal, 'CancelHandover', ID, '사유'), 409, 'CANCEL_NOT_ALLOWED_AFTER_CHECK');
    await ledger.invoke(terminal, 'ApproveByTerminal', ID, await currentHash());
    await fails(ledger.invoke(terminal, 'CancelHandover', ID, '사유'), 409, 'CANCEL_NOT_ALLOWED_AFTER_CHECK');
  });
  test('취소된 인계는 같은 컨테이너로 한 번만 대체할 수 있다', async () => {
    await register();
    await fails(register({ containerNo: 'MSKU9070323', supersedesHandoverId: ID }, 'HDV-2'), 409, 'SUPERSEDE_NOT_ALLOWED');
    await ledger.invoke(terminal, 'CancelHandover', ID, '사유');
    await fails(register({ containerNo: 'MSKU9070323', supersedesHandoverId: ID }, 'HDV-2'), 409, 'SUPERSEDE_NOT_ALLOWED');
    await fails(register({ supersedesHandoverId: '없음' }, 'HDV-2'), 400, 'INVALID_INPUT');
    await fails(register({ supersedesHandoverId: 'HDV-9' }, 'HDV-2'), 404, 'NOT_FOUND');
    expect(await register({ supersedesHandoverId: ID }, 'HDV-2')).toMatchObject({ supersedesHandoverId: ID });
    expect(ledger.get(`handover:${ID}`)).toMatchObject({ status: 'CANCELLED', supersededByHandoverId: 'HDV-2' });
    await ledger.invoke(terminal, 'CancelHandover', 'HDV-2', '사유');
    await fails(register({ supersedesHandoverId: ID }, 'HDV-3'), 409, 'SUPERSEDE_NOT_ALLOWED');
  });
});

describe('이의 제기', () => {
  test('확인 전에는 운송사가 실제 이상을 기록할 때만 가능하다', async () => {
    await register();
    await fails(ledger.invoke(terminal, 'RaiseDispute', ID, dispute(terminal)), 409, 'INVALID_STATE_TRANSITION');
    await fails(ledger.invoke(driver, 'RaiseDispute', ID, dispute(driver)), 400, 'INVALID_CHECK_INPUT');
    await fails(ledger.invoke(driver, 'RaiseDispute', ID, dispute(driver, {})), 400, 'NO_ABNORMALITY_FOR_DIRECT_DISPUTE');
    await fails(ledger.invoke(driver, 'RaiseDispute', ID, dispute(driver, { additionalDamage: true })), 400, 'INVALID_CHECK_INPUT');
  });
  test('사유와 증빙이 필요하다', async () => {
    await toChecked();
    await fails(ledger.invoke(terminal, 'RaiseDispute', ID, JSON.stringify({ reason: ' ', evidences: [evidence('D', terminal.msp)] })), 400, 'INVALID_INPUT');
    await fails(ledger.invoke(terminal, 'RaiseDispute', ID, JSON.stringify({ reason: '사유', evidences: [] })), 400, 'INVALID_INPUT');
  });
  test.each<[string, () => Promise<void>]>([['CARRIER_CHECKED', toChecked], ['PARTIALLY_APPROVED', toPartial], ['HANDED_OVER', toHandedOver]])(
    '%s에서 제기하면 핵심 내용과 승인 기록을 바꾸지 않는다', async (status, prepare) => {
      await prepare();
      const before = ledger.get(`handover:${ID}`);
      const lock = ledger.get(LOCK);
      const d = await ledger.invoke(terminal, 'RaiseDispute', ID, dispute(terminal));
      expect(d).toMatchObject({ raisedFromStatus: status, observedCheck: null, raisedBy: { role: 'terminal_operator' } });
      const { status: s, disputedFromStatus, disputeSeq, updatedTxProposalTime: _t, ...rest } = ledger.get(`handover:${ID}`);
      expect([s, disputedFromStatus, disputeSeq]).toEqual(['DISPUTED', status, 1]);
      expect(before).toMatchObject(rest);
      expect(ledger.get(LOCK)).toEqual(lock);
      await fails(ledger.invoke(driver, 'RaiseDispute', ID, dispute(driver)), 409, 'ALREADY_DISPUTED');
      await fails(ledger.invoke(driver, 'RecordCarrierCheck', ID, check()), 409, 'INVALID_STATE_TRANSITION');
      await fails(ledger.invoke(terminal, 'ApproveByTerminal', ID, 'a'.repeat(64)), 409, 'INVALID_STATE_TRANSITION');
      await fails(ledger.invoke(terminal, 'CancelHandover', ID, '사유'), 409, 'INVALID_STATE_TRANSITION');
    });
});

describe('정정 합의', () => {
  test('제안만으로는 효력이 없고 한 번에 하나만 진행한다', async () => {
    await toDisputedAfterHandover();
    const c = await ledger.invoke(driver, 'ProposeCorrection', ID, proposal('CONFIRM_HANDOVER', { evidenceHash: 'cd'.repeat(32) }));
    expect(c).toMatchObject({ correctionId: `${ID}:1`, status: 'CORRECTION_PROPOSED', counterPartyDecision: null, proposedBy: { enrollmentId: 'carrier_drv_01' } });
    expect(c.proposedBy.role).toBeUndefined();
    expect(ledger.get(`handover:${ID}`)).toMatchObject({ status: 'DISPUTED', activeCorrectionId: `${ID}:1`, resolvedCorrectionId: null });
    await fails(ledger.invoke(terminal, 'ProposeCorrection', ID, proposal('CANCEL_BY_AGREEMENT')), 409, 'ACTIVE_CORRECTION_EXISTS');
  });
  test('제안 기관은 스스로 승인·반려할 수 없고 상대 기관은 철회할 수 없다', async () => {
    await toDisputedAfterHandover();
    await ledger.invoke(terminal, 'ProposeCorrection', ID, proposal('CONFIRM_HANDOVER'));
    await fails(ledger.invoke(terminal, 'ApproveCorrection', `${ID}:1`, ''), 403, 'SELF_APPROVAL_FORBIDDEN');
    await fails(ledger.invoke(terminal, 'RejectCorrection', `${ID}:1`, '사유'), 403, 'SELF_APPROVAL_FORBIDDEN');
    await fails(ledger.invoke(driver, 'WithdrawCorrection', `${ID}:1`, '사유'), 403, 'WRONG_MSP');
    await fails(ledger.invoke(otherDriver, 'ApproveCorrection', `${ID}:1`, ''), 403, 'UNASSIGNED_DRIVER');
  });
  test('완료 유지에 합의하면 완료 상태로 돌아가고 원본은 그대로다', async () => {
    await toDisputedAfterHandover();
    const before = ledger.get(`handover:${ID}`);
    await ledger.invoke(terminal, 'ProposeCorrection', ID, proposal('CONFIRM_HANDOVER'));
    const c = await ledger.invoke(driver, 'ApproveCorrection', `${ID}:1`, '');
    expect(c).toMatchObject({ status: 'CORRECTION_ACCEPTED', counterPartyDecision: { decision: 'APPROVED', orgMsp: 'CarrierOrgMSP', reason: null } });
    const h = ledger.get(`handover:${ID}`);
    expect(h).toMatchObject({ status: 'HANDED_OVER', disputedFromStatus: null, activeCorrectionId: null, resolvedCorrectionId: `${ID}:1` });
    for (const k of ['sealNo', 'containerNo', 'terminalCheck', 'carrierCheck', 'evidences', 'approvals', 'frozenPayloadHash']) expect(h[k]).toEqual(before[k]);
    await fails(ledger.invoke(driver, 'ApproveCorrection', `${ID}:1`, ''), 409, 'INVALID_STATE_TRANSITION');
    expect((await ledger.invoke(terminal, 'RaiseDispute', ID, dispute(terminal))).disputeId).toBe(`${ID}:2`);
  });
  test('완료 전 이의 제기는 완료 유지로 해소할 수 없고 합의 취소하면 잠금이 풀린다', async () => {
    await register();
    await ledger.invoke(driver, 'RaiseDispute', ID, dispute(driver, { sealIntact: false }));
    await fails(ledger.invoke(driver, 'ProposeCorrection', ID, proposal('CONFIRM_HANDOVER')), 409, 'INVALID_STATE_TRANSITION');
    await ledger.invoke(driver, 'ProposeCorrection', ID, proposal('CANCEL_BY_AGREEMENT'));
    await ledger.invoke(terminal, 'ApproveCorrection', `${ID}:1`, '동의');
    expect(ledger.get(`handover:${ID}`)).toMatchObject({ status: 'CANCELLED', cancelReason: 'CANCEL_BY_AGREEMENT: 오입력 확인', disputedFromStatus: 'REGISTERED' });
    expect(ledger.get(LOCK)).toEqual({ handoverId: null });
    expect(await register({ supersedesHandoverId: ID }, 'HDV-2')).toMatchObject({ status: 'REGISTERED' });
  });
  test('완료 후 합의 취소는 그 사이 등록된 새 인계의 잠금을 풀지 않는다', async () => {
    await toDisputedAfterHandover();
    await register({}, 'HDV-2');
    await ledger.invoke(terminal, 'ProposeCorrection', ID, proposal('CANCEL_BY_AGREEMENT'));
    await ledger.invoke(driver, 'ApproveCorrection', `${ID}:1`, '');
    expect(ledger.get(`handover:${ID}`).status).toBe('CANCELLED');
    expect(ledger.get(LOCK)).toEqual({ handoverId: 'HDV-2' });
  });
  test('반려·철회 기록을 남기고 새 순번으로 다시 제안할 수 있다', async () => {
    await toDisputedAfterHandover();
    await ledger.invoke(terminal, 'ProposeCorrection', ID, proposal('CONFIRM_HANDOVER'));
    await fails(ledger.invoke(driver, 'RejectCorrection', `${ID}:1`, ''), 400, 'INVALID_INPUT');
    await ledger.invoke(driver, 'RejectCorrection', `${ID}:1`, '내용 상이');
    await ledger.invoke(terminal, 'ProposeCorrection', ID, proposal('CONFIRM_HANDOVER'));
    await ledger.invoke(terminal, 'WithdrawCorrection', `${ID}:2`, '오기재');
    const h = ledger.get(`handover:${ID}`);
    expect(h).toMatchObject({ status: 'DISPUTED', activeCorrectionId: null, correctionSeq: 2, disputedFromStatus: 'HANDED_OVER' });
    const list = await ledger.invoke(terminalAuditor, 'GetCorrectionsByHandover', ID);
    expect(list).toMatchObject([
      { seq: 1, status: 'CORRECTION_REJECTED', counterPartyDecision: { decision: 'REJECTED', reason: '내용 상이' } },
      { seq: 2, status: 'CORRECTION_WITHDRAWN', withdrawnBy: { reason: '오기재' } },
    ]);
  });
  test.each<[string, object]>([
    ['해소 방식', { resolutionType: 'DELETE' }],
    ['변경 요약 없음', { proposedChanges: { adjustedFields: {} } }],
    ['변경 필드가 배열', { proposedChanges: { summary: 'x', adjustedFields: [] } }],
    ['증빙 해시', { evidenceHash: 'ABC' }],
  ])('잘못된 제안은 400: %s', async (_name, over) => {
    await toDisputedAfterHandover();
    await fails(ledger.invoke(terminal, 'ProposeCorrection', ID, proposal('CONFIRM_HANDOVER', over)), 400, 'INVALID_INPUT');
  });
});

describe('조회', () => {
  test.each(['GetHandover', 'GetHistory', 'GetDisputesByHandover', 'GetCorrectionsByHandover'] as const)('%s: 없는 인계는 404', async (fn) => {
    await fails(ledger.invoke(terminalAuditor, fn, ID), 404, 'NOT_FOUND');
  });
  test('인계는 있고 분쟁·정정이 없으면 빈 배열이다', async () => {
    await register();
    expect(await ledger.invoke(carrierAuditor, 'GetDisputesByHandover', ID)).toEqual([]);
    expect(await ledger.invoke(carrierAuditor, 'GetCorrectionsByHandover', ID)).toEqual([]);
  });
  test('이력은 거래마다 하나씩 최신순으로 남는다', async () => {
    await toHandedOver();
    const history = await ledger.invoke(terminalAuditor, 'GetHistory', ID);
    expect(history.map((h: { value: { status: string } }) => h.value.status)).toEqual(['HANDED_OVER', 'PARTIALLY_APPROVED', 'CARRIER_CHECKED', 'REGISTERED']);
  });
  test('목록은 최신순이고 상태와 쪽수로 나눌 수 있다', async () => {
    await register();
    await register({ containerNo: 'MSKU9070323' }, 'HDV-2');
    await ledger.invoke(terminal, 'CancelHandover', ID, '사유');
    const ids = (r: { items: { handoverId: string }[] }) => r.items.map((h) => h.handoverId);
    expect(ids(await ledger.invoke(terminalAuditor, 'ListHandovers', '', '', ''))).toEqual([ID, 'HDV-2']);
    expect(ids(await ledger.invoke(terminalAuditor, 'ListHandovers', 'REGISTERED', '', ''))).toEqual(['HDV-2']);
    const page = await ledger.invoke(terminalAuditor, 'ListHandovers', '', '1', '');
    expect(ids(await ledger.invoke(terminalAuditor, 'ListHandovers', '', '1', page.bookmark))).toEqual(['HDV-2']);
    expect((await ledger.invoke(terminalAuditor, 'FindByContainer', CONTAINER)).length).toBe(1);
    expect(await ledger.invoke(terminalAuditor, 'FindByContainer', 'TGHU7599330')).toEqual([]);
    await fails(ledger.invoke(terminalAuditor, 'ListHandovers', 'UNKNOWN', '', ''), 400, 'INVALID_INPUT');
    await fails(ledger.invoke(terminalAuditor, 'ListHandovers', '', '1000', ''), 400, 'INVALID_INPUT');
  });
  test('모든 리치 쿼리는 실제로 있는 인덱스의 필드 순서로 정렬한다', async () => {
    await register();
    for (const fn of ['GetDisputesByHandover', 'GetCorrectionsByHandover'] as const) await ledger.invoke(terminal, fn, ID);
    await ledger.invoke(terminal, 'ListHandovers', '', '', '');
    await ledger.invoke(terminal, 'ListHandovers', 'REGISTERED', '', '');
    await ledger.invoke(terminal, 'FindByContainer', CONTAINER);
    const dir = path.join(__dirname, '../META-INF/statedb/couchdb/indexes');
    const indexes = readdirSync(dir).map((f) => JSON.parse(readFileSync(path.join(dir, f), 'utf8')));
    expect(indexes).toHaveLength(5);
    const used = ledger.queries.map((q) => {
      const index = indexes.find((i) => `_design/${i.ddoc}` === q.use_index[0] && i.name === q.use_index[1]);
      expect(q.sort.flatMap(Object.keys)).toEqual(index.index.fields);
      return index.name;
    });
    expect(new Set(used).size).toBe(5);
  });
});

test('비결정적 코드와 deleteState를 쓰지 않는다', () => {
  const dir = path.join(__dirname, '../src');
  const source = readdirSync(dir).map((f) => readFileSync(path.join(dir, f), 'utf8').replace(/\/\*[\s\S]*?\*\/|\/\/.*/g, '')).join('\n');
  expect(source).not.toMatch(/new Date\(|Date\.now|Math\.random|\bfetch\(|https?:|deleteState|setTimeout/);
});
