// 인계 한 건: 지금 할 일, 양측 확인 비교(원본과 합의 정정값), 업무 승인, 사진, 이력. 관제에는 작업 대신 거래의 기술 검증이 나온다.
import { useMemo, useState } from 'react';
import { ArrowLeft, Circle, CircleCheck, TriangleAlert } from 'lucide-react';
import { Link, useLocation, useParams } from 'react-router';
import { payloadHash, type CorrectionRecord, type DisputeRecord } from '../../shared/src';
import { Actions } from './Actions';
import type { HandoverView, HistoryEntry } from './api';
import { Evidences } from './Evidences';
import { CORRECTION, formatContainer, HANDOVER, orgName, personName, RESOLUTION } from './labels';
import { LedgerLookup } from './LedgerLookup';
import { compare, displayValue, FIELDS, nextStep, valueAt, type Cell } from './rules';
import { usePortal, useQuery } from './session';
import { buildTimeline } from './timeline';
import { Badge, Hash, Loading, More, Notice, PageTitle, QueryError, Steps, Time } from './ui';

const REFRESH_MS = 5_000;

export function HandoverPage() {
  const { handoverId } = useParams();
  return <Handover key={handoverId} handoverId={handoverId!} />;
}

function Handover({ handoverId }: { handoverId: string }) {
  const { portal } = usePortal();
  const registered = (useLocation().state as { registered?: boolean } | null)?.registered;
  const base = `/handovers/${encodeURIComponent(handoverId)}`;
  const handover = useQuery<HandoverView>(base, REFRESH_MS);
  const history = useQuery<HistoryEntry[]>(`${base}/history`, REFRESH_MS);
  const disputes = useQuery<DisputeRecord[]>(`${base}/disputes`, REFRESH_MS);
  const corrections = useQuery<CorrectionRecord[]>(`${base}/corrections`, REFRESH_MS);
  const reload = () => [handover, history, disputes, corrections].forEach((q) => q.reload());

  const back = <Link className="back" to={portal === 'monitor' ? '/monitor/handovers' : `/${portal}`}><ArrowLeft aria-hidden />목록</Link>;
  const h = handover.data;
  if (!h) return <>{back}{handover.error ? <><PageTitle title={handoverId} /><QueryError query={handover} /></> : <Loading />}</>;
  const find = (id: string | null) => corrections.data?.find((c) => c.correctionId === id) ?? null;
  const latest = history.data?.[0];
  return (
    <article>
      {back}
      <PageTitle title={formatContainer(h.containerNo)} sub={h.handoverId}>{formatContainer(h.containerNo)} <Badge label={HANDOVER[h.status]} /></PageTitle>
      <Steps handover={h} />
      <QueryError query={handover} />
      {registered && h.status === 'REGISTERED' && <Notice tone="good"><strong>반출을 등록했습니다.</strong> {personName(h.assignedDriverId)}의 배정 목록에 나타납니다.</Notice>}
      {h.supersedesHandoverId && <Notice tone="info">취소된 <HandoverLink id={h.supersedesHandoverId} />을(를) 다시 등록한 건입니다.</Notice>}
      {h.supersededByHandoverId && <Notice tone="info"><HandoverLink id={h.supersededByHandoverId} />(으)로 다시 등록되었습니다.</Notice>}
      {h.cancelReason && <Notice tone="neutral">취소 사유: {h.cancelReason.replace(/^CANCEL_BY_AGREEMENT: /, '양측 합의, ')}</Notice>}
      <div className="detail">
        <aside>
          {portal !== 'monitor' ? <Actions org={portal} handover={h} disputes={disputes.data ?? []} active={find(h.activeCorrectionId)} onCommitted={reload} /> : (
            <section className="card todo" data-turn="other" aria-label="현재 상황"><header><h2>{nextStep(portal, h, null).title}</h2><p>{nextStep(portal, h, null).detail}</p></header></section>
          )}
          <Approvals handover={h} />
        </aside>
        <div>
          <Contents handover={h} resolved={find(h.resolvedCorrectionId)} />
          <Evidences handover={h} disputes={disputes.data ?? []} />
          {[disputes, corrections, history].map((q, i) => <QueryError key={i} query={q} />)}
          {!!corrections.data?.length && <Corrections handover={h} items={corrections.data} />}
          {portal === 'monitor' && latest && (
            <section className="card">
              <h2>기술 검증 (Fabric)</h2>
              <p className="lead">마지막 거래를 양측 Peer에서 각각 조회한 결과입니다. Peer의 보증은 실행 결과가 유효하다는 서명이며, 담당자의 업무 승인과는 다릅니다.</p>
              <LedgerLookup key={latest.txId} txId={latest.txId} />
              {handover.peer && <p className="lead">이 화면의 내용은 {handover.peer}에서 읽었습니다.</p>}
            </section>
          )}
          {history.data && disputes.data && corrections.data && <Timeline events={buildTimeline(history.data, disputes.data, corrections.data)} />}
        </div>
      </div>
    </article>
  );
}

