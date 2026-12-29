import { useState } from 'react';
import { Activity, CircleHelp, Equal, EqualNot, ListChecks, RefreshCw, Server, TriangleAlert, X, type LucideIcon } from 'lucide-react';
import { Link } from 'react-router';
import type { LedgerStatus, MonitorStatus, OrgPortal, RequestsByOrg, RequestSummary } from './api';
import { inProgress, LEDGER, personName, RECONCILE, REQUEST } from './labels';
import { LedgerLookup } from './LedgerLookup';
import { useQuery } from './session';
import { Badge, Empty, Hash, Loading, Notice, PageTitle, parseRequestId, QueryError, Time } from './ui';

export function MonitorPage() {
  return <><PageTitle title="원장 상태" sub="양측 Peer에 각각 직접 물어 3초마다 비교합니다." /><LedgerStatusPanel /><RequestPanel /></>;
}

const ICONS: Record<LedgerStatus, LucideIcon> = { MATCHED: Equal, SYNCING: RefreshCw, SYNC_STALLED: TriangleAlert, DIVERGED: EqualNot, UNAVAILABLE: CircleHelp };

function LedgerStatusPanel() {
  const status = useQuery<MonitorStatus>('/monitor/status', 3_000);
  const { data } = status;
  // 확인하지 못했는데 이전의 MATCHED를 계속 보여주면 안 된다.
  if (status.error) return <Notice tone="bad"><strong>현재 상태를 확인할 수 없습니다.</strong> {status.error.message}</Notice>;
  if (!data) return <Loading text="원장 상태를 확인하고 있습니다." />;
  const { ledger, peers } = data;
  const [tone, title, description] = LEDGER[ledger.status];
  const Icon = ICONS[ledger.status];
  return (
    <section className="ledger" data-tone={tone} aria-label="원장 비교">
      <div className="verdict">
        <Icon aria-hidden />
        <div>
          <h2>{title} <Badge label={[ledger.status, tone]} /></h2>
          <p>{description}{ledger.heightDifferenceSec > 0 && ` 높이 차이가 ${ledger.heightDifferenceSec}초째 이어지고 있습니다.`}</p>
        </div>
      </div>
      <div className="columns">
        {(['terminal', 'carrier'] as const).map((org) => {
          const peer = peers[org];
          return (
            <div key={org} className="peer">
              <h3><Server aria-hidden />{org === 'terminal' ? '터미널' : '운송사'} <small>peer0.{org}</small> <Badge label={[peer.status, peer.status === 'UP' ? 'good' : 'bad']} /></h3>
              <p className="height">{peer.height ?? '-'}<small>블록 높이</small></p>
              <dl>
                <dt>블록 헤더 해시</dt><dd><Hash value={peer.headerHash} /></dd>
                <dt>COMMIT_HASH</dt><dd><Hash value={peer.commitHash} /></dd>
              </dl>
            </div>
          );
        })}
      </div>
      <p className="foot">
        {ledger.comparedBlock !== null && `${ledger.comparedBlock}번 블록을 비교했습니다. `}확인 시각 <Time iso={data.checkedAt} full />.
        {' '}COMMIT_HASH는 커밋할 때 계산된 값이므로, 이후 CouchDB를 직접 고친 경우는 찾아내지 못합니다.
      </p>
    </section>
  );
}

const unsettled = (r: RequestSummary) => inProgress(r.status) || r.status === 'UNKNOWN_EXPIRED';
const FILTERS = [
  ['전체', () => true], ['결과 대기', unsettled], ['실패', (r: RequestSummary) => !unsettled(r) && r.status !== 'COMMITTED'],
] as const satisfies readonly (readonly [string, (r: RequestSummary) => boolean])[];

function RequestPanel() {
  const requests = useQuery<RequestsByOrg>('/monitor/requests', 3_000);
  const [txId, setTxId] = useState<string | null>(null);
  const [filter, setFilter] = useState(0);
  const { data } = requests;
  const all = data && (['terminal', 'carrier'] as OrgPortal[])
    .flatMap((org) => data[org].items.map((r) => ({ org, ...r })))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const rows = all?.filter(FILTERS[filter][1]);
  return (
    <section className="card">
      <header className="split">
        <h2><Activity aria-hidden />요청 추적</h2>
        {all && <div className="tabs" role="group" aria-label="요청 거르기">{FILTERS.map(([label, test], i) => <button key={label} type="button" aria-pressed={filter === i} onClick={() => setFilter(i)}>{label} {all.filter(test).length}</button>)}</div>}
      </header>
      <p className="lead">양 조직이 받은 최근 요청입니다. 원장 조회는 결과만 보여주며, 요청 상태를 바로잡는 재확인은 각 포털에서 합니다.</p>
      <QueryError query={requests} />
      {!data && !requests.error && <Loading />}
      {data && (['terminal', 'carrier'] as const).filter((org) => !data[org].available).map((org) => (
        <Notice key={org} tone="warn">api-{org}에 연결할 수 없어 {org === 'terminal' ? '터미널' : '운송사'}의 요청은 표시하지 못했습니다.</Notice>
      ))}
      {txId && <div className="record"><button type="button" className="icon" aria-label="조회 닫기" onClick={() => setTxId(null)}><X aria-hidden /></button><LedgerLookup key={txId} txId={txId} /></div>}
      {rows && (rows.length ? (
        <div className="scroll limited">
          <table>
            <thead><tr><th>요청</th><th>보낸 사람</th><th>결과</th><th>거래 ID</th><th>보낸 시각</th><th><span className="hidden">작업</span></th></tr></thead>
            <tbody>
              {rows.map((r) => {
                const known = parseRequestId(r.requestId);
                return (
                  <tr key={`${r.ownerEnrollmentId}/${r.requestId}`}>
                    <td title={r.requestId}>{known ? <><strong>{known.action}</strong><small><Link to={`/monitor/handovers/${encodeURIComponent(known.handoverId)}`}>{known.handoverId}</Link></small></> : r.requestId}</td>
                    <td>{r.org === 'terminal' ? '터미널' : '운송사'}<small>{personName(r.ownerEnrollmentId)}</small></td>
                    <td><Badge label={REQUEST[r.status]} title={r.status} />
                      {r.errorCode && <small><code>{r.errorCode}</code></small>}
                      {RECONCILE[r.reconcileState] && <small>{RECONCILE[r.reconcileState]}{r.reconcileElapsedValidSec > 0 && ` · ${r.reconcileElapsedValidSec}초`}</small>}</td>
                    <td><Hash value={r.txId} /></td>
                    <td><Time iso={r.createdAt} /></td>
                    <td>{r.txId && <button type="button" onClick={() => setTxId(r.txId)}>원장 조회</button>}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : <Empty icon={ListChecks} title={filter ? '해당하는 요청이 없습니다.' : '받은 요청이 없습니다.'} />)}
    </section>
  );
}
