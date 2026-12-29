// 인계 상태에 따라 할 수 있는 작업. 한 번에 하나만 보내며, 결과가 확정될 때까지 다른 작업도 잠근다.
import { useState, type FormEvent, type ReactNode } from 'react';
import { Link } from 'react-router';
import { findAbnormalities, normalizeSealNo, payloadHash, type CorrectionRecord, type DisputeRecord, type ResolutionType } from '../../shared/src';
import type { EvidenceInput, HandoverView, OrgPortal } from './api';
import { EvidenceUpload } from './EvidenceUpload';
import { RESOLUTION } from './labels';
import { availableActions, displayValue, FIELDS, valueAt, type Action } from './rules';
import { usePortal } from './session';
import { Choice, Field, Notice, ReportedAt, toReportedAt } from './ui';
import { useWrite } from './useWrite';
import { WriteStatus } from './WriteStatus';

const TITLES: Record<Exclude<Action, 'reregister'>, string> = {
  cancel: '반출 취소', check: '현장 확인', approve: '업무 승인', dispute: '이의 제기',
  propose: '정정 제안', decide: '정정 합의·반려', withdraw: '정정 철회',
};
type Send = (action: string, path: string, body: object) => void;
interface FormProps { handover: HandoverView; send: Send }

export function Actions({ org, handover: h, disputes, active, onCommitted }: {
  org: OrgPortal; handover: HandoverView; disputes: DisputeRecord[]; active: CorrectionRecord | null; onCommitted: () => void;
}) {
  const { session } = usePortal();
  const [open, setOpen] = useState<Action | null>(null);
  const write = useWrite(() => { setOpen(null); onCommitted(); });
  const actions = availableActions(org, h, active);
  const current = open && actions.includes(open) ? open : null;
  const send: Send = (action, path, body) => write.submit(action, h.handoverId, path, body);
  const base = `/handovers/${encodeURIComponent(h.handoverId)}`;

  const forms: Record<Exclude<Action, 'reregister'>, () => ReactNode> = {
    cancel: () => <ReasonForm button="반출 취소" onSubmit={(reason) => send('cancel', `${base}/cancel`, { reason })} />,
    check: () => <CheckForm handover={h} send={send} />,
    approve: () => <ApproveForm key={h.currentPayloadHash} handover={h} send={send} />,
    dispute: () => <DisputeForm handover={h} send={send} />,
    propose: () => <ProposeForm handover={h} disputes={disputes} send={send} />,
    decide: () => <DecideForm key={active!.correctionId} correction={active!} send={send} />,
    withdraw: () => <ReasonForm button="정정 철회" onSubmit={(reason) => send('withdraw', `/corrections/${encodeURIComponent(active!.correctionId)}/withdraw`, { reason })} />,
  };
  return (
    <section className="card actions">
      <h2>할 수 있는 작업</h2>
      {org === 'carrier' && session.enrollmentId !== h.assignedDriverId && (
        <Notice tone="warn">이 인계는 {h.assignedDriverId}에게 배정되었습니다. {session.enrollmentId}(으)로 시도하면 원장이 거부합니다.</Notice>
      )}
      {!actions.length && <p>지금 이 상태에서 할 수 있는 작업이 없습니다.</p>}
      <div className="toolbar">
        {actions.map((a) => (a === 'reregister'
          ? <Link key={a} className="button" to={`/terminal/new?${new URLSearchParams({ supersedes: h.handoverId, containerNo: h.containerNo })}`}>다시 등록</Link>
          : <button key={a} type="button" aria-expanded={current === a} disabled={write.locked}
              onClick={() => { write.reset(); setOpen(current === a ? null : a); }}>{TITLES[a]}</button>))}
      </div>
      {current && current !== 'reregister' && <fieldset disabled={write.locked}>{forms[current]()}</fieldset>}
      <WriteStatus write={write} />
    </section>
  );
}

function ReasonForm({ button, onSubmit }: { button: string; onSubmit: (reason: string) => void }) {
  const [reason, setReason] = useState('');
  return (
    <form onSubmit={(e) => { e.preventDefault(); onSubmit(reason); }}>
      <Reason value={reason} onChange={setReason} />
      <button type="submit" className="primary" disabled={!reason.trim()}>{button}</button>
    </form>
  );
}
const Reason = ({ label = '사유', value, onChange }: { label?: string; value: string; onChange: (v: string) => void }) => (
  <Field label={label}><textarea maxLength={500} value={value} onChange={(e) => onChange(e.target.value)} /></Field>
);

/** 화면에서 확인한 내용의 해시를 보낸다. 내용이 바뀌면 이 폼이 새로 만들어져 확인 표시가 풀린다. */
function ApproveForm({ handover, send }: FormProps) {
  const [confirmed, setConfirmed] = useState(false);
  const hash = payloadHash(handover);
  if (hash !== handover.currentPayloadHash) return <Notice tone="bad">화면 내용으로 계산한 해시가 원장과 달라 승인할 수 없습니다.</Notice>;
  return (
    <form onSubmit={(e) => { e.preventDefault(); send('approve', `/handovers/${encodeURIComponent(handover.handoverId)}/approve`, { expectedPayloadHash: hash }); }}>
      <label className="confirm"><input type="checkbox" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} />
        아래 인계 내용과 증빙을 확인했으며, 이 내용대로 인계하는 데 동의합니다.</label>
      <button type="submit" className="primary" disabled={!confirmed}>승인</button>
    </form>
  );
}

