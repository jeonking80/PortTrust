import { useState } from 'react';
import type { MonitorStatus, OrgPortal, RequestsByOrg } from './api';
import { HandoverList } from './HandoverList';
import { LEDGER, RECONCILE, REQUEST } from './labels';
import { LedgerLookup } from './LedgerLookup';
import { useQuery } from './session';
import { Badge, Hash, Notice, QueryError, RequestId, Time } from './ui';

export function MonitorPage() {
  return <><LedgerStatusPanel /><RequestPanel /><HandoverList /></>;
}

function LedgerStatusPanel() {
  const status = useQuery<MonitorStatus>('/monitor/status', 3_000);
  const { data } = status;
  // 확인하지 못했는데 이전의 MATCHED를 계속 보여주면 안 된다.
  if (status.error) return <section className="card"><h1>원장 상태</h1><Notice tone="bad">현재 상태를 확인할 수 없습니다. {status.error.message}</Notice></section>;
  if (!data) return <section className="card"><h1>원장 상태</h1><p role="status">확인 중…</p></section>;
  const { ledger, peers } = data;
  const [tone, description] = LEDGER[ledger.status];
  return (
    <section className="card">
      <h1>원장 상태 <Badge label={[ledger.status, tone]} /></h1>
      <p>{description}{ledger.heightDifferenceSec > 0 && ` 높이 차이가 ${ledger.heightDifferenceSec}초째 이어지고 있습니다.`}</p>
      <div className="columns">
        {(['terminal', 'carrier'] as const).map((org) => {
          const peer = peers[org];
          return (
            <div key={org}>
              <h2>peer0.{org} <Badge label={[peer.status, peer.status === 'UP' ? 'good' : 'bad']} /></h2>
              <dl>
                <dt>블록 높이</dt><dd>{peer.height ?? '-'}</dd>
                <dt>블록 헤더 해시</dt><dd><Hash value={peer.headerHash} /></dd>
                <dt>COMMIT_HASH</dt><dd><Hash value={peer.commitHash} /></dd>
              </dl>
            </div>
          );
        })}
      </div>
      <p><small>
        {ledger.comparedBlock !== null && `${ledger.comparedBlock}번 블록을 비교했습니다. `}확인 시각 <Time iso={data.checkedAt} />.
        {' '}COMMIT_HASH는 커밋할 때 계산된 값이므로, 이후 CouchDB를 직접 고친 경우는 찾아내지 못합니다.
      </small></p>
    </section>
  );
}

function RequestPanel() {
  const requests = useQuery<RequestsByOrg>('/monitor/requests', 3_000);
  const [txId, setTxId] = useState<string | null>(null);
  const { data } = requests;
  const rows = data && (['terminal', 'carrier'] as OrgPortal[])
    .flatMap((org) => data[org].items.map((r) => ({ org, ...r })))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  return (
    <section className="card">
      <h1>요청 추적</h1>
      <p>양 조직 API가 받은 최근 요청입니다. 원장 조회는 결과만 보여주며, 요청 상태를 바로잡는 재확인은 각 조직 포털에서 합니다.</p>
      <QueryError query={requests} />
      {data && (['terminal', 'carrier'] as const).filter((org) => !data[org].available).map((org) => (
        <Notice key={org} tone="warn">api-{org}에 연결할 수 없어 이 조직의 요청은 표시하지 못했습니다.</Notice>
      ))}
      {txId && <div className="record"><button type="button" onClick={() => setTxId(null)}>조회 닫기</button><LedgerLookup key={txId} txId={txId} /></div>}
      {rows && (rows.length ? (
        <div className="scroll limited">
          <table>
            <thead><tr><th>조직</th><th>계정</th><th>요청 번호</th><th>상태</th><th>거래 ID</th><th>원장 확인</th><th>보낸 시각</th><th></th></tr></thead>
            <tbody>
              {rows.map((r) => (
                <tr key={`${r.ownerEnrollmentId}/${r.requestId}`}>
                  <td>{r.org === 'terminal' ? '터미널' : '운송사'}</td><td>{r.ownerEnrollmentId}</td><td className="wrap"><RequestId value={r.requestId} /></td>
                  <td><Badge label={REQUEST[r.status]} title={r.status} />{r.errorCode && <div><small><code>{r.errorCode}</code></small></div>}</td>
                  <td><Hash value={r.txId} /></td>
                  <td>{RECONCILE[r.reconcileState]}{r.reconcileElapsedValidSec > 0 && ` · ${r.reconcileElapsedValidSec}초`}</td>
                  <td><Time iso={r.createdAt} /></td>
                  <td>{r.txId && <button type="button" onClick={() => setTxId(r.txId)}>원장 조회</button>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : <p className="empty">받은 요청이 없습니다.</p>)}
    </section>
  );
}
