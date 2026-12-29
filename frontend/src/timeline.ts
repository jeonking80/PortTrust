// 원장 이력(GetHistory)에 이의 제기와 정정 기록을 합친다. 두 기록 모두 인계 상태와 같은 거래에서 저장되므로 txId로 잇는다.
import { CARRIER_MSP, TERMINAL_MSP, type Actor, type CorrectionRecord, type DisputeRecord, type HandoverAsset, type HandoverStatus } from '../../shared/src';
import type { HistoryEntry } from './api';
import { FIELDS, displayValue } from './rules';
import { RESOLUTION } from './labels';

export interface TimelineEvent {
  txId: string;
  txProposalTime: string;
  title: string;
  orgMsp: string;
  enrollmentId: string | null;
  status: HandoverStatus;
  details: string[];
  /** 이 거래가 현장 확인을 담고 있을 때만 있다. 신고하지 않았으면 null이다. */
  reportedAt?: string | null;
}

type Description = Pick<TimelineEvent, 'title' | 'orgMsp' | 'enrollmentId' | 'details' | 'reportedAt'>;

/** history는 최신순이며 결과도 최신순이다. */
export function buildTimeline(history: HistoryEntry[], disputes: DisputeRecord[], corrections: CorrectionRecord[]): TimelineEvent[] {
  return history.map(({ txId, txProposalTime, value }, i) => ({
    txId, txProposalTime, status: value.status,
    ...(fromDispute(txId, disputes) ?? fromCorrection(txId, corrections) ?? fromHandover(txId, value, history[i + 1]?.value)),
  }));
}

const by = ({ orgMsp, enrollmentId }: Actor) => ({ orgMsp, enrollmentId });

function fromDispute(txId: string, disputes: DisputeRecord[]): Description | null {
  const d = disputes.find((x) => x.raisedBy.txId === txId);
  if (!d) return null;
  const c = d.observedCheck;
  return {
    title: `이의 제기 ${d.seq}차`, ...by(d.raisedBy),
    details: [`사유: ${d.reason}`, ...(c ? [`관찰: ${(['observedSealNo', 'sealMatched', 'sealIntact', 'exteriorDamage', 'additionalDamage', 'doorLockOk'] as const)
      .map((key) => {
        const field = FIELDS.find((f) => f.key === `carrierCheck.${key}`)!;
        return `${field.label.split(' · ')[1]} ${displayValue(field, c[key])}`;
      }).join(', ')}`] : [])],
    ...(c && { reportedAt: c.reportedAt }),
  };
}

function fromCorrection(txId: string, corrections: CorrectionRecord[]): Description | null {
  for (const c of corrections) {
    const { proposedBy, counterPartyDecision: decision, withdrawnBy } = c;
    if (proposedBy.txId === txId) {
      return { title: `정정 제안 ${c.seq}차 (${RESOLUTION[c.resolutionType]})`, ...by(proposedBy), details: [`사유: ${c.reason}`, `내용: ${c.proposedChanges.summary}`] };
    }
    if (decision?.txId === txId) {
      return { title: `정정 ${c.seq}차 ${decision.decision === 'APPROVED' ? '합의' : '반려'}`, ...by(decision), details: decision.reason ? [`의견: ${decision.reason}`] : [] };
    }
    if (withdrawnBy?.txId === txId) return { title: `정정 ${c.seq}차 철회`, ...by(withdrawnBy), details: [`사유: ${withdrawnBy.reason}`] };
  }
  return null;
}

function fromHandover(txId: string, value: HandoverAsset, before: HandoverAsset | undefined): Description {
  if (!before) return { title: '반출 등록', orgMsp: TERMINAL_MSP, enrollmentId: null, details: [], reportedAt: value.terminalCheck.reportedAt };
  for (const approval of [value.approvals.terminal, value.approvals.carrier]) {
    if (approval?.txId === txId) return { title: '업무 승인', ...by(approval), details: [] };
  }
  if (value.supersededByHandoverId !== before.supersededByHandoverId) {
    return { title: '재등록으로 대체됨', orgMsp: TERMINAL_MSP, enrollmentId: null, details: [`새 인계: ${value.supersededByHandoverId}`] };
  }
  if (value.status === 'CANCELLED') return { title: '반출 취소', orgMsp: TERMINAL_MSP, enrollmentId: null, details: [`사유: ${value.cancelReason}`] };
  if (value.status === 'CARRIER_CHECKED') {
    return {
      title: before.carrierCheck ? '현장 확인 다시 기록' : '현장 확인', orgMsp: CARRIER_MSP,
      enrollmentId: value.carrierCheck!.checkedByDriverId, details: [], reportedAt: value.carrierCheck!.reportedAt,
    };
  }
  return { title: '상태 변경', orgMsp: '-', enrollmentId: null, details: [] }; // 이의 제기·정정 기록을 아직 읽지 못했다.
}
