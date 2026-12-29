import { useState } from 'react';
import { call, type ApiFailure, type RequestView } from './api';
import { LOOKUP } from './useWrite';
import { inProgress, RECONCILE, REQUEST } from './labels';
import { isExpired, usePortal, useQuery } from './session';
import { Badge, Hash, QueryError, RequestId, Time } from './ui';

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
    <section>
      <h1>내 요청</h1>
      <p>최근 100건입니다. 결과가 확정되지 않은 요청은 서버가 원장에서 계속 확인하며, 거래를 다시 제출하지는 않습니다.</p>
      <QueryError query={requests} />
      {items?.length === 0 && <p className="empty">보낸 요청이 없습니다.</p>}
      {!!items?.length && (
        <div className="scroll">
          <table>
            <thead><tr><th>요청 번호</th><th>결과</th><th>거래 ID</th><th>원장 확인</th><th>보낸 시각</th></tr></thead>
            <tbody>
              {items.map((r) => (
                <tr key={r.requestId}>
                  <td className="wrap"><RequestId value={r.requestId} /></td>
                  <td><Badge label={REQUEST[r.status]} />{r.error && <div><small>{r.error.message} <code>{r.error.code}</code></small></div>}</td>
                  <td><Hash value={r.txId} /></td>
                  <td>
                    {RECONCILE[r.reconcileState]}{r.reconcileElapsedValidSec > 0 && ` · ${r.reconcileElapsedValidSec}초`}
                    {r.txId && (inProgress(r.status) || r.status === 'UNKNOWN_EXPIRED') && (
                      <> <button type="button" onClick={() => reconcile(r.requestId)}>원장 재확인</button></>
                    )}
                    {checked?.requestId === r.requestId && <div role="status"><small>{checked.message}</small></div>}
                  </td>
                  <td><Time iso={r.createdAt} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
