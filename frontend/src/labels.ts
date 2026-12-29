import { CARRIER_MSP, TERMINAL_MSP, type CorrectionStatus, type EvidenceStage, type HandoverStatus, type ResolutionType } from '../../shared/src';
import type { EvidenceResult, LedgerStatus, Portal, RequestStatus, RequestSummary } from './api';

export type Tone = 'neutral' | 'info' | 'good' | 'warn' | 'bad';
type Label = readonly [text: string, tone: Tone];

export const PORTALS: Record<Portal, { name: string; who: string; description: string; accounts: readonly string[] }> = {
  terminal: { name: '터미널 포털', who: '터미널 담당자', description: '나가는 컨테이너를 등록하고 인계를 승인합니다.', accounts: ['operator01'] },
  carrier: { name: '운송사 포털', who: '운송 기사', description: '배정받은 컨테이너를 현장에서 확인하고 인수를 승인합니다.', accounts: ['driver01', 'driver02'] },
  monitor: { name: '관제 대시보드', who: '관제 담당자', description: '양측 기록이 같은지 지켜보고 처리 과정을 추적합니다.', accounts: ['auditor01'] },
};
// 시연용 계정의 표시 이름. 모르는 계정은 원래 이름을 그대로 보여준다.
const PEOPLE: Record<string, string> = {
  operator01: '터미널 담당자', term_op_01: '터미널 담당자', driver01: '운송 기사 1', carrier_drv_01: '운송 기사 1',
  driver02: '운송 기사 2', carrier_drv_02: '운송 기사 2', auditor01: '관제 담당자', auditor_01: '관제 담당자',
};
export const personName = (id: string): string => PEOPLE[id] ?? id;
export const DRIVERS: readonly string[] = ['carrier_drv_01', 'carrier_drv_02'];

export const orgName = (msp: string): string => ({ [TERMINAL_MSP]: '터미널', [CARRIER_MSP]: '운송사' })[msp] ?? msp;

export const HANDOVER: Record<HandoverStatus, Label> = {
  REGISTERED: ['현장 확인 대기', 'info'],
  CARRIER_CHECKED: ['승인 대기', 'info'],
  PARTIALLY_APPROVED: ['한쪽만 승인', 'warn'],
  HANDED_OVER: ['인계 완료', 'good'],
  DISPUTED: ['이의 제기 중', 'bad'],
  CANCELLED: ['취소됨', 'neutral'],
};
export const CORRECTION: Record<CorrectionStatus, Label> = {
  CORRECTION_PROPOSED: ['상대 답변 대기', 'warn'],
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
  PENDING: ['결과 확인 중', 'warn'],
  UNKNOWN: ['결과 확인 중', 'warn'],
  UNKNOWN_EXPIRED: ['결과 미확인', 'warn'],
  COMMITTED: ['처리 완료', 'good'],
  INVALID_MVCC: ['실패 · 동시 처리', 'bad'],
  INVALID_ENDORSEMENT_POLICY: ['실패 · 보증 부족', 'bad'],
  INVALID_OTHER: ['실패', 'bad'],
  FAILED_ENDORSEMENT: ['거부됨', 'bad'],
  FAILED_SUBMIT: ['접수 거부', 'bad'],
  FAILED_INTERRUPTED: ['중단됨', 'bad'],
};
export const RECONCILE: Record<RequestSummary['reconcileState'], string> = {
  IDLE: '', POLLING: '원장 확인 중', PAUSED_PEER_UNAVAILABLE: 'Peer 장애로 멈춤',
};
/** 서버가 아직 결과를 찾고 있는 상태 */
export const inProgress = (status: RequestStatus): boolean => ['INIT', 'SUBMITTING', 'PENDING', 'UNKNOWN'].includes(status);

export const LEDGER: Record<LedgerStatus, readonly [tone: Tone, title: string, description: string]> = {
  MATCHED: ['good', '양측 기록이 일치합니다', '두 원장이 같은 높이에서 같은 내용을 갖고 있습니다.'],
  SYNCING: ['info', '최신 기록을 맞추는 중입니다', '한쪽 Peer가 최신 블록을 받고 있습니다. 공통 구간은 일치합니다.'],
  SYNC_STALLED: ['warn', '한쪽 기록이 뒤처져 있습니다', '높이 차이가 오래 이어지고 있습니다. 뒤처진 Peer를 확인하세요.'],
  DIVERGED: ['bad', '양측 기록이 서로 다릅니다', '같은 블록의 내용이 다릅니다. 즉시 조사가 필요합니다.'],
  UNAVAILABLE: ['neutral', '지금은 비교할 수 없습니다', '한쪽 이상의 Peer에 연결할 수 없어 일치 여부를 알 수 없습니다.'],
};

/** Fabric 검증 코드 중 이 시스템에서 쓰는 것 */
export const validationName = (code: number): string =>
  ({ 0: 'VALID', 10: 'ENDORSEMENT_POLICY_FAILURE', 11: 'MVCC_READ_CONFLICT' })[code] ?? 'INVALID';

const fullTime = new Intl.DateTimeFormat('ko-KR', { dateStyle: 'medium', timeStyle: 'medium', hourCycle: 'h23' });
const shortTime = new Intl.DateTimeFormat('ko-KR', { month: 'long', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
const olderTime = new Intl.DateTimeFormat('ko-KR', { dateStyle: 'long', timeStyle: 'short', hourCycle: 'h23' });
export const formatTime = (iso: string): string => fullTime.format(new Date(iso));
/** 업무 화면용. 올해가 아니면 연도를 붙인다. */
export const formatShortTime = (iso: string): string => {
  const at = new Date(iso);
  return (at.getFullYear() === new Date().getFullYear() ? shortTime : olderTime).format(at);
};
/** 컨테이너 문에 적힌 것처럼 띄어 쓴다. */
export const formatContainer = (no: string): string => no.replace(/^([A-Z]{4})(\d{6})(\d)$/, '$1 $2 $3');
