import { Contract, type Context } from 'fabric-contract-api';
import {
  CARRIER_MSP, findAbnormalities, HANDOVER_STATUSES, isValidContainerNo, isValidSealNo, normalizeSealNo, payloadHash, TERMINAL_MSP,
  type CorrectionRecord, type HandoverAsset, type HandoverStatus, type ObservedCheck, type ResolutionType,
} from '../../shared/src';
import { evaluateCheck } from './checks';
import { reject } from './errors';
import { actorOf, requireAssignedDriver, requireWriter, type Caller } from './identity';
import {
  asObject, checkInput, correctionIdentifier, evidencesInput, identifier, parseJson, sha256Hex, terminalCheckInput, text,
} from './input';
import {
  acquireContainer, collect, getCorrection, getHandover, handoverKey, parseValue, putCorrection, putDispute, putHandover,
  read, releaseContainer,
} from './ledger';

const invalidState = (action: string, status: string): never =>
  reject('INVALID_STATE_TRANSITION', `${status} 상태에서는 ${action}할 수 없습니다.`);

async function approve(ctx: Context, side: 'terminal' | 'carrier', id: string, expected: string): Promise<string> {
  const caller = requireWriter(ctx, side === 'terminal' ? TERMINAL_MSP : CARRIER_MSP);
  const handoverId = identifier(id, 'handoverId');
  const expectedHash = sha256Hex(expected, 'expectedPayloadHash');
  const handover = await getHandover(ctx, handoverId);
  requireAssignedDriver(caller, handover);

  if (handover.status === 'REGISTERED') reject('CARRIER_CHECK_REQUIRED', '운송사 현장 확인이 먼저 필요합니다.');
  if (handover.status !== 'CARRIER_CHECKED' && handover.status !== 'PARTIALLY_APPROVED') {
    invalidState('승인', handover.status);
  }
  if (handover.approvals[side]) reject('ALREADY_APPROVED_BY_ORG', '이미 승인한 기관입니다.');
  const current = handover.frozenPayloadHash ?? payloadHash(handover);
  if (expectedHash !== current) reject('PAYLOAD_HASH_MISMATCH', '검토한 내용이 현재 원장과 다릅니다.');

  handover.approvals[side] = { ...caller, approvedPayloadHash: current };
  handover.payloadFrozen = true;
  handover.frozenPayloadHash = current;
  if (handover.approvals.terminal && handover.approvals.carrier) {
    handover.status = 'HANDED_OVER';
    await releaseContainer(ctx, handover);
  } else {
    handover.status = 'PARTIALLY_APPROVED';
  }
  await putHandover(ctx, handover);
  return JSON.stringify(handover);
}

/** 정정 결정(승인·반려·철회)의 공통 검사. 검사 순서 ①~⑤를 지킨다. */
async function openCorrection(
  ctx: Context, id: string, by: 'counterparty' | 'proposer', readReason: () => string | null,
): Promise<{ caller: Caller; reason: string | null; correction: CorrectionRecord; handover: HandoverAsset }> {
  const caller = requireWriter(ctx, TERMINAL_MSP, CARRIER_MSP);
  const correctionId = correctionIdentifier(id);
  const reason = readReason();
  const correction = await getCorrection(ctx, correctionId);
  const handover = await getHandover(ctx, correction.refHandoverId);
  requireAssignedDriver(caller, handover);
  const isProposer = caller.orgMsp === correction.proposedBy.orgMsp;
  if (by === 'counterparty' && isProposer) reject('SELF_APPROVAL_FORBIDDEN', '제안한 기관은 결정할 수 없습니다.');
  if (by === 'proposer' && !isProposer) reject('WRONG_MSP', '제안한 기관만 철회할 수 있습니다.');
  if (correction.status !== 'CORRECTION_PROPOSED' || handover.activeCorrectionId !== correctionId) {
    invalidState('정정을 결정', correction.status);
  }
  handover.activeCorrectionId = null;
  return { caller, reason, correction, handover };
}

async function findByHandover(ctx: Context, docType: 'dispute' | 'correction', index: string, id: string): Promise<string> {
  const { handoverId } = await getHandover(ctx, identifier(id, 'handoverId'));
  const iterator = await ctx.stub.getQueryResult(JSON.stringify({
    selector: { docType, refHandoverId: handoverId },
    sort: [{ docType: 'asc' }, { refHandoverId: 'asc' }, { seq: 'asc' }],
    use_index: [`_design/${index}Doc`, index],
  }));
  return JSON.stringify(await collect(iterator, parseValue));
}

