// 결과를 모르는 거래를 자기 조직 Peer에서 확인한다. 어떤 경우에도 거래를 다시 제출하지 않는다(기획서 3.6).
import { describe } from './errors';
import type { TransactionInfo } from './qscc';
import type { RequestRow, RequestStatus, RequestStore } from './store';

export type LookupResult = 'FOUND' | 'NOT_FOUND' | 'PEER_UNAVAILABLE' | 'NOT_NEEDED';
const DELAYS_MS = [2_000, 5_000, 10_000];
const UNRESOLVED: readonly RequestStatus[] = ['SUBMITTING', 'PENDING', 'UNKNOWN'];

export function committedStatus(validationCode: number): RequestStatus {
  switch (validationCode) {
    case 0: return 'COMMITTED';
    case 10: return 'INVALID_ENDORSEMENT_POLICY';
    case 11: return 'INVALID_MVCC';
    default: return 'INVALID_OTHER';
  }
}

interface Poll {
  timer?: NodeJS.Timeout;
  attempts: number;
  /** Peer가 정상적으로 "없음"이라고 답한 상태로 흐른 시간 */
  validMs: number;
  /** 직전 확인이 유효했을 때의 시각. 장애나 재시작을 거치면 null이 되어 그 사이 시간을 세지 않는다. */
  lastValidAt: number | null;
}

export class Reconciler {
  private readonly polls = new Map<string, Poll>();
  private stopped = false;

  constructor(
    private readonly store: RequestStore,
    private readonly lookup: (owner: string, txId: string) => Promise<TransactionInfo | null>,
    private readonly timeoutSec: number,
    private readonly log: (message: string) => void,
  ) {}

  /** 기동 시 복구. 제출 전에 멈춘 요청은 바로 끝내고 나머지는 확인을 이어 간다. */
  recover(): void {
    for (const row of this.store.unfinished()) {
      if (row.txId === null) {
        this.store.update(row.ownerEnrollmentId, row.requestId, { status: 'FAILED_INTERRUPTED', errorCode: 'FAILED_INTERRUPTED' });
      } else {
        this.track(row);
      }
    }
  }

  track(row: RequestRow): void {
    const key = `${row.ownerEnrollmentId}:${row.requestId}`;
    if (this.stopped || this.polls.has(key)) return;
    const poll: Poll = { attempts: 0, validMs: row.reconcileElapsedValidSec * 1000, lastValidAt: null };
    this.polls.set(key, poll);
    this.schedule(key, row, poll);
  }

  /** 소유자의 수동 재확인. 늦게 커밋된 거래를 찾으면 만료된 요청도 바로잡는다. 없으면 상태를 유지한다. */
  async checkNow(row: RequestRow): Promise<{ row: RequestRow; lookup: LookupResult }> {
    if (row.txId === null || !(UNRESOLVED.includes(row.status) || row.status === 'UNKNOWN_EXPIRED')) {
      return { row, lookup: 'NOT_NEEDED' };
    }
    const lookup = await this.find(row);
    return { row: this.store.get(row.ownerEnrollmentId, row.requestId)!, lookup };
  }

  stop(): void {
    this.stopped = true;
    this.polls.forEach((p) => clearTimeout(p.timer));
    this.polls.clear();
  }

  private schedule(key: string, row: RequestRow, poll: Poll): void {
    const delay = DELAYS_MS[Math.min(poll.attempts++, DELAYS_MS.length - 1)];
    poll.timer = setTimeout(() => {
      this.poll(row, poll).then((done) => {
        if (this.stopped) return;
        if (done) this.polls.delete(key);
        else this.schedule(key, row, poll);
      }, (error) => {
        this.log(`리콘실러 오류 ${key}: ${describe(error)}`);
        if (!this.stopped) this.schedule(key, row, poll);
      });
    }, delay);
    poll.timer.unref();
  }

  /** 더 확인할 필요가 없으면 true */
  private async poll(row: RequestRow, poll: Poll): Promise<boolean> {
    // 소유자의 수동 재확인으로 이미 확정됐으면 끝낸다.
    if (!UNRESOLVED.includes(this.store.get(row.ownerEnrollmentId, row.requestId)!.status)) return true;
    const result = await this.find(row);
    if (this.stopped || result === 'FOUND') return true;
    const checkedAt = new Date().toISOString();
    if (result === 'PEER_UNAVAILABLE') {
      poll.lastValidAt = null;
      this.store.update(row.ownerEnrollmentId, row.requestId, { reconcileState: 'PAUSED_PEER_UNAVAILABLE', lastReconcileCheckedAt: checkedAt });
      return false;
    }
    const now = performance.now();
    if (poll.lastValidAt !== null) poll.validMs += now - poll.lastValidAt;
    poll.lastValidAt = now;
    const expired = poll.validMs > this.timeoutSec * 1000;
    this.store.update(row.ownerEnrollmentId, row.requestId, {
      ...(expired && { status: 'UNKNOWN_EXPIRED', errorCode: 'UNKNOWN_EXPIRED' }),
      reconcileState: expired ? 'IDLE' : 'POLLING',
      reconcileElapsedValidSec: Math.floor(poll.validMs / 1000),
      lastReconcileCheckedAt: checkedAt,
    });
    return expired;
  }

  private async find(row: RequestRow): Promise<Exclude<LookupResult, 'NOT_NEEDED'>> {
    let found: TransactionInfo | null;
    try {
      found = await this.lookup(row.ownerEnrollmentId, row.txId!);
    } catch (error) {
      this.log(`거래 확인 실패 ${row.txId}: ${describe(error)}`);
      return 'PEER_UNAVAILABLE';
    }
    if (this.stopped || !found) return 'NOT_FOUND';
    const status = committedStatus(found.validationCode);
    this.store.update(row.ownerEnrollmentId, row.requestId, {
      status,
      validationCode: found.validationCode,
      errorCode: status === 'COMMITTED' ? null : status,
      reconcileState: 'IDLE',
      lastReconcileCheckedAt: new Date().toISOString(),
    });
    return 'FOUND';
  }
}
