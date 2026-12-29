// API 호출. 화면은 자기 포털 경로(/terminal/api 등)로만 요청하고, 프록시가 해당 조직의 API로 전달한다.
import type { EvidenceMeta, HandoverAsset } from '../../shared/src';

export type OrgPortal = 'terminal' | 'carrier';
export type Portal = OrgPortal | 'monitor';

export interface Session { userId: string; enrollmentId: string }
export type HandoverView = HandoverAsset & { currentPayloadHash: string };
export interface HandoverPage { items: HandoverAsset[]; nextBookmark: string | null }
export interface HistoryEntry { txId: string; txProposalTime: string; value: HandoverAsset }
export type EvidenceInput = Omit<EvidenceMeta, 'stage' | 'uploadedByMsp' | 'txProposalTime'>;

export type RequestStatus =
  | 'INIT' | 'SUBMITTING' | 'PENDING' | 'UNKNOWN' | 'UNKNOWN_EXPIRED' | 'COMMITTED'
  | 'INVALID_MVCC' | 'INVALID_ENDORSEMENT_POLICY' | 'INVALID_OTHER'
  | 'FAILED_ENDORSEMENT' | 'FAILED_SUBMIT' | 'FAILED_INTERRUPTED';
export interface RequestSummary {
  ownerEnrollmentId: string;
  requestId: string;
  txId: string | null;
  status: RequestStatus;
  validationCode: number | null;
  errorCode: string | null;
  reconcileState: 'IDLE' | 'POLLING' | 'PAUSED_PEER_UNAVAILABLE';
  reconcileElapsedValidSec: number;
  lastReconcileCheckedAt: string | null;
  createdAt: string;
  updatedAt: string;
}
export interface RequestView extends RequestSummary {
  result?: unknown;
  error?: { code: string; message: string };
}

export interface PeerStatus { status: 'UP' | 'DOWN'; height: number | null; headerHash: string | null; commitHash: string | null }
export type LedgerStatus = 'MATCHED' | 'SYNCING' | 'SYNC_STALLED' | 'DIVERGED' | 'UNAVAILABLE';
export interface MonitorStatus {
  checkedAt: string;
  peers: Record<OrgPortal, PeerStatus>;
  ledger: { status: LedgerStatus; comparedBlock: number | null; heightDifferenceSec: number };
}
export type LedgerTransaction = { result: 'NOT_FOUND' | 'PEER_UNAVAILABLE' } | {
  result: 'FOUND'; validationCode: number; endorsingMsps: string[]; blockNumber: number; headerHash: string; commitHash: string;
};
export type TransactionLookup = { txId: string } & Record<OrgPortal, LedgerTransaction>;
export type RequestsByOrg = Record<OrgPortal, { available: boolean; items: (RequestSummary & { orgMsp: string })[] }>;
export type EvidenceResult = 'VERIFIED' | 'MISMATCH' | 'MISSING' | 'UNREADABLE';
export interface EvidenceVerification {
  handoverId: string;
  items: { evidenceId: string; disputeId: string | null; sha256Hash: string; result: EvidenceResult }[];
}

/** 응답을 받지 못했거나 API의 응답이 아니어서 서버가 요청을 처리했는지 알 수 없다. */
export const NO_RESPONSE = 'NO_RESPONSE';

export class ApiFailure extends Error {
  constructor(readonly httpStatus: number, readonly code: string, message: string) {
    super(message);
  }
}

interface Options { json?: unknown; file?: File; requestId?: string; signal?: AbortSignal }

export async function call<T>(portal: Portal, method: 'GET' | 'POST', path: string, options: Options = {}): Promise<{ data: T; peer: string | null }> {
  const { json, file, requestId, signal } = options;
  let response: Response;
  let data;
  try {
    response = await fetch(`/${portal}/api${path}`, {
      method,
      signal,
      headers: {
        ...(json !== undefined && { 'Content-Type': 'application/json' }),
        ...(file && { 'Content-Type': file.type }),
        ...(requestId && { 'Idempotency-Key': requestId }),
      },
      body: file ?? (json === undefined ? undefined : JSON.stringify(json)),
    });
    data = response.status === 204 ? null : await response.json();
  } catch {
    throw new ApiFailure(0, NO_RESPONSE, '서버의 응답을 받지 못했습니다.');
  }
  if (response.ok) return { data, peer: response.headers.get('X-Ledger-Peer') };
  if (!data?.error) throw new ApiFailure(response.status, NO_RESPONSE, '서버의 응답을 해석할 수 없습니다.');
  throw new ApiFailure(response.status, data.error.code, data.error.message);
}

/** 요청 번호. 요청 목록에서 어떤 작업인지 알아볼 수 있게 작업 이름과 인계 번호를 앞에 붙인다. */
export const newRequestId = (action: string, handoverId: string): string => `${action}.${handoverId}.${crypto.randomUUID()}`;
