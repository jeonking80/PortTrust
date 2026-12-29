// 인계 한 건: 내용(원본과 합의 정정값), 업무 승인, 증빙, 이력. 조직 포털에는 작업이, 관제에는 거래의 기술 검증이 함께 나온다.
import { useMemo, useState } from 'react';
import { Link, useParams } from 'react-router';
import { payloadHash, type CorrectionRecord, type DisputeRecord } from '../../shared/src';
import { Actions } from './Actions';
import { call, type ApiFailure, type EvidenceVerification, type HandoverView, type HistoryEntry } from './api';
import { CORRECTION, EVIDENCE, formatTime, HANDOVER, orgName, RESOLUTION, STAGE } from './labels';
import { LedgerLookup } from './LedgerLookup';
import { displayValue, FIELDS, fieldRows } from './rules';
import { isExpired, usePortal, useQuery } from './session';
import { buildTimeline } from './timeline';
import { Badge, Hash, Notice, QueryError, Time } from './ui';

const REFRESH_MS = 5_000;

export function HandoverPage() {
  const { handoverId } = useParams();
  return <Handover key={handoverId} handoverId={handoverId!} />;
}

function Handover({ handoverId }: { handoverId: string }) {
  const { portal } = usePortal();
  const base = `/handovers/${encodeURIComponent(handoverId)}`;
  const handover = useQuery<HandoverView>(base, REFRESH_MS);
  const history = useQuery<HistoryEntry[]>(`${base}/history`, REFRESH_MS);
  const disputes = useQuery<DisputeRecord[]>(`${base}/disputes`, REFRESH_MS);
  const corrections = useQuery<CorrectionRecord[]>(`${base}/corrections`, REFRESH_MS);
  const reload = () => [handover, history, disputes, corrections].forEach((q) => q.reload());

  const h = handover.data;
  if (!h) return handover.error ? <><h1>{handoverId}</h1><QueryError query={handover} /></> : <p role="status">불러오는 중…</p>;
  const find = (id: string | null) => corrections.data?.find((c) => c.correctionId === id) ?? null;
  const latest = history.data?.[0];
  return (
    <article>
      <h1>{h.handoverId} <Badge label={HANDOVER[h.status]} /></h1>
      <QueryError query={handover} />
      {handover.peer && <p><small>{handover.peer}에서 읽은 내용입니다.</small></p>}
      {h.supersedesHandoverId && <p>취소된 <HandoverLink id={h.supersedesHandoverId} />을(를) 다시 등록한 건입니다.</p>}
      {h.supersededByHandoverId && <p><HandoverLink id={h.supersededByHandoverId} />(으)로 다시 등록되었습니다.</p>}
      {h.cancelReason && <p>취소 사유: {h.cancelReason}</p>}

      {portal !== 'monitor' && <Actions org={portal} handover={h} disputes={disputes.data ?? []} active={find(h.activeCorrectionId)} onCommitted={reload} />}
      <Contents handover={h} resolved={find(h.resolvedCorrectionId)} />
      <Approvals handover={h} />
      {portal === 'monitor' && latest && (
        <section className="card">
          <h2>기술 검증 (Fabric)</h2>
          <p>마지막 거래를 양측 Peer에서 각각 조회한 결과입니다. Peer의 보증은 실행 결과가 유효하다는 서명이며, 위의 업무 승인과는 다릅니다.</p>
          <LedgerLookup key={latest.txId} txId={latest.txId} />
        </section>
      )}
      <Evidences handover={h} disputes={disputes.data ?? []} />
      {[disputes, corrections, history].map((q, i) => <QueryError key={i} query={q} />)}
      {!!corrections.data?.length && <Corrections items={corrections.data} />}
      {history.data && disputes.data && corrections.data && (
        <Timeline events={buildTimeline(history.data, disputes.data, corrections.data)} />
      )}
    </article>
  );
}

function HandoverLink({ id }: { id: string }) {
  const { portal } = usePortal();
  return <Link to={`/${portal}/handovers/${encodeURIComponent(id)}`}>{id}</Link>;
}

