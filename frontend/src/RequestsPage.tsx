import { useState } from 'react';
import { History } from 'lucide-react';
import { Link } from 'react-router';
import { call, type ApiFailure, type RequestView } from './api';
import { LOOKUP } from './useWrite';
import { inProgress, RECONCILE, REQUEST } from './labels';
import { isExpired, usePortal, useQuery } from './session';
import { Badge, Empty, Hash, Loading, More, PageTitle, parseRequestId, QueryError, Time } from './ui';

export function RequestsPage() {
  const { portal, expire } = usePortal();
  const requests = useQuery<{ items: RequestView[] }>('/requests', 3_000);
  const [checked, setChecked] = useState<{ requestId: string; message: string } | null>(null);

  const reconcile = async (requestId: string) => {
    setChecked({ requestId, message: '확인 중…' });
    try {
      const { data } = await call<RequestView & { lookup: string }>(portal, 'POST', `/requests/${requestId}/reconcile`);
      setChecked({ requestId, message: LOOKUP[data.lookup] });
      requests.reload();
    } catch (e) {
      if (isExpired(e)) expire();
      else setChecked({ requestId, message: (e as ApiFailure).message });
    }
  };
  const items = requests.data?.items;
  return (
    <>
      <PageTitle title="처리 내역" sub="내가 보낸 최근 100건입니다. 결과가 늦어지는 건은 서버가 계속 확인하므로 다시 보내지 않아도 됩니다." />
      <QueryError query={requests} />
      {!items && !requests.error && <Loading />}
      {items?.length === 0 && <Empty icon={History} title="보낸 요청이 없습니다." />}
      {!!items?.length && (
        <ul className="card requests">
          {items.map((r) => {
            const known = parseRequestId(r.requestId);
            const unsettled = inProgress(r.status) || r.status === 'UNKNOWN_EXPIRED';
            return (
              <li key={r.requestId}>
                <div className="head"><strong>{known?.action ?? r.requestId}</strong><Badge label={REQUEST[r.status]} title={r.status} /><Time iso={r.createdAt} /></div>
                {known && <Link to={`/${portal}/handovers/${encodeURIComponent(known.handoverId)}`}>{known.handoverId}</Link>}
                {r.error && <p>{r.error.message}</p>}
                {r.txId && unsettled && <button type="button" onClick={() => reconcile(r.requestId)}>원장 재확인</button>}
                {checked?.requestId === r.requestId && <p role="status">{checked.message}</p>}
                <More summary="기술 정보">
                  <dl>
                    <dt>요청 번호</dt><dd><code>{r.requestId}</code></dd>
                    <dt>거래 ID</dt><dd><Hash value={r.txId} /></dd>
                    {r.error && <><dt>오류 코드</dt><dd><code>{r.error.code}</code></dd></>}
                    {RECONCILE[r.reconcileState] && <><dt>원장 확인</dt><dd>{RECONCILE[r.reconcileState]}{r.reconcileElapsedValidSec > 0 && ` · ${r.reconcileElapsedValidSec}초`}</dd></>}
                  </dl>
                </More>
              </li>
            );
          })}
        </ul>
      )}
    </>
  );
}
