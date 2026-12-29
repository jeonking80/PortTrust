import { useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router';
import { HANDOVER_STATUSES, type HandoverAsset } from '../../shared/src';
import { call, type ApiFailure, type HandoverPage } from './api';
import { HANDOVER } from './labels';
import { isExpired, usePortal, useQuery } from './session';
import { Badge, Notice, QueryError, Time } from './ui';

export function HandoverList() {
  const { portal } = usePortal();
  const [status, setStatus] = useState('');
  const [containerNo, setContainerNo] = useState('');
  const path = `/handovers?${new URLSearchParams(containerNo ? { containerNo } : { status })}`;
  return (
    <section>
      <h1>{portal === 'carrier' ? '내게 배정된 인계' : '인계 목록'}</h1>
      <div className="toolbar">
        <label>상태{' '}
          <select value={status} disabled={containerNo !== ''} onChange={(e) => setStatus(e.target.value)}>
            <option value="">전체</option>
            {HANDOVER_STATUSES.map((s) => <option key={s} value={s}>{HANDOVER[s][0]}</option>)}
          </select>
        </label>
        <Search label="컨테이너 번호" button="찾기" onSearch={(v) => setContainerNo(v.toUpperCase())} />
        {containerNo && <button type="button" onClick={() => setContainerNo('')}>{containerNo} 검색 해제</button>}
        <OpenById />
      </div>
      <Pages key={path} path={path} />
    </section>
  );
}

function Search({ label, button, onSearch }: { label: string; button: string; onSearch: (value: string) => void }) {
  const [value, setValue] = useState('');
  const onSubmit = (e: FormEvent) => { e.preventDefault(); if (value.trim()) onSearch(value.trim()); };
  return (
    <form onSubmit={onSubmit}>
      <input aria-label={label} placeholder={label} value={value} onChange={(e) => setValue(e.target.value)} />
      <button type="submit">{button}</button>
    </form>
  );
}

/** 목록에 없는 인계도 번호로 열 수 있다. 배정되지 않은 기사가 시도하면 원장이 거부하는 것을 확인할 때도 쓴다. */
function OpenById() {
  const { portal } = usePortal();
  const navigate = useNavigate();
  return <Search label="인계 번호" button="열기" onSearch={(id) => navigate(`/${portal}/handovers/${encodeURIComponent(id)}`)} />;
}

function Pages({ path }: { path: string }) {
  const { portal, expire } = usePortal();
  const first = useQuery<HandoverPage>(path, 5_000);
  const [more, setMore] = useState<HandoverPage | null>(null);
  const [error, setError] = useState<string | null>(null);
  const next = (more ?? first.data)?.nextBookmark;
  // 첫 쪽은 계속 갱신되므로 이어 받은 쪽과 겹칠 수 있다. 최신인 첫 쪽을 남긴다.
  const items = [...new Map([...(more?.items ?? []), ...(first.data?.items ?? [])].map((h) => [h.handoverId, h])).values()]
    .sort((a, b) => b.updatedTxProposalTime.localeCompare(a.updatedTxProposalTime));

  const loadMore = async () => {
    try {
      const { data } = await call<HandoverPage>(portal, 'GET', `${path}&bookmark=${encodeURIComponent(next!)}`);
      setMore({ items: [...(more?.items ?? []), ...data.items], nextBookmark: data.nextBookmark });
      setError(null);
    } catch (e) {
      if (isExpired(e)) expire();
      else setError((e as ApiFailure).message);
    }
  };
  return (
    <>
      <QueryError query={first} />
      {first.data && <HandoverTable items={items} />}
      {error && <Notice tone="bad">{error}</Notice>}
      {next && <button type="button" onClick={loadMore}>더 보기</button>}
    </>
  );
}

function HandoverTable({ items }: { items: HandoverAsset[] }) {
  const { portal } = usePortal();
  if (!items.length) return <p className="empty">해당하는 인계가 없습니다.</p>;
  return (
    <div className="scroll">
      <table>
        <thead><tr><th>인계 번호</th><th>상태</th><th>컨테이너</th><th>봉인번호</th><th>배정 기사</th><th>마지막 거래 제안 시각</th></tr></thead>
        <tbody>
          {items.map((h) => (
            <tr key={h.handoverId}>
              <td><Link to={`/${portal}/handovers/${encodeURIComponent(h.handoverId)}`}>{h.handoverId}</Link></td>
              <td><Badge label={HANDOVER[h.status]} /></td>
              <td>{h.containerNo}</td><td>{h.sealNo}</td><td>{h.assignedDriverId}</td>
              <td><Time iso={h.updatedTxProposalTime} /></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
