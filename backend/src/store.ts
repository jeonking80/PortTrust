// 요청 추적 저장소 (기획서 3.6). 조직 API마다 별도 파일을 쓴다.
import Database from 'better-sqlite3';

export type RequestStatus =
  | 'INIT' | 'SUBMITTING' | 'PENDING' | 'UNKNOWN'
  | 'COMMITTED' | 'INVALID_MVCC' | 'INVALID_ENDORSEMENT_POLICY' | 'INVALID_OTHER'
  | 'FAILED_ENDORSEMENT' | 'FAILED_SUBMIT' | 'FAILED_INTERRUPTED' | 'UNKNOWN_EXPIRED';
export type ReconcileState = 'IDLE' | 'POLLING' | 'PAUSED_PEER_UNAVAILABLE';

export interface RequestRow {
  ownerEnrollmentId: string;
  requestId: string;
  requestFingerprint: string;
  txId: string | null;
  status: RequestStatus;
  validationCode: number | null;
  /** 성공 결과(보증 시점에 받은 체인코드 응답) 또는 실패 내용 */
  resultJson: string | null;
  errorCode: string | null;
  reconcileState: ReconcileState;
  reconcileElapsedValidSec: number;
  lastReconcileCheckedAt: string | null;
  createdAt: string;
  updatedAt: string;
}
export type RequestPatch = Partial<Omit<RequestRow, 'ownerEnrollmentId' | 'requestId' | 'requestFingerprint' | 'createdAt' | 'updatedAt'>>;

const PATCHABLE = ['txId', 'status', 'validationCode', 'resultJson', 'errorCode',
  'reconcileState', 'reconcileElapsedValidSec', 'lastReconcileCheckedAt'];
const LIST_LIMIT = 100;

export class RequestStore {
  private readonly db: Database.Database;

  constructor(path: string) {
    this.db = new Database(path);
    this.db.pragma('journal_mode = WAL');
    // 제출 직전에 저장한 txId가 정전에도 남아야 한다.
    this.db.pragma('synchronous = FULL');
    this.db.exec(`CREATE TABLE IF NOT EXISTS requests (
      ownerEnrollmentId TEXT NOT NULL,
      requestId TEXT NOT NULL,
      requestFingerprint TEXT NOT NULL,
      txId TEXT,
      status TEXT NOT NULL,
      validationCode INTEGER,
      resultJson TEXT,
      errorCode TEXT,
      reconcileState TEXT NOT NULL DEFAULT 'IDLE',
      reconcileElapsedValidSec INTEGER NOT NULL DEFAULT 0,
      lastReconcileCheckedAt TEXT,
      createdAt TEXT,
      updatedAt TEXT,
      PRIMARY KEY (ownerEnrollmentId, requestId)
    )`);
  }

  /** 요청 번호를 원자적으로 선점한다. 이미 있으면 기존 행을 돌려준다. */
  claim(owner: string, requestId: string, fingerprint: string): { created: boolean; row: RequestRow } {
    return this.db.transaction(() => {
      const now = new Date().toISOString();
      const { changes } = this.db.prepare(`INSERT OR IGNORE INTO requests
        (ownerEnrollmentId, requestId, requestFingerprint, status, createdAt, updatedAt) VALUES (?, ?, ?, 'INIT', ?, ?)`)
        .run(owner, requestId, fingerprint, now, now);
      return { created: changes === 1, row: this.get(owner, requestId)! };
    }).immediate();
  }

  get(owner: string, requestId: string): RequestRow | undefined {
    return this.db.prepare('SELECT * FROM requests WHERE ownerEnrollmentId = ? AND requestId = ?')
      .get(owner, requestId) as RequestRow | undefined;
  }

  /** 원장에서 확정된 결과는 다시 바꾸지 않는다. 응답 대기와 리콘실러가 겹쳐도 확정 결과가 이긴다. */
  update(owner: string, requestId: string, patch: RequestPatch): RequestRow {
    const keys = Object.keys(patch).filter((k) => PATCHABLE.includes(k));
    this.db.prepare(`UPDATE requests SET ${keys.map((k) => `${k} = @${k}`).join(', ')}, updatedAt = @now
      WHERE ownerEnrollmentId = @owner AND requestId = @requestId AND status <> 'COMMITTED' AND status NOT LIKE 'INVALID_%'`)
      .run({ ...patch, owner, requestId, now: new Date().toISOString() });
    return this.get(owner, requestId)!;
  }

  list(owner?: string): RequestRow[] {
    const where = owner === undefined ? '' : 'WHERE ownerEnrollmentId = @owner';
    return this.db.prepare(`SELECT * FROM requests ${where} ORDER BY createdAt DESC, rowid DESC LIMIT ${LIST_LIMIT}`)
      .all(owner === undefined ? {} : { owner }) as RequestRow[];
  }

  unfinished(): RequestRow[] {
    return this.db.prepare("SELECT * FROM requests WHERE status IN ('INIT', 'SUBMITTING', 'PENDING', 'UNKNOWN')").all() as RequestRow[];
  }

  close(): void {
    this.db.close();
  }
}
