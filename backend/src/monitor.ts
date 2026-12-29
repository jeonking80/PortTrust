// 2축 관제 판정 (기획서 3.7.1): Peer 헬스(UP/DOWN)와 원장 정합성을 따로 판단한다.
import { ORG_SLUGS, type OrgSlug } from './config';
import { describe } from './errors';
import type { Ledger } from './fabric';
import type { BlockInfo } from './qscc';

export type LedgerStatus = 'MATCHED' | 'SYNCING' | 'SYNC_STALLED' | 'DIVERGED' | 'UNAVAILABLE';
export interface PeerStatus {
  status: 'UP' | 'DOWN';
  height: number | null;
  /** 비교한 블록의 값 */
  headerHash: string | null;
  commitHash: string | null;
}
export interface MonitorStatus {
  checkedAt: string;
  peers: Record<OrgSlug, PeerStatus>;
  ledger: { status: LedgerStatus; comparedBlock: number | null; heightDifferenceSec: number };
}

type PeerView = Pick<Ledger, 'chainInfo' | 'block'>;

export class LedgerMonitor {
  /** 높이 차이를 처음 본 시각. 어느 한쪽을 확인할 수 없으면 다시 센다. */
  private differentSince: number | null = null;
  private running: Promise<MonitorStatus> | null = null;
  private timer?: NodeJS.Timeout;

  constructor(
    private readonly peers: Record<OrgSlug, PeerView>,
    private readonly stallSec: number,
    private readonly log: (message: string) => void,
  ) {}

  /** 화면을 보고 있지 않아도 높이 차이가 이어진 시간을 재기 위해 주기적으로 확인한다. */
  start(intervalMs: number): void {
    this.timer = setInterval(() => void this.check(), intervalMs);
  }

  stop(): void {
    clearInterval(this.timer);
  }

  check(): Promise<MonitorStatus> {
    this.running ??= this.run().finally(() => { this.running = null; });
    return this.running;
  }

  private async run(): Promise<MonitorStatus> {
    const attempt = async <T>(org: OrgSlug, query: (peer: PeerView) => Promise<T>): Promise<T | null> => {
      try {
        return await query(this.peers[org]);
      } catch (error) {
        this.log(`Peer 확인 실패 ${org}: ${describe(error)}`);
        return null;
      }
    };
    const heights = await Promise.all(ORG_SLUGS.map(async (org) => (await attempt(org, (p) => p.chainInfo()))?.height ?? null));
    let blocks: (BlockInfo | null)[] = [null, null];
    let common: bigint | null = null;
    if (heights[0] !== null && heights[1] !== null) {
      const n = (heights[0] < heights[1] ? heights[0] : heights[1]) - 1n;
      common = n;
      blocks = await Promise.all(ORG_SLUGS.map((org) => attempt(org, (p) => p.block(n))));
    }
    // 블록까지 읽지 못했으면 비교할 수 없으므로 그 Peer도 DOWN으로 본다.
    const up = heights.map((h, i) => h !== null && (common === null || blocks[i] !== null));
    const peer = (i: number): PeerStatus => ({
      status: up[i] ? 'UP' : 'DOWN',
      height: heights[i] === null ? null : Number(heights[i]),
      headerHash: blocks[i]?.headerHash ?? null,
      commitHash: blocks[i]?.commitHash ?? null,
    });

    const now = performance.now();
    let status: LedgerStatus;
    if (!up[0] || !up[1]) {
      this.differentSince = null;
      status = 'UNAVAILABLE';
    } else {
      this.differentSince = heights[0] === heights[1] ? null : this.differentSince ?? now;
      if (blocks[0]!.headerHash !== blocks[1]!.headerHash || blocks[0]!.commitHash !== blocks[1]!.commitHash) status = 'DIVERGED';
      else if (this.differentSince === null) status = 'MATCHED';
      else status = now - this.differentSince >= this.stallSec * 1000 ? 'SYNC_STALLED' : 'SYNCING';
    }
    return {
      checkedAt: new Date().toISOString(),
      peers: { terminal: peer(0), carrier: peer(1) },
      ledger: {
        status,
        comparedBlock: status === 'UNAVAILABLE' ? null : Number(common),
        heightDifferenceSec: this.differentSince === null ? 0 : Math.floor((now - this.differentSince) / 1000),
      },
    };
  }
}