function Contents({ handover, resolved }: { handover: HandoverView; resolved: CorrectionRecord | null }) {
  const rows = fieldRows(handover, resolved);
  const overlay = rows.some((r) => r.agreed !== null);
  return (
    <section className="card">
      <h2>인계 내용</h2>
      {overlay && <p>원본은 바뀌지 않습니다. 정정 {resolved!.seq}차에서 양측이 합의한 값을 나란히 표시합니다.</p>}
      <div className="scroll">
        <table className="fields">
          <thead><tr><th>항목</th><th>원본</th>{overlay && <th>합의 정정값</th>}</tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.key} data-corrected={r.agreed !== null || undefined}>
                <th scope="row">{r.label}</th><td>{r.original}</td>{overlay && <td>{r.agreed ?? ''}</td>}
              </tr>
            ))}
            {(['terminalCheck', 'carrierCheck'] as const).map((key) => handover[key] && (
              <tr key={key}>
                <th scope="row">{key === 'terminalCheck' ? '터미널' : '운송사'} 현장 신고 시각</th>
                <td>{handover[key].reportedAt ? <Time iso={handover[key].reportedAt} /> : '신고하지 않음'}</td>{overlay && <td />}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <PayloadHash handover={handover} />
    </section>
  );
}

/** 화면에 보이는 내용으로 해시를 직접 계산해 원장이 알려준 값과 대조한다(기획서 2.3 C). */
function PayloadHash({ handover }: { handover: HandoverView }) {
  const matched = useMemo(() => payloadHash(handover) === handover.currentPayloadHash, [handover]);
  return (
    <p>승인 대상 해시 <Hash value={handover.currentPayloadHash} />{' '}
      <Badge label={matched ? ['화면 내용과 일치', 'good'] : ['화면 내용과 불일치', 'bad']} />
      {handover.payloadFrozen && <> <Badge label={['첫 승인으로 동결됨', 'info']} /></>}
    </p>
  );
}

function Approvals({ handover: h }: { handover: HandoverView }) {
  return (
    <section className="card">
      <h2>업무 승인</h2>
      <div className="columns">
        {(['terminal', 'carrier'] as const).map((org) => {
          const a = h.approvals[org];
          return (
            <div key={org}>
              <h3>{org === 'terminal' ? '터미널' : '운송사'} <Badge label={a ? ['승인함', 'good'] : ['승인 전', 'neutral']} /></h3>
              {a && (
                <dl>
                  <dt>승인자</dt><dd>{a.enrollmentId}</dd>
                  <dt>승인한 해시</dt><dd><Hash value={a.approvedPayloadHash} /></dd>
                  <dt>거래 제안 시각</dt><dd><Time iso={a.txProposalTime} /></dd>
                  <dt>거래 ID</dt><dd><Hash value={a.txId} /></dd>
                </dl>
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
}

function Evidences({ handover, disputes }: { handover: HandoverView; disputes: DisputeRecord[] }) {
  const { portal, expire } = usePortal();
  const [state, setState] = useState<{ busy?: boolean; error?: string; at?: string; data?: EvidenceVerification }>({});
  const verify = async () => {
    setState({ busy: true });
    try {
      const { data } = await call<EvidenceVerification>(portal, 'GET', `/handovers/${encodeURIComponent(handover.handoverId)}/evidences/verification`);
      setState({ data, at: new Date().toISOString() });
    } catch (e) {
      if (isExpired(e)) expire();
      else setState({ error: (e as ApiFailure).message });
    }
  };
  const rows = [
    ...handover.evidences.map((e) => ({ e, disputeId: null as string | null })),
    ...disputes.flatMap((d) => d.evidences.map((e) => ({ e, disputeId: d.disputeId }))),
  ];
  return (
    <section className="card">
      <h2>증빙 <button type="button" onClick={verify} disabled={state.busy}>무결성 검증</button></h2>
      {state.error && <Notice tone="bad">{state.error}</Notice>}
      {state.at && <p role="status">{formatTime(state.at)}에 저장된 파일의 해시를 다시 계산해 원장과 비교했습니다.</p>}
      <div className="scroll">
        <table>
          <thead><tr><th>단계</th><th>파일</th><th>올린 기관</th><th>원장에 기록된 SHA-256</th><th>검증 결과</th></tr></thead>
          <tbody>
            {rows.map(({ e, disputeId }) => {
              const result = state.data?.items.find((i) => i.evidenceId === e.evidenceId && i.disputeId === disputeId)?.result;
              return (
                <tr key={`${disputeId}/${e.evidenceId}`}>
                  <td>{STAGE[e.stage]}</td><td className="wrap">{e.fileName}</td><td>{orgName(e.uploadedByMsp)}</td>
                  <td><Hash value={e.sha256Hash} /></td>
                  <td>{result ? <Badge label={EVIDENCE[result]} title={result} /> : '검증 전'}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function Corrections({ items }: { items: CorrectionRecord[] }) {
  return (
    <section className="card">
      <h2>정정 기록</h2>
      {items.map((c) => (
        <div key={c.correctionId} className="record">
          <h3>{c.seq}차 · {RESOLUTION[c.resolutionType]} <Badge label={CORRECTION[c.status]} /></h3>
          <p>{orgName(c.proposedBy.orgMsp)} {c.proposedBy.enrollmentId} 제안: {c.proposedChanges.summary}</p>
          <ul>
            {Object.entries(c.proposedChanges.adjustedFields).map(([key, value]) => {
              const field = FIELDS.find((f) => f.key === key);
              return <li key={key}>{field?.label ?? key} → {displayValue(field, value)}</li>;
            })}
          </ul>
          {c.evidenceHash && <p>근거 증빙 <Hash value={c.evidenceHash} /></p>}
        </div>
      ))}
    </section>
  );
}

/** 펼친 거래만 원장에 묻는다. */
function LookupOnOpen({ txId }: { txId: string }) {
  const [open, setOpen] = useState(false);
  return <details onToggle={(e) => setOpen(e.currentTarget.open)}><summary>원장 조회</summary>{open && <LedgerLookup txId={txId} />}</details>;
}

function Timeline({ events }: { events: ReturnType<typeof buildTimeline> }) {
  const { portal } = usePortal();
  return (
    <section className="card">
      <h2>이력 (최신순)</h2>
      <ol className="timeline">
        {events.map((e) => (
          <li key={e.txId}>
            <h3>{e.title} <Badge label={HANDOVER[e.status]} /></h3>
            <p>{orgName(e.orgMsp)}{e.enrollmentId && ` · ${e.enrollmentId}`}</p>
            {e.details.map((d) => <p key={d}>{d}</p>)}
            <dl>
              <dt>거래 제안 시각</dt><dd><Time iso={e.txProposalTime} /></dd>
              {e.reportedAt !== undefined && <><dt>현장 신고 시각</dt><dd>{e.reportedAt ? <Time iso={e.reportedAt} /> : '신고하지 않음'}</dd></>}
              <dt>거래 ID</dt><dd><Hash value={e.txId} /></dd>
            </dl>
            {portal === 'monitor' && <LookupOnOpen txId={e.txId} />}
          </li>
        ))}
      </ol>
    </section>
  );
}
