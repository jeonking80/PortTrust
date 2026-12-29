// 인계 목록. 조직 포털에서는 내가 할 일을 가장 먼저 보여준다.
import { useCallback, useState, type FormEvent } from 'react';
import { ArrowRight, CircleCheckBig, Clock, Inbox, PackagePlus, Search } from 'lucide-react';
import { Link, useNavigate } from 'react-router';
import { type HandoverAsset, type HandoverStatus } from '../../shared/src';
import { call, type ApiFailure, type HandoverPage } from './api';
import { formatContainer, HANDOVER, personName } from './labels';
import { nextStep, normalizeContainerNo } from './rules';
import { isExpired, useLoad, usePortal } from './session';
import { Badge, Empty, Loading, Notice, PageTitle, QueryError, Steps, Time } from './ui';

type Tab = 'active' | 'done' | 'cancelled' | 'all';
const TABS: Record<Tab, { label: string; statuses: readonly (HandoverStatus | '')[] }> = {
  active: { label: '진행 중', statuses: ['REGISTERED', 'CARRIER_CHECKED', 'PARTIALLY_APPROVED', 'DISPUTED'] },
  done: { label: '완료', statuses: ['HANDED_OVER'] },
  cancelled: { label: '취소', statuses: ['CANCELLED'] },
  all: { label: '전체', statuses: [''] },
};

export function HandoverList() {
  const { portal } = usePortal();
  const [tab, setTab] = useState<Tab>('active');
  const [containerNo, setContainerNo] = useState('');
  const paths = containerNo
    ? [`/handovers?${new URLSearchParams({ containerNo })}`]
    : TABS[tab].statuses.map((status) => `/handovers?${new URLSearchParams({ status })}`);
  return (
    <>
      <PageTitle title={{ terminal: '인계 업무', carrier: '내 배정', monitor: '인계 조회' }[portal]}
        action={portal === 'terminal' && <Link className="button primary" to="/terminal/new"><PackagePlus aria-hidden />반출 등록</Link>} />
      <div className="filters">
        <SearchBox onContainer={setContainerNo} />
        {containerNo ? (
          <p>컨테이너 <strong>{formatContainer(containerNo)}</strong> 검색 결과 <button type="button" className="link" onClick={() => setContainerNo('')}>검색 해제</button></p>
        ) : (
          <div className="tabs" role="group" aria-label="상태별 보기">
            {(Object.keys(TABS) as Tab[]).map((t) => <button key={t} type="button" aria-pressed={tab === t} onClick={() => setTab(t)}>{TABS[t].label}</button>)}
          </div>
        )}
      </div>
      <Pages key={paths.join()} paths={paths} grouped={portal !== 'monitor' && !containerNo && tab === 'active'} />
    </>
  );
}

/** 컨테이너 번호면 목록에서 찾고, 그 밖의 값은 인계 번호로 보고 바로 연다. 목록에 없는(배정되지 않은) 인계도 열 수 있다. */
function SearchBox({ onContainer }: { onContainer: (containerNo: string) => void }) {
  const { portal } = usePortal();
  const navigate = useNavigate();
  const [value, setValue] = useState('');
  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    const container = normalizeContainerNo(value);
    if (!container) onContainer('');
    else if (/^[A-Z]{4}\d{7}$/.test(container)) onContainer(container);
    else navigate(`/${portal}/handovers/${encodeURIComponent(value.trim())}`);
  };
  return (
    <form className="search" role="search" onSubmit={onSubmit}>
      <Search aria-hidden />
      <input type="search" aria-label="컨테이너 번호 또는 인계 번호" placeholder="컨테이너 번호 또는 인계 번호" value={value} onChange={(e) => setValue(e.target.value)} />
      <button type="submit">찾기</button>
    </form>
  );
}

const latestFirst = (items: HandoverAsset[]) =>
  [...new Map(items.map((h) => [h.handoverId, h])).values()].sort((a, b) => b.updatedTxProposalTime.localeCompare(a.updatedTxProposalTime));