function HandoverLink({ id }: { id: string }) {
  const { portal } = usePortal();
  return <Link to={`/${portal}/handovers/${encodeURIComponent(id)}`}>{id}</Link>;
}

/** 원본 값. 합의한 정정값이 있으면 원본을 남겨 둔 채 아래에 함께 보여준다. */
function Value({ cell: { key, text, tone, agreed } }: { cell: Cell }) {
  const show = (v: string) => (key.endsWith('DriverId') ? personName(v) : key.endsWith('Msp') ? orgName(v) : v);
  const original = key === 'containerNo' ? formatContainer(text) : show(text);
  return (
    <span className="value" data-tone={tone ?? undefined}>
      {agreed === null ? original : <><s aria-label={`원본 ${original}`}>{original}</s><ins><small>합의 정정값</small> {show(agreed)}</ins></>}
    </span>
  );
}

function Contents({ handover: h, resolved }: { handover: HandoverView; resolved: CorrectionRecord | null }) {
  const { facts, rows, others } = compare(h, resolved);
  const corrected = resolved?.status === 'CORRECTION_ACCEPTED' && Object.keys(resolved.proposedChanges.adjustedFields).length > 0;
  return (
    <section className="card">
      <h2>인계 내용</h2>
      {corrected && <Notice tone="info">원본은 바뀌지 않습니다. 양측이 {resolved.seq}차 정정에서 합의한 값을 함께 표시합니다.</Notice>}
      <dl className="facts">{facts.map(({ label, ...cell }) => <div key={cell.key}><dt>{label.replace(/^운송사 확인 · /, '')}</dt><dd><Value cell={cell} /></dd></div>)}</dl>
      <table className="compare">
        <thead><tr><th scope="col">확인 항목</th><th scope="col">터미널</th><th scope="col">운송사</th></tr></thead>
        <tbody>
          {rows.map(({ label, terminal, carrier, differs }) => (
            <tr key={label} data-differs={differs || undefined}>
              <th scope="row">{label}</th>
              <td>{terminal ? <Value cell={terminal} /> : <span className="none">해당 없음</span>}</td>
              <td>{!carrier ? <span className="none">해당 없음</span> : h.carrierCheck || carrier.agreed !== null ? <Value cell={carrier} /> : <span className="none">확인 전</span>}
                {differs && <small className="differs"><TriangleAlert aria-hidden />터미널과 다름</small>}</td>
            </tr>
          ))}
          <tr>
            <th scope="row">현장 신고 시각</th>
            {[h.terminalCheck, h.carrierCheck].map((check, i) => <td key={i}>{!check ? <span className="none">확인 전</span> : check.reportedAt ? <Time iso={check.reportedAt} /> : <span className="none">신고하지 않음</span>}</td>)}
          </tr>
          {others.map(({ label, ...cell }) => <tr key={cell.key}><th scope="row">{label}</th><td colSpan={2}><Value cell={cell} /></td></tr>)}
        </tbody>
      </table>
      <PayloadHash handover={h} />
    </section>
  );
}

/** 화면에 보이는 내용으로 해시를 직접 계산해 원장이 알려준 값과 대조한다(기획서 2.3 C). */
function PayloadHash({ handover }: { handover: HandoverView }) {
  const matched = useMemo(() => payloadHash(handover) === handover.currentPayloadHash, [handover]);
  return (
    <p className="proof">
      <Badge label={matched ? ['원장 기록과 일치', 'good'] : ['원장 기록과 불일치', 'bad']} />{' '}
      {handover.payloadFrozen && <Badge label={['첫 승인으로 고정됨', 'info']} />}
      <small>승인 대상 해시 <Hash value={handover.currentPayloadHash} /></small>
    </p>
  );
}

