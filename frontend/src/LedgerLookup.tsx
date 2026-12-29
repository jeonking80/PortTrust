import { RefreshCw } from 'lucide-react';
import type { LedgerTransaction, TransactionLookup } from './api';
import { orgName, validationName } from './labels';
import { useQuery } from './session';
import { Badge, Hash, Loading, QueryError } from './ui';

/** 거래 하나를 양측 Peer에 각각 물어본 결과. 조회만 하며 요청 상태는 바꾸지 않는다. */
export function LedgerLookup({ txId }: { txId: string }) {
  const query = useQuery<TransactionLookup>(`/ledger/transactions/${txId}`);
  return (
    <div className="lookup">
      <p className="tx">거래 ID <Hash value={txId} /><button type="button" onClick={query.reload}><RefreshCw aria-hidden />다시 조회</button></p>
      <QueryError query={query} />
      {!query.data && !query.error && <Loading text="양측 Peer에 묻고 있습니다." />}
      {query.data && (
        <div className="columns">
          <Peer name="peer0.terminal" tx={query.data.terminal} />
          <Peer name="peer0.carrier" tx={query.data.carrier} />
        </div>
      )}
    </div>
  );
}

function Peer({ name, tx }: { name: string; tx: LedgerTransaction }) {
  if (tx.result !== 'FOUND') {
    return <div className="peer"><h3>{name} <Badge label={tx.result === 'NOT_FOUND' ? ['거래 없음', 'warn'] : ['Peer 확인 불가', 'bad']} /></h3></div>;
  }
  return (
    <div className="peer">
      <h3>{name} <Badge label={tx.validationCode === 0 ? ['유효', 'good'] : ['무효', 'bad']} /></h3>
      <dl>
        <dt>보증 기관 (Endorsing MSPs)</dt><dd>{tx.endorsingMsps.map((m) => `${orgName(m)}(${m})`).join(', ')}</dd>
        <dt>블록 번호</dt><dd>{tx.blockNumber}</dd>
        <dt>검증 코드</dt><dd>{tx.validationCode} ({validationName(tx.validationCode)})</dd>
        <dt>블록 헤더 해시</dt><dd><Hash value={tx.headerHash} /></dd>
        <dt>COMMIT_HASH</dt><dd><Hash value={tx.commitHash} /></dd>
      </dl>
    </div>
  );
}
