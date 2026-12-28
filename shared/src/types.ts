// 원장 데이터 구조 (기획서 2.3)
export const TERMINAL_MSP = 'TerminalOrgMSP';
export const CARRIER_MSP = 'CarrierOrgMSP';

export type HandoverStatus =
  | 'REGISTERED' | 'CARRIER_CHECKED' | 'PARTIALLY_APPROVED' | 'HANDED_OVER' | 'DISPUTED' | 'CANCELLED';
export const HANDOVER_STATUSES: readonly HandoverStatus[] =
  ['REGISTERED', 'CARRIER_CHECKED', 'PARTIALLY_APPROVED', 'HANDED_OVER', 'DISPUTED', 'CANCELLED'];
export type CorrectionStatus =
  | 'CORRECTION_PROPOSED' | 'CORRECTION_ACCEPTED' | 'CORRECTION_REJECTED' | 'CORRECTION_WITHDRAWN';
export type ResolutionType = 'CONFIRM_HANDOVER' | 'CANCEL_BY_AGREEMENT';
export type EvidenceStage = 'TERMINAL' | 'CARRIER' | 'DISPUTE';

export interface TerminalCheck {
  exteriorDamage: boolean;
  doorLockOk: boolean;
  sealIntact: boolean;
  floorClean: boolean;
  notes: string;
  reportedAt: string | null;
}

export interface ObservedCheck {
  observedSealNo: string;
  /** 체인코드가 계산한다. 클라이언트 입력은 무시한다. */
  sealMatched: boolean;
  sealIntact: boolean;
  exteriorDamage: boolean;
  additionalDamage: boolean;
  doorLockOk: boolean;
  reportedAt: string | null;
}

export interface CarrierCheck extends ObservedCheck {
  notes: string;
  checkedByDriverId: string;
}

export interface EvidenceMeta {
  evidenceId: string;
  stage: EvidenceStage;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  sha256Hash: string;
  contentAddressedKey: string;
  uploadedByMsp: string;
  txProposalTime: string;
}

/** 서명 주체와 거래. 어느 기록이든 같은 형태로 남긴다. */
export interface Actor {
  orgMsp: string;
  enrollmentId: string;
  certSubject: string;
  txId: string;
  txProposalTime: string;
}

export interface ApprovalRecord extends Actor {
  role: string;
  approvedPayloadHash: string;
}

export interface HandoverAsset {
  docType: 'handover';
  handoverId: string;
  supersedesHandoverId: string | null;
  supersededByHandoverId: string | null;
  containerNo: string;
  sealNo: string;
  assignedCarrierMsp: string;
  assignedDriverId: string;
  status: HandoverStatus;
  disputedFromStatus: HandoverStatus | null;
  activeCorrectionId: string | null;
  resolvedCorrectionId: string | null;
  disputeSeq: number;
  correctionSeq: number;
  payloadFrozen: boolean;
  frozenPayloadHash: string | null;
  cancelReason: string | null;
  terminalCheck: TerminalCheck;
  carrierCheck: CarrierCheck | null;
  evidences: EvidenceMeta[];
  approvals: { terminal: ApprovalRecord | null; carrier: ApprovalRecord | null };
  txProposalTime: string;
  updatedTxProposalTime: string;
}

export interface DisputeRecord {
  docType: 'dispute';
  disputeId: string;
  refHandoverId: string;
  seq: number;
  raisedFromStatus: HandoverStatus;
  reason: string;
  observedCheck: ObservedCheck | null;
  evidences: EvidenceMeta[];
  raisedBy: Actor & { role: string };
}

export interface CorrectionRecord {
  docType: 'correction';
  correctionId: string;
  refHandoverId: string;
  seq: number;
  resolutionType: ResolutionType;
  status: CorrectionStatus;
  reason: string;
  proposedChanges: { summary: string; adjustedFields: Record<string, unknown> };
  evidenceHash: string | null;
  proposedBy: Actor;
  counterPartyDecision: (Actor & { decision: 'APPROVED' | 'REJECTED'; reason: string | null }) | null;
  withdrawnBy: (Actor & { reason: string }) | null;
}