function Approvals({ handover: h }: { handover: HandoverView }) {
  const { portal } = usePortal();
  return (
    <section className="card approvals">
      <h2>업무 승인</h2>
      <ul>
        {(['terminal', 'carrier'] as const).map((org) => {
          const a = h.approvals[org];
          return (
            <li key={org} data-done={!!a || undefined}>
              {a ? <CircleCheck aria-hidden /> : <Circle aria-hidden />}
              <div>
                <p><strong>{org === 'terminal' ? '터미널' : '운송사'}</strong> <Badge label={a ? ['승인함', 'good'] : ['승인 전', 'neutral']} /></p>
                {a && (
                  <>
                    <small>{personName(a.enrollmentId)} · <Time iso={a.txProposalTime} /></small>
                    <More summary="승인 기록" open={portal === 'monitor'}>
                      <dl>
                        <dt>승인자</dt><dd>{a.enrollmentId}</dd>
                        <dt>승인한 해시</dt><dd><Hash value={a.approvedPayloadHash} /></dd>
                        <dt>거래 제안 시각</dt><dd><Time iso={a.txProposalTime} full /></dd>
                        <dt>거래 ID</dt><dd><Hash value={a.txId} /></dd>
                      </dl>
                    </More>
                  </>
                )}
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function Corrections({ handover: h, items }: { handover: HandoverView; items: CorrectionRecord[] }) {
  return (
    <section className="card">
      <h2>정정 기록</h2>
      {items.map((c) => (
        <div key={c.correctionId} className="record">
          <h3>{c.seq}차 정정안 <Badge label={CORRECTION[c.status]} /></h3>
          <p>{c.proposedChanges.summary}</p>
          <dl>
            <dt>해결 방법</dt><dd>{RESOLUTION[c.resolutionType]}</dd>
            {Object.entries(c.proposedChanges.adjustedFields).map(([key, value]) => {
              const field = FIELDS.find((f) => f.key === key);
              return [<dt key={key}>{field?.label ?? key}</dt>, <dd key={`${key}/v`}>{displayValue(field, valueAt(h, key))} → <strong>{displayValue(field, value)}</strong></dd>];
            })}
            <dt>제안</dt><dd>{orgName(c.proposedBy.orgMsp)} · {personName(c.proposedBy.enrollmentId)}</dd>
            {c.evidenceHash && <><dt>근거 증빙</dt><dd><Hash value={c.evidenceHash} /></dd></>}
          </dl>
        </div>
      ))}
    </section>
  );
}

function Timeline({ events }: { events: ReturnType<typeof buildTimeline> }) {
  return (
    <section className="card">
      <h2>이력</h2>
      <ol className="timeline">
        {events.map((e) => (
          <li key={e.txId} data-tone={HANDOVER[e.status][1]}>
            <h3>{e.title}</h3>
            <p>{[orgName(e.orgMsp), e.enrollmentId && personName(e.enrollmentId)].filter(Boolean).join(' · ')} · <Time iso={e.txProposalTime} /></p>
            {e.details.map((d) => <p key={d} className="quote">{d}</p>)}
            <Record event={e} />
          </li>
        ))}
      </ol>
    </section>
  );
}

/** 거래 기록. 관제에서는 펼친 거래만 원장에 묻는다. */
function Record({ event: e }: { event: ReturnType<typeof buildTimeline>[number] }) {
  const { portal } = usePortal();
  const [open, setOpen] = useState(false);
  return (
    <More summary={portal === 'monitor' ? '원장 조회' : '기록 정보'} onOpen={setOpen}>
      <dl>
        <dt>거래 제안 시각</dt><dd><Time iso={e.txProposalTime} full /></dd>
        {e.reportedAt !== undefined && <><dt>현장 신고 시각</dt><dd>{e.reportedAt ? <Time iso={e.reportedAt} full /> : '신고하지 않음'}</dd></>}
        <dt>거래 ID</dt><dd><Hash value={e.txId} /></dd>
        <dt>처리 뒤 상태</dt><dd>{HANDOVER[e.status][0]}</dd>
      </dl>
      {portal === 'monitor' && open && <LedgerLookup txId={e.txId} />}
    </More>
  );
}
