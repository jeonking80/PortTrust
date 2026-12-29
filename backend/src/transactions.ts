// 쓰기 거래 실행 (기획서 3.6). 결과를 모르면 모른다고 답하고, 같은 요청 번호로는 두 번 제출하지 않는다.
import { createHash } from 'node:crypto';
import { canonicalize } from '../../shared/src';
import { ApiError, describe, isRejectedByOrderer, mapChaincodeError } from './errors';
import type { Ledger } from './fabric';
import { committedStatus, type Reconciler } from './reconciler';
import type { RequestRow, RequestStore } from './store';

export interface WriteRequest {
  owner: string;
  requestId: string;
  method: string;
  path: string;
  body: unknown;
  fn: string;
  args: string[];
  /** 새 요청일 때만, 거래를 만들기 전에 실행한다. 실패하면 요청 번호를 쓰지 않는다. */
  precheck?: () => Promise<void>;
}

export class TransactionService {
  constructor(
    private readonly store: RequestStore,
    private readonly reconciler: Reconciler,
    private readonly ledger: (owner: string) => Ledger,
    private readonly log: (message: string) => void,
  ) {}

  async execute(req: WriteRequest): Promise<RequestRow> {
    const { owner, requestId } = req;
    const fingerprint = createHash('sha256').update(canonicalize([owner, req.method, req.path, req.body])).digest('hex');
    const reuse = (row: RequestRow): RequestRow => {
      if (row.requestFingerprint !== fingerprint) {
        throw new ApiError(409, 'IDEMPOTENCY_KEY_CONFLICT', '같은 요청 번호가 다른 내용으로 이미 사용되었습니다.');
      }
      return row;
    };
    const existing = this.store.get(owner, requestId);
    if (existing) return reuse(existing);
    await req.precheck?.();
    const claim = this.store.claim(owner, requestId, fingerprint);
    if (!claim.created) return reuse(claim.row);

    const update = this.store.update.bind(this.store, owner, requestId);
    const unresolved = (status: 'UNKNOWN' | 'PENDING', error: unknown): RequestRow => {
      this.log(`결과 미확인 ${status} ${owner}/${requestId}: ${describe(error)}`);
      const row = update({ status });
      if (row.status === status) this.reconciler.track(row);
      return row;
    };

    // 1. 보증. 실패하면 원장에 반영되지 않은 것이 확실하다.
    let txId: string | null = null;
    let endorsed;
    try {
      const proposal = this.ledger(owner).prepare(req.fn, req.args);
      txId = proposal.txId;
      endorsed = await proposal.endorse();
    } catch (error) {
      const mapped = mapChaincodeError(error);
      if (mapped.httpStatus >= 500) this.log(`보증 실패 ${owner}/${requestId}: ${describe(error)}`);
      return update({ status: 'FAILED_ENDORSEMENT', txId, ...failure(mapped) });
    }

    // 2. 제출 직전에 txId를 저장해야 중단되더라도 결과를 추적할 수 있다.
    update({ status: 'SUBMITTING', txId, resultJson: endorsed.result });

    // 3. 제출
    let submitted;
    try {
      submitted = await endorsed.submit();
    } catch (error) {
      if (!isRejectedByOrderer(error)) return unresolved('UNKNOWN', error);
      this.log(`Orderer 거부 ${owner}/${requestId}: ${describe(error)}`);
      return update({
        status: 'FAILED_SUBMIT',
        ...failure(new ApiError(503, 'ORDERER_REJECTED', 'Orderer가 거래를 접수하지 않았습니다. 원장에 반영되지 않았습니다.')),
      });
    }

    // 4. 커밋 결과
    try {
      const { code } = await submitted.getStatus();
      const status = committedStatus(code);
      return update({ status, validationCode: code, errorCode: status === 'COMMITTED' ? null : status });
    } catch (error) {
      return unresolved('PENDING', error);
    }
  }
}

const failure = (e: ApiError) => ({ errorCode: e.code, resultJson: JSON.stringify({ httpStatus: e.httpStatus, message: e.message }) });

const MESSAGES: Partial<Record<RequestRow['status'], string>> = {
  INVALID_MVCC: '같은 데이터를 바꾸는 다른 거래가 먼저 처리되었습니다. 최신 내용을 확인한 뒤 다시 시도하세요.',
  INVALID_ENDORSEMENT_POLICY: '양측 보증 조건을 충족하지 못해 거래가 무효 처리되었습니다.',
  INVALID_OTHER: '커밋 검증에서 거래가 무효 처리되었습니다.',
  FAILED_INTERRUPTED: '제출 전에 서버가 중단되어 처리되지 않았습니다. 새 요청 번호로 다시 시도하세요.',
  UNKNOWN_EXPIRED: '제한 시간 안에 원장에서 거래를 찾지 못했습니다. 원장을 다시 확인하기 전에는 실패로 단정할 수 없습니다.',
};

/** 저장된 요청을 응답으로 바꾼다. 처음 응답과 같은 요청 번호로 다시 받은 응답이 같아야 한다. */
export function toResponse(row: RequestRow): { httpStatus: number; body: Record<string, unknown> } {
  const stored = row.resultJson === null ? null : JSON.parse(row.resultJson);
  const failed = row.status === 'FAILED_ENDORSEMENT' || row.status === 'FAILED_SUBMIT';
  const httpStatus = {
    COMMITTED: 200, INVALID_MVCC: 409, INVALID_ENDORSEMENT_POLICY: 422, INVALID_OTHER: 422, FAILED_INTERRUPTED: 503,
    INIT: 202, SUBMITTING: 202, PENDING: 202, UNKNOWN: 202, UNKNOWN_EXPIRED: 202,
    FAILED_ENDORSEMENT: stored?.httpStatus, FAILED_SUBMIT: stored?.httpStatus,
  }[row.status] as number;
  return {
    httpStatus,
    body: {
      ...requestSummary(row),
      ...(row.status === 'COMMITTED' && { result: stored }),
      ...(row.errorCode && { error: { code: row.errorCode, message: failed ? stored.message : MESSAGES[row.status] } }),
    },
  };
}

/** 관제에도 공개할 수 있는 메타데이터 */
export const requestSummary = (row: RequestRow) => ({
  ownerEnrollmentId: row.ownerEnrollmentId,
  requestId: row.requestId,
  txId: row.txId,
  status: row.status,
  validationCode: row.validationCode,
  errorCode: row.errorCode,
  reconcileState: row.reconcileState,
  reconcileElapsedValidSec: row.reconcileElapsedValidSec,
  lastReconcileCheckedAt: row.lastReconcileCheckedAt,
  createdAt: row.createdAt,
  updatedAt: row.updatedAt,
});