/**
 * 화물 인수·인계 계약. 이 클래스의 메서드는 모두 거래로 호출할 수 있으므로 보조 함수는 클래스 밖에 둔다.
 * Fabric 런타임이 인자 개수를 정확히 검사하므로 선택 인자도 생략할 수 없고, 빈 문자열이 '없음'을 뜻한다.
 *
 * 쓰기 함수의 검사 순서(기획서 3.6): ① 기관·역할 403 → ② 입력 형식 400 → ③ 대상 존재 404
 * → ④ 배정 기사·자기 승인 403 → ⑤ 상태·업무 규칙 400/409
 */
export class HandoverContract extends Contract {
  constructor() {
    super('HandoverContract');
  }

  async RegisterHandover(ctx: Context, id: string, inputJson: string): Promise<string> {
    const caller = requireWriter(ctx, TERMINAL_MSP);
    const handoverId = identifier(id, 'handoverId');
    const input = parseJson(inputJson, 'input', ['containerNo', 'sealNo', 'assignedCarrierMsp', 'assignedDriverId',
      'terminalCheck', 'evidences', 'supersedesHandoverId']);
    const containerNo = input.containerNo;
    if (typeof containerNo !== 'string' || !isValidContainerNo(containerNo)) {
      reject('INVALID_INPUT', 'containerNo: ISO 6346 형식 또는 체크디지트가 맞지 않습니다.');
    }
    const sealNo = normalizeSealNo(text(input.sealNo, 'sealNo', 1, 64));
    if (!isValidSealNo(sealNo)) reject('INVALID_INPUT', 'sealNo: 영숫자 6~20자여야 합니다.');
    if (input.assignedCarrierMsp !== CARRIER_MSP) reject('INVALID_INPUT', `assignedCarrierMsp: ${CARRIER_MSP}만 배정할 수 있습니다.`);
    const assignedDriverId = identifier(input.assignedDriverId, 'assignedDriverId');
    const terminalCheck = terminalCheckInput(input.terminalCheck);
    const evidences = evidencesInput(input.evidences, 'TERMINAL', caller, 1);
    const supersedesHandoverId = input.supersedesHandoverId == null
      ? null : identifier(input.supersedesHandoverId, 'supersedesHandoverId');

    const original = supersedesHandoverId === null ? null : await getHandover(ctx, supersedesHandoverId);
    if (await read(ctx, handoverKey(handoverId))) reject('HANDOVER_ALREADY_EXISTS', `이미 등록된 인계입니다: ${handoverId}`);
    if (original) {
      if (original.status !== 'CANCELLED') reject('SUPERSEDE_NOT_ALLOWED', '취소된 인계만 대체할 수 있습니다.');
      if (original.containerNo !== containerNo) reject('SUPERSEDE_NOT_ALLOWED', '같은 컨테이너의 인계만 대체할 수 있습니다.');
      if (original.supersededByHandoverId) reject('SUPERSEDE_NOT_ALLOWED', `이미 ${original.supersededByHandoverId}로 대체되었습니다.`);
    }
    await acquireContainer(ctx, containerNo, handoverId);

    const handover: HandoverAsset = {
      docType: 'handover',
      handoverId,
      supersedesHandoverId,
      supersededByHandoverId: null,
      containerNo,
      sealNo,
      assignedCarrierMsp: CARRIER_MSP,
      assignedDriverId,
      status: 'REGISTERED',
      disputedFromStatus: null,
      activeCorrectionId: null,
      resolvedCorrectionId: null,
      disputeSeq: 0,
      correctionSeq: 0,
      payloadFrozen: false,
      frozenPayloadHash: null,
      cancelReason: null,
      terminalCheck,
      carrierCheck: null,
      evidences,
      approvals: { terminal: null, carrier: null },
      txProposalTime: caller.txProposalTime,
      updatedTxProposalTime: caller.txProposalTime,
    };
    await putHandover(ctx, handover);
    if (original) {
      original.supersededByHandoverId = handoverId;
      await putHandover(ctx, original);
    }
    return JSON.stringify(handover);
  }