type Damage = 'none' | 'known' | 'new';
type YesNo = 'yes' | 'no';

/** 현장 확인. 이상이 있으면 현장 확인 대신 관찰 내용을 담은 이의 제기로 보낸다(기획서 2.1의 2단계). */
function CheckForm({ handover: h, send }: FormProps) {
  const [sealNo, setSealNo] = useState('');
  const [seal, setSeal] = useState<YesNo | null>(null);
  const [damage, setDamage] = useState<Damage | null>(null);
  const [door, setDoor] = useState<YesNo | null>(null);
  const [notes, setNotes] = useState('');
  const [reason, setReason] = useState('');
  const [reportedAt, setReportedAt] = useState('');
  const [evidences, setEvidences] = useState<EvidenceInput[]>([]);

  // 파손은 한 번에 물어 서로 모순되는 조합을 만들 수 없게 한다.
  const check = {
    observedSealNo: normalizeSealNo(sealNo), sealIntact: seal === 'yes', doorLockOk: door === 'yes',
    exteriorDamage: damage === 'known' || damage === 'new', additionalDamage: damage === 'new',
  };
  const answered = seal !== null && damage !== null && door !== null;
  const abnormal = answered ? findAbnormalities(h, { ...check, sealMatched: check.observedSealNo === h.sealNo }) : [];
  const base = `/handovers/${encodeURIComponent(h.handoverId)}`;
  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    const time = toReportedAt(reportedAt);
    if (abnormal.length) send('dispute', `${base}/disputes`, { reason, evidences, observedCheck: { ...check, reportedAt: time } });
    else send('check', `${base}/carrier-check`, { carrierCheck: { ...check, notes, reportedAt: time }, evidences });
  };
  return (
    <form onSubmit={onSubmit}>
      <Field label="실제로 본 봉인번호" hint={`등록된 봉인번호: ${h.sealNo}. 봉인이 없거나 읽을 수 없으면 비워 두세요.`}>
        <input maxLength={64} value={sealNo} onChange={(e) => setSealNo(e.target.value)} />
      </Field>
      <div className="columns">
        <Choice legend="봉인 상태" name="seal" options={[['yes', '온전'], ['no', '훼손']]} value={seal} onChange={setSeal} />
        <Choice<Damage> legend="외관 파손" name="damage" value={damage} onChange={setDamage} options={[
          ['none', '없음'], ...(h.terminalCheck.exteriorDamage ? [['known', '터미널이 신고한 파손만 있음'] as const] : []), ['new', '신고되지 않은 파손이 있음'],
        ]} />
        <Choice legend="도어 잠금" name="door" options={[['yes', '정상'], ['no', '이상']]} value={door} onChange={setDoor} />
      </div>
      <ReportedAt value={reportedAt} onChange={setReportedAt} />
      {abnormal.length > 0 ? (
        <>
          <Notice tone="warn"><strong>이상 항목: {abnormal.join(', ')}</strong><br />현장 확인 대신 이의 제기로 기록합니다. 사유와 증빙이 필요합니다.</Notice>
          <Reason label="이의 제기 사유" value={reason} onChange={setReason} />
        </>
      ) : (
        <Field label="특이사항 (선택)"><textarea maxLength={1000} value={notes} onChange={(e) => setNotes(e.target.value)} /></Field>
      )}
      <EvidenceUpload label={abnormal.length ? '분쟁 증빙 (1건 이상)' : '인수 증빙 (선택)'} value={evidences} onChange={setEvidences} />
      <button type="submit" className="primary" disabled={!answered || (abnormal.length > 0 && (!reason.trim() || !evidences.length))}>
        {abnormal.length ? '이의 제기' : '현장 확인 기록'}
      </button>
    </form>
  );
}

function DisputeForm({ handover, send }: FormProps) {
  const [reason, setReason] = useState('');
  const [evidences, setEvidences] = useState<EvidenceInput[]>([]);
  return (
    <form onSubmit={(e) => { e.preventDefault(); send('dispute', `/handovers/${encodeURIComponent(handover.handoverId)}/disputes`, { reason, evidences }); }}>
      <p>원본 내용과 승인 기록은 그대로 남고, 양측이 정정에 합의해야 해소됩니다.</p>
      <Reason value={reason} onChange={setReason} />
      <EvidenceUpload label="분쟁 증빙 (1건 이상)" value={evidences} onChange={setEvidences} />
      <button type="submit" className="primary" disabled={!reason.trim() || !evidences.length}>이의 제기</button>
    </form>
  );
}

