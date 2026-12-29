import { CARRIER_MSP, TERMINAL_MSP, type CorrectionStatus, type EvidenceStage, type HandoverStatus, type ResolutionType } from '../../shared/src';
import type { EvidenceResult, LedgerStatus, Portal, RequestStatus, RequestSummary } from './api';

export type Tone = 'neutral' | 'info' | 'good' | 'warn' | 'bad';
type Label = readonly [text: string, tone: Tone];

export const PORTALS: Record<Portal, { name: string; description: string; accounts: readonly string[] }> = {
  terminal: { name: '터미널 포털', description: '반출 등록, 승인, 취소, 이의 제기', accounts: ['operator01'] },
  carrier: { name: '운송사 포털', description: '배정 건 현장 확인, 승인, 이의 제기', accounts: ['driver01', 'driver02'] },
  monitor: { name: '관제 대시보드', description: '양측 원장 비교와 요청 추적 (읽기 전용)', accounts: ['auditor01'] },
};
export const DRIVERS: readonly string[] = ['carrier_drv_01', 'carrier_drv_02'];

export const orgName = (msp: string): string => ({ [TERMINAL_MSP]: '터미널', [CARRIER_MSP]: '운송사' })[msp] ?? msp;

export const HANDOVER: Record<HandoverStatus, Label> = {
  REGISTERED: ['등록됨 · 현장 확인 대기', 'neutral'],
  CARRIER_CHECKED: ['현장 확인됨 · 승인 대기', 'info'],
  PARTIALLY_APPROVED: ['한쪽만 승인 · 미완료', 'warn'],
  HANDED_OVER: ['인계 완료', 'good'],
  DISPUTED: ['이의 제기 중', 'bad'],
  CANCELLED: ['취소됨', 'neutral'],
};
export const CORRECTION: Record<CorrectionStatus, Label> = {
  CORRECTION_PROPOSED: ['상대 결정 대기', 'warn'],
  CORRECTION_ACCEPTED: ['합의됨', 'good'],
  CORRECTION_REJECTED: ['반려됨', 'bad'],
  CORRECTION_WITHDRAWN: ['철회됨', 'neutral'],
};
export const RESOLUTION: Record<ResolutionType, string> = { CONFIRM_HANDOVER: '완료 유지', CANCEL_BY_AGREEMENT: '합의 취소' };
export const STAGE: Record<EvidenceStage, string> = { TERMINAL: '반출', CARRIER: '인수', DISPUTE: '분쟁' };

export const EVIDENCE: Record<EvidenceResult, Label> = {
  VERIFIED: ['원본과 일치', 'good'],
  MISMATCH: ['변조 의심', 'bad'],
  MISSING: ['파일 없음', 'warn'],
  UNREADABLE: ['읽기 실패', 'warn'],
};

export const REQUEST: Record<RequestStatus, Label> = {
  INIT: ['처리 중', 'info'],
  SUBMITTING: ['제출 중', 'info'],
  PENDING: ['커밋 확인 중', 'warn'],
  UNKNOWN: ['결과 확인 중', 'warn'],
  UNKNOWN_EXPIRED: ['결과 미확인', 'warn'],
  COMMITTED: ['원장 반영됨', 'good'],
  INVALID_MVCC: ['무효 · 동시 변경', 'bad'],
  INVALID_ENDORSEMENT_POLICY: ['무효 · 보증 부족', 'bad'],
  INVALID_OTHER: ['무효', 'bad'],
  FAILED_ENDORSEMENT: ['거부됨 · 미반영', 'bad'],
  FAILED_SUBMIT: ['접수 거부 · 미반영', 'bad'],
  FAILED_INTERRUPTED: ['중단 · 미반영', 'bad'],
};
export const RECONCILE: Record<RequestSummary['reconcileState'], string> = {
  IDLE: '-', POLLING: '원장 확인 중', PAUSED_PEER_UNAVAILABLE: 'Peer 장애로 멈춤',
};
/** 서버가 아직 결과를 찾고 있는 상태 */
export const inProgress = (status: RequestStatus): boolean => ['INIT', 'SUBMITTING', 'PENDING', 'UNKNOWN'].includes(status);

export const LEDGER: Record<LedgerStatus, readonly [tone: Tone, description: string]> = {
  MATCHED: ['good', '양측 원장이 같은 높이에서 일치합니다.'],
  SYNCING: ['info', '한쪽 Peer가 최신 블록을 받는 중입니다. 공통 구간은 일치합니다.'],
  SYNC_STALLED: ['warn', '높이 차이가 오래 이어지고 있습니다. 뒤처진 Peer를 확인하세요.'],
  DIVERGED: ['bad', '같은 블록의 내용이 서로 다릅니다. 즉시 조사가 필요합니다.'],
  UNAVAILABLE: ['neutral', '한쪽 이상의 Peer를 확인할 수 없어 비교하지 못했습니다.'],
};

/** Fabric 검증 코드 중 이 시스템에서 쓰는 것 */
export const validationName = (code: number): string =>
  ({ 0: 'VALID', 10: 'ENDORSEMENT_POLICY_FAILURE', 11: 'MVCC_READ_CONFLICT' })[code] ?? 'INVALID';

const timeFormat = new Intl.DateTimeFormat('ko-KR', { dateStyle: 'medium', timeStyle: 'medium', hour12: false });
export const formatTime = (iso: string): string => timeFormat.format(new Date(iso));
