// 등록된 사진과 서류. 서버는 파일의 해시가 원장과 같을 때만 내용을 돌려준다.
import { useRef, useState } from 'react';
import { Download, FileText, ImageOff, ShieldCheck, X } from 'lucide-react';
import type { DisputeRecord, EvidenceMeta } from '../../shared/src';
import { call, type ApiFailure, type EvidenceVerification, type HandoverView } from './api';
import { EVIDENCE, orgName, STAGE } from './labels';
import { isExpired, usePortal } from './session';
import { Badge, Empty, Hash, Notice, Time } from './ui';

export function Evidences({ handover, disputes }: { handover: HandoverView; disputes: DisputeRecord[] }) {
  const { portal, expire } = usePortal();
  const [state, setState] = useState<{ busy?: boolean; error?: string; at?: string; data?: EvidenceVerification }>({});
  const base = `/handovers/${encodeURIComponent(handover.handoverId)}/evidences`;
  const verify = async () => {
    setState({ busy: true });
    try {
      const { data } = await call<EvidenceVerification>(portal, 'GET', `${base}/verification`);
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
  const wrong = state.data?.items.filter((i) => i.result !== 'VERIFIED').length ?? 0;
  return (
    <section className="card">
      <header className="split"><h2>현장 사진·서류 <span className="count">{rows.length}</span></h2>
        {rows.length > 0 && <button type="button" onClick={verify} disabled={state.busy}><ShieldCheck aria-hidden />{state.busy ? '검사하는 중…' : '위변조 검사'}</button>}</header>
      {state.error && <Notice tone="bad">{state.error}</Notice>}
      {state.at && (
        <Notice tone={wrong ? 'bad' : 'good'}>
          <strong>{wrong ? `${wrong}건에 문제가 있습니다.` : '모두 처음 올린 그대로입니다.'}</strong> <Time iso={state.at} />에 저장된 파일을 원장의 기록과 비교했습니다.
        </Notice>
      )}
      {rows.length === 0 && <Empty icon={ImageOff} title="등록된 사진이 없습니다." />}
      <div className="tiles gallery">
        {rows.map(({ e, disputeId }) => {
          const result = state.data?.items.find((i) => i.evidenceId === e.evidenceId && i.disputeId === disputeId)?.result;
          return (
            <Evidence key={`${disputeId}/${e.evidenceId}`} evidence={e} url={`/${portal}/api${base}/${e.sha256Hash}`} hash={portal === 'monitor'}
              result={result && <Badge label={EVIDENCE[result]} title={result} />} bad={!!result && result !== 'VERIFIED'} />
          );
        })}
      </div>
    </section>
  );
}

function Evidence({ evidence: e, url, hash, result, bad }: { evidence: EvidenceMeta; url: string; hash: boolean; result: React.ReactNode; bad: boolean }) {
  const [failed, setFailed] = useState(false);
  const viewer = useRef<HTMLDialogElement>(null);
  const image = e.mimeType.startsWith('image/');
  return (
    <figure data-bad={bad || undefined}>
      {!image ? <a href={url} download={e.fileName} aria-label={`${e.fileName} 내려받기`}><FileText aria-hidden /><small><Download aria-hidden />내려받기</small></a>
        : failed ? <div className="broken"><ImageOff aria-hidden /><small>사진을 열 수 없습니다. 위변조 검사를 해 보세요.</small></div>
          : <button type="button" aria-label={`${e.fileName} 크게 보기`} onClick={() => viewer.current?.showModal()}><img src={url} alt="" loading="lazy" onError={() => setFailed(true)} /></button>}
      <figcaption><strong>{e.fileName}</strong><small>{orgName(e.uploadedByMsp)} · {STAGE[e.stage]} · <Time iso={e.txProposalTime} /></small>{hash && <small>SHA-256 <Hash value={e.sha256Hash} /></small>}{result}</figcaption>
      {image && (
        <dialog ref={viewer} aria-label={e.fileName} onClick={(ev) => { if (ev.target === ev.currentTarget) viewer.current?.close(); }}>
          <header><strong>{e.fileName}</strong><button type="button" className="icon" aria-label="닫기" onClick={() => viewer.current?.close()}><X aria-hidden /></button></header>
          {!failed && <img src={url} alt={e.fileName} loading="lazy" />}
        </dialog>
      )}
    </figure>
  );
}