/** 상태별 조회 결과를 하나의 목록으로 합친다. */
function Pages({ paths, grouped }: { paths: string[]; grouped: boolean }) {
  const { portal, expire } = usePortal();
  const key = paths.join();
  const load = useCallback(async (signal: AbortSignal) => ({
    data: await Promise.all(key.split(',').map(async (path) => (await call<HandoverPage>(portal, 'GET', path, { signal })).data)), peer: null,
  }), [portal, key]);
  const first = useLoad<HandoverPage[]>(key, load, 5_000);
  const [more, setMore] = useState<Record<string, HandoverPage>>({});
  const [error, setError] = useState<string | null>(null);
  const next = paths.flatMap((path, i) => {
    const bookmark = (more[path] ?? first.data?.[i])?.nextBookmark;
    return bookmark ? [{ path, bookmark }] : [];
  });
  // 첫 쪽은 계속 갱신되므로 이어 받은 쪽과 겹칠 수 있다. 뒤에 둔 첫 쪽의 최신 값이 남는다.
  const items = latestFirst([...Object.values(more).flatMap((p) => p.items), ...(first.data ?? []).flatMap((p) => p.items)]);

  const loadMore = async () => {
    try {
      const pages = await Promise.all(next.map(async ({ path, bookmark }) =>
        [path, (await call<HandoverPage>(portal, 'GET', `${path}&bookmark=${encodeURIComponent(bookmark)}`)).data] as const));
      setMore((m) => ({ ...m, ...Object.fromEntries(pages.map(([path, p]) => [path, { ...p, items: [...(m[path]?.items ?? []), ...p.items] }])) }));
      setError(null);
    } catch (e) {
      if (isExpired(e)) expire();
      else setError((e as ApiFailure).message);
    }
  };
  if (!first.data) return first.error ? <QueryError query={first} /> : <Loading />;
  return (
    <>
      <QueryError query={first} />
      {grouped ? <WorkGroups items={items} more={next.length > 0} /> : <Rows items={items} />}
      {error && <Notice tone="bad">{error}</Notice>}
      {next.length > 0 && <button type="button" className="wide" onClick={loadMore}>더 보기</button>}
    </>
  );
}

/** 할 일, 협의 중, 상대를 기다리는 일로 나눈다. more면 아직 불러오지 않은 건이 있어 건수를 확정하지 않는다. */
function WorkGroups({ items, more }: { items: HandoverAsset[]; more: boolean }) {
  const { portal } = usePortal();
  const of = (...turns: string[]) => items.filter((h) => turns.includes(nextStep(portal, h, null).turn));
  const groups = [['내가 할 일', of('me')], ['이의 제기 중', of('talk')], ['상대방을 기다리는 중', of('other', 'done')]] as const;
  return (
    <>
      {groups.map(([title, list], i) => (i === 0 || list.length > 0) && (
        <section key={title} className="group" aria-label={title}>
          <h2>{title} <span className="count" data-strong={(i === 0 && list.length > 0) || undefined}>{list.length}{more && '+'}</span></h2>
          {list.length ? <Rows items={list} /> : <div className="clear"><CircleCheckBig aria-hidden /><p><strong>지금 할 일이 없습니다.</strong> 새로 할 일이 생기면 여기에 자동으로 나타납니다.</p></div>}
        </section>
      ))}
    </>
  );
}

function Rows({ items }: { items: HandoverAsset[] }) {
  const { portal } = usePortal();
  if (!items.length) return <Empty icon={Inbox} title="해당하는 인계가 없습니다." />;
  return (
    <ul className="rows">
      {items.map((h) => {
        const step = nextStep(portal, h, null);
        const mine = portal !== 'monitor' && (step.turn === 'me' || (step.turn === 'talk' && !h.activeCorrectionId));
        return (
          <li key={h.handoverId}>
            <Link to={`/${portal}/handovers/${encodeURIComponent(h.handoverId)}`}>
              <span className="what"><strong>{formatContainer(h.containerNo)}</strong><small>{h.handoverId}</small></span>
              <span className="state"><Badge label={HANDOVER[h.status]} /><Steps handover={h} compact /></span>
              <span className="meta"><span>봉인 {h.sealNo}</span><span>{personName(h.assignedDriverId)}</span></span>
              <span className="when"><Time iso={h.updatedTxProposalTime} /></span>
              <span className="go" data-mine={mine || undefined}>{mine ? step.short : <>{step.turn === 'done' ? '보기' : <><Clock aria-hidden />{step.short}</>}</>}<ArrowRight aria-hidden /></span>
            </Link>
          </li>
        );
      })}
    </ul>
  );
}