  async RecordCarrierCheck(ctx: Context, id: string, inputJson: string): Promise<string> {
    const caller = requireWriter(ctx, CARRIER_MSP);
    const handoverId = identifier(id, 'handoverId');
    const input = parseJson(inputJson, 'input', ['carrierCheck', 'evidences']);
    const { check, raw } = checkInput(input.carrierCheck, 'carrierCheck', ['notes']);
    const notes = text(raw.notes ?? '', 'notes', 0, 1000);
    const evidences = evidencesInput(input.evidences, 'CARRIER', caller, 0);
    const handover = await getHandover(ctx, handoverId);
    requireAssignedDriver(caller, handover);

    if (handover.status === 'PARTIALLY_APPROVED') reject('PAYLOAD_FROZEN', '승인이 시작되어 수정할 수 없습니다.');
    if (handover.status !== 'REGISTERED' && handover.status !== 'CARRIER_CHECKED') invalidState('현장 확인을 기록', handover.status);
    const observed = evaluateCheck(handover, check);
    const abnormalities = findAbnormalities(handover, observed);
    if (abnormalities.length) {
      reject('CHECK_ABNORMAL_USE_DISPUTE', `이의 제기로 처리해야 합니다: ${abnormalities.join(', ')}`);
    }
    const existing = new Set(handover.evidences.map((e) => e.evidenceId));
    const duplicate = evidences.find((e) => existing.has(e.evidenceId));
    if (duplicate) reject('EVIDENCE_ID_CONFLICT', `이미 등록된 증빙입니다: ${duplicate.evidenceId}`);

    handover.carrierCheck = { ...observed, notes, checkedByDriverId: caller.enrollmentId };
    handover.evidences.push(...evidences);
    handover.status = 'CARRIER_CHECKED';
    await putHandover(ctx, handover);
    return JSON.stringify(handover);
  }

  async ApproveByTerminal(ctx: Context, handoverId: string, expectedPayloadHash: string): Promise<string> {
    return approve(ctx, 'terminal', handoverId, expectedPayloadHash);
  }

  async ApproveByCarrier(ctx: Context, handoverId: string, expectedPayloadHash: string): Promise<string> {
    return approve(ctx, 'carrier', handoverId, expectedPayloadHash);
  }

  async CancelHandover(ctx: Context, id: string, reasonText: string): Promise<string> {
    requireWriter(ctx, TERMINAL_MSP);
    const handoverId = identifier(id, 'handoverId');
    const reason = text(reasonText, 'reason', 1, 500);
    const handover = await getHandover(ctx, handoverId);
    if (handover.status === 'CARRIER_CHECKED' || handover.status === 'PARTIALLY_APPROVED') {
      reject('CANCEL_NOT_ALLOWED_AFTER_CHECK', '운송사 확인 후에는 이의 제기와 합의로만 취소할 수 있습니다.');
    }
    if (handover.status !== 'REGISTERED') invalidState('취소', handover.status);

    handover.status = 'CANCELLED';
    handover.cancelReason = reason;
    await releaseContainer(ctx, handover);
    await putHandover(ctx, handover);
    return JSON.stringify(handover);
  }

  async RaiseDispute(ctx: Context, id: string, inputJson: string): Promise<string> {
    const caller = requireWriter(ctx, TERMINAL_MSP, CARRIER_MSP);
    const handoverId = identifier(id, 'handoverId');
    const input = parseJson(inputJson, 'input', ['reason', 'evidences', 'observedCheck']);
    const reason = text(input.reason, 'reason', 1, 500);
    const evidences = evidencesInput(input.evidences, 'DISPUTE', caller, 1);
    const check = input.observedCheck == null ? null : checkInput(input.observedCheck, 'observedCheck').check;
    const handover = await getHandover(ctx, handoverId);
    requireAssignedDriver(caller, handover);

    const from = handover.status;
    if (from === 'DISPUTED') reject('ALREADY_DISPUTED', '이미 이의 제기된 인계입니다.');
    // 현장 확인 전에는 운송사가 발견한 이상만 이의 제기할 수 있다.
    if (from === 'CANCELLED' || (from === 'REGISTERED' && caller.orgMsp !== CARRIER_MSP)) invalidState('이의 제기', from);
    const observedCheck: ObservedCheck | null = check && evaluateCheck(handover, check);
    if (from === 'REGISTERED') {
      if (!observedCheck) reject('INVALID_CHECK_INPUT', '현장 확인 전 이의 제기에는 observedCheck가 필요합니다.');
      if (!findAbnormalities(handover, observedCheck).length) {
        reject('NO_ABNORMALITY_FOR_DIRECT_DISPUTE', '이상 항목이 없습니다. 현장 확인으로 기록하세요.');
      }
    }

    handover.disputeSeq += 1;
    handover.disputedFromStatus = from;
    handover.status = 'DISPUTED';
    const dispute = {
      docType: 'dispute' as const,
      disputeId: `${handoverId}:${handover.disputeSeq}`,
      refHandoverId: handoverId,
      seq: handover.disputeSeq,
      raisedFromStatus: from,
      reason,
      observedCheck,
      evidences,
      raisedBy: caller,
    };
    await putDispute(ctx, dispute);
    await putHandover(ctx, handover);
    return JSON.stringify(dispute);
  }