// 체인코드가 계산하거나 정하는 값은 정정 대상으로 고르지 않는다.
const ADJUSTABLE = FIELDS.filter((f) => !['carrierCheck.sealMatched', 'carrierCheck.checkedByDriverId', 'assignedCarrierMsp'].includes(f.key));

function ProposeForm({ handover: h, disputes, send }: FormProps & { disputes: DisputeRecord[] }) {
  const canConfirm = h.disputedFromStatus === 'HANDED_OVER';
  const [type, setType] = useState<ResolutionType>(canConfirm ? 'CONFIRM_HANDOVER' : 'CANCEL_BY_AGREEMENT');
  const [reason, setReason] = useState('');
  const [summary, setSummary] = useState('');
  const [adjusted, setAdjusted] = useState<Record<string, string | boolean>>({});
  const [evidenceHash, setEvidenceHash] = useState('');
  const choices = ADJUSTABLE.filter((f) => !Object.hasOwn(adjusted, f.key) && (h.carrierCheck || !f.key.startsWith('carrierCheck.')));
  const set = (key: string, value: string | boolean) => setAdjusted((a) => ({ ...a, [key]: value }));
  const evidences = [...h.evidences, ...disputes.flatMap((d) => d.evidences)];
  return (
    <form onSubmit={(e) => {
      e.preventDefault();
      send('propose', `/handovers/${encodeURIComponent(h.handoverId)}/corrections`, {
        resolutionType: type, reason, proposedChanges: { summary, adjustedFields: adjusted }, ...(evidenceHash && { evidenceHash }),
      });
    }}>
      <Choice<ResolutionType> legend="해소 방법" name="resolution" value={type} onChange={setType} options={[
        ...(canConfirm ? [['CONFIRM_HANDOVER', `${RESOLUTION.CONFIRM_HANDOVER}: 인계 완료로 되돌리고 정정값을 함께 표시`] as const] : []),
        ['CANCEL_BY_AGREEMENT', `${RESOLUTION.CANCEL_BY_AGREEMENT}: 인계를 취소하고 필요하면 다시 등록`],
      ]} />
      <Reason value={reason} onChange={setReason} />
      <Field label="정정 내용 요약"><textarea maxLength={1000} value={summary} onChange={(e) => setSummary(e.target.value)} /></Field>
      <Field label="바로잡을 항목 추가 (선택)">
        <select value="" onChange={(e) => {
          const field = FIELDS.find((f) => f.key === e.target.value)!;
          const value = valueAt(h, field.key);
          set(field.key, field.yes ? !value : String(value ?? ''));
        }}>
          <option value="" disabled>항목 선택</option>
          {choices.map((f) => <option key={f.key} value={f.key}>{f.label}</option>)}
        </select>
      </Field>
      {Object.entries(adjusted).map(([key, value]) => {
        const field = FIELDS.find((f) => f.key === key)!;
        return (
          <div key={key} className="adjust">
            <Field label={field.label} hint={`원본: ${displayValue(field, valueAt(h, key))}`}>
              {typeof value === 'boolean'
                ? <select value={String(value)} onChange={(e) => set(key, e.target.value === 'true')}><option value="true">{field.yes}</option><option value="false">{field.no}</option></select>
                : <input maxLength={1000} value={value} onChange={(e) => set(key, e.target.value)} />}
            </Field>
            <button type="button" className="link" aria-label={`${field.label} 빼기`}
              onClick={() => setAdjusted(({ [key]: _removed, ...rest }) => rest)}>빼기</button>
          </div>
        );
      })}
      <Field label="근거 증빙 (선택)">
        <select value={evidenceHash} onChange={(e) => setEvidenceHash(e.target.value)}>
          <option value="">선택 안 함</option>
          {evidences.map((e) => <option key={`${e.stage}/${e.evidenceId}`} value={e.sha256Hash}>{e.fileName} ({e.sha256Hash.slice(0, 12)}…)</option>)}
        </select>
      </Field>
      <button type="submit" className="primary" disabled={!reason.trim() || !summary.trim()}>제안</button>
    </form>
  );
}

function DecideForm({ correction: c, send }: { correction: CorrectionRecord; send: Send }) {
  const [reason, setReason] = useState('');
  const path = `/corrections/${encodeURIComponent(c.correctionId)}`;
  return (
    <form onSubmit={(e) => e.preventDefault()}>
      <p>{c.proposedBy.enrollmentId}의 제안: <strong>{RESOLUTION[c.resolutionType]}</strong> — {c.proposedChanges.summary}. 바로잡을 항목은 아래 정정 기록에서 확인하세요.</p>
      <Reason label="의견 (반려할 때는 필수)" value={reason} onChange={setReason} />
      <div className="toolbar">
        <button type="button" className="primary" onClick={() => send('accept', `${path}/approve`, { reason })}>합의</button>
        <button type="button" disabled={!reason.trim()} onClick={() => send('reject', `${path}/reject`, { reason })}>반려</button>
      </div>
    </form>
  );
}
