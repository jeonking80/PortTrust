// 양측 Peer의 원장을 API를 거치지 않고 직접 비교한다. scripts/verify-ledger-sync.sh로 실행한다.
// 판정은 api-monitor와 같은 코드로 하고, 추가로 0번 블록부터 공통 높이까지 모든 블록을 대조한다.
// 종료 코드: 0 = MATCHED이고 모든 블록 일치, 1 = 그 밖의 모든 경우
import path from 'node:path';
import { LedgerMonitor } from '../backend/src/monitor';
import { openFabric } from '../tests/support/fabric';

const WAIT_MS = 30_000;

async function main(): Promise<boolean> {
  const fabric = openFabric(path.resolve(process.env.PORTTRUST_ROOT!));
  try {
    const ledgers = { terminal: fabric.ledger('terminal', 'auditor_01'), carrier: fabric.ledger('carrier', 'auditor_01') };
    const monitor = new LedgerMonitor(ledgers, 30, (message) => console.error(message));
    let status = await monitor.check();
    // 거래가 진행 중이면 잠깐 높이가 다를 수 있다. 그 밖의 판정은 기다려도 바뀌지 않으므로 바로 보고한다.
    for (const end = Date.now() + WAIT_MS; status.ledger.status === 'SYNCING' && Date.now() < end; status = await monitor.check()) {
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
    for (const [org, peer] of Object.entries(status.peers)) {
      console.log(`peer0.${org.padEnd(8)} ${peer.status.padEnd(4)} 높이 ${peer.height ?? '-'}`);
      console.log(`  블록 헤더 해시 ${peer.headerHash ?? '-'}\n  COMMIT_HASH    ${peer.commitHash ?? '-'}`);
    }
    const { status: verdict, comparedBlock } = status.ledger;
    console.log(`판정: ${verdict}${comparedBlock === null ? '' : ` (${comparedBlock}번 블록 비교)`}`);
    if (comparedBlock === null) return false;

    const different: number[] = [];
    for (let n = 0; n <= comparedBlock; n++) {
      const [a, b] = await Promise.all([ledgers.terminal.block(BigInt(n)), ledgers.carrier.block(BigInt(n))]);
      if (a.headerHash !== b.headerHash || a.commitHash !== b.commitHash) different.push(n);
    }
    console.log(`전체 대조: 0~${comparedBlock}번 블록 ${comparedBlock + 1}개 중 ${different.length ? `불일치 ${different.join(', ')}` : '불일치 없음'}`);
    return verdict === 'MATCHED' && different.length === 0;
  } finally {
    fabric.close();
  }
}

main().then((matched) => { process.exitCode = matched ? 0 : 1; }, (error) => { console.error(error); process.exitCode = 1; });