  async ProposeCorrection(ctx: Context, id: string, inputJson: string): Promise<string> {
    const caller = requireWriter(ctx, TERMINAL_MSP, CARRIER_MSP);
    const handoverId = identifier(id, 'handoverId');
    const input = parseJson(inputJson, 'input', ['resolutionType', 'reason', 'proposedChanges', 'evidenceHash']);
    const resolutionType = input.resolutionType as ResolutionType;
    if (resolutionType !== 'CONFIRM_HANDOVER' && resolutionType !== 'CANCEL_BY_AGREEMENT') {
      reject('INVALID_INPUT', 'resolutionType: CONFIRM_HANDOVER 또는 CANCEL_BY_AGREEMENT여야 합니다.');
    }
    const reason = text(input.reason, 'reason', 1, 500);
    const changes = asObject(input.proposedChanges, 'proposedChanges', ['summary', 'adjustedFields']);
    const summary = text(changes.summary, 'summary', 1, 1000);
    if (typeof changes.adjustedFields !== 'object' || changes.adjustedFields === null || Array.isArray(changes.adjustedFields)
      || JSON.stringify(changes.adjustedFields).length > 10_000) {
      reject('INVALID_INPUT', 'adjustedFields: 10,000자 이하의 객체여야 합니다.');
    }
    const evidenceHash = input.evidenceHash == null ? null : sha256Hex(input.evidenceHash, 'evidenceHash');
    const handover = await getHandover(ctx, handoverId);
    requireAssignedDriver(caller, handover);

    if (handover.status !== 'DISPUTED') invalidState('정정을 제안', handover.status);
    if (handover.activeCorrectionId) reject('ACTIVE_CORRECTION_EXISTS', `진행 중인 정정이 있습니다: ${handover.activeCorrectionId}`);
    if (resolutionType === 'CONFIRM_HANDOVER' && handover.disputedFromStatus !== 'HANDED_OVER') {
      reject('INVALID_STATE_TRANSITION', '완료된 인계의 이의 제기만 완료 유지로 해소할 수 있습니다.');
    }

    handover.correctionSeq += 1;
    const correctionId = `${handoverId}:${handover.correctionSeq}`;
    handover.activeCorrectionId = correctionId;
    const correction: CorrectionRecord = {
      docType: 'correction',
      correctionId,
      refHandoverId: handoverId,
      seq: handover.correctionSeq,
      resolutionType,
      status: 'CORRECTION_PROPOSED',
      reason,
      proposedChanges: { summary, adjustedFields: changes.adjustedFields as Record<string, unknown> },
      evidenceHash,
      proposedBy: actorOf(caller),
      counterPartyDecision: null,
      withdrawnBy: null,
    };
    await putCorrection(ctx, correction);
    await putHandover(ctx, handover);
    return JSON.stringify(correction);
  }

  /** 승인 의견은 선택이다. */
  async ApproveCorrection(ctx: Context, correctionId: string, reasonText: string): Promise<string> {
    const { caller, reason, correction, handover } = await openCorrection(ctx, correctionId, 'counterparty',
      () => text(reasonText, 'reason', 0, 500) || null);
    if (correction.resolutionType === 'CONFIRM_HANDOVER') {
      handover.status = 'HANDED_OVER';
      handover.disputedFromStatus = null;
    } else {
      handover.status = 'CANCELLED';
      handover.cancelReason = `CANCEL_BY_AGREEMENT: ${correction.reason}`;
      await releaseContainer(ctx, handover);
    }
    handover.resolvedCorrectionId = correction.correctionId;
    correction.status = 'CORRECTION_ACCEPTED';
    correction.counterPartyDecision = { ...actorOf(caller), decision: 'APPROVED', reason };
    await putCorrection(ctx, correction);
    await putHandover(ctx, handover);
    return JSON.stringify(correction);
  }

  async RejectCorrection(ctx: Context, correctionId: string, reasonText: string): Promise<string> {
    const { caller, reason, correction, handover } = await openCorrection(ctx, correctionId, 'counterparty',
      () => text(reasonText, 'reason', 1, 500));
    correction.status = 'CORRECTION_REJECTED';
    correction.counterPartyDecision = { ...actorOf(caller), decision: 'REJECTED', reason };
    await putCorrection(ctx, correction);
    await putHandover(ctx, handover);
    return JSON.stringify(correction);
  }

  async WithdrawCorrection(ctx: Context, correctionId: string, reasonText: string): Promise<string> {
    const { caller, reason, correction, handover } = await openCorrection(ctx, correctionId, 'proposer',
      () => text(reasonText, 'reason', 1, 500));
    correction.status = 'CORRECTION_WITHDRAWN';
    correction.withdrawnBy = { ...actorOf(caller), reason: reason as string };
    await putCorrection(ctx, correction);
    await putHandover(ctx, handover);
    return JSON.stringify(correction);
  }

  // 아래는 읽기 전용이다.

  async GetHandover(ctx: Context, handoverId: string): Promise<string> {
    const handover = await getHandover(ctx, identifier(handoverId, 'handoverId'));
    return JSON.stringify({ ...handover, currentPayloadHash: payloadHash(handover) });
  }

  /** 인계의 상태 변경 이력. 최신 거래가 먼저 온다. */
  async GetHistory(ctx: Context, id: string): Promise<string> {
    const { handoverId } = await getHandover(ctx, identifier(id, 'handoverId'));
    const iterator = await ctx.stub.getHistoryForKey(handoverKey(handoverId));
    return JSON.stringify(await collect(iterator, (item) => {
      const value = parseValue(item) as HandoverAsset;
      return { txId: item.txId, txProposalTime: value.updatedTxProposalTime, value };
    }));
  }

  async GetDisputesByHandover(ctx: Context, handoverId: string): Promise<string> {
    return findByHandover(ctx, 'dispute', 'indexDisputeRef', handoverId);
  }

  async GetCorrectionsByHandover(ctx: Context, handoverId: string): Promise<string> {
    return findByHandover(ctx, 'correction', 'indexCorrectionRef', handoverId);
  }

  /** 최신순 목록. status가 비면 전체, pageSize가 비면 50건을 조회하고 bookmark로 다음 쪽을 이어 받는다. */
  async ListHandovers(ctx: Context, status: string, pageSizeText: string, bookmark: string): Promise<string> {
    if (status && !HANDOVER_STATUSES.includes(status as HandoverStatus)) reject('INVALID_INPUT', 'status: 알 수 없는 상태입니다.');
    const pageSize = Number(pageSizeText || '50');
    if (!Number.isInteger(pageSize) || pageSize < 1 || pageSize > 100) reject('INVALID_INPUT', 'pageSize: 1~100이어야 합니다.');
    const index = status ? 'indexHandoverStatusUpdated' : 'indexHandoverUpdated';
    const { iterator, metadata } = await ctx.stub.getQueryResultWithPagination(JSON.stringify({
      selector: { docType: 'handover', ...(status ? { status } : {}), updatedTxProposalTime: { $gt: null } },
      sort: [{ docType: 'desc' }, ...(status ? [{ status: 'desc' }] : []), { updatedTxProposalTime: 'desc' }],
      use_index: [`_design/${index}Doc`, index],
    }), pageSize, bookmark);
    return JSON.stringify({ items: await collect(iterator, parseValue), bookmark: metadata.bookmark });
  }

  async FindByContainer(ctx: Context, containerNo: string): Promise<string> {
    if (typeof containerNo !== 'string' || !isValidContainerNo(containerNo)) {
      reject('INVALID_INPUT', 'containerNo: ISO 6346 형식 또는 체크디지트가 맞지 않습니다.');
    }
    const iterator = await ctx.stub.getQueryResult(JSON.stringify({
      selector: { docType: 'handover', containerNo },
      sort: [{ docType: 'asc' }, { containerNo: 'asc' }],
      use_index: ['_design/indexHandoverContainerDoc', 'indexHandoverContainer'],
    }));
    return JSON.stringify(await collect(iterator, parseValue));
  }
}
