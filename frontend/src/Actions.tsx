// 지금 할 일. 차례가 온 작업은 바로 펼치고 나머지는 '다른 작업'에 둔다. 한 번에 하나만 보내며, 결과가 확정될 때까지 다른 작업도 잠근다.
import { useState, type FormEvent, type ReactNode } from 'react';
import { ArrowLeft, CheckCheck, CircleCheckBig, CircleX, Hourglass, MessagesSquare, PackagePlus, UserRoundCheck, type LucideIcon } from 'lucide-react';
import { Link } from 'react-router';
import { findAbnormalities, normalizeSealNo, payloadHash, type CorrectionRecord, type DisputeRecord, type ResolutionType } from '../../shared/src';
import type { EvidenceInput, HandoverView, OrgPortal } from './api';
import { EvidenceUpload } from './EvidenceUpload';
import { formatContainer, personName, RESOLUTION } from './labels';
import { availableActions, displayValue, FIELDS, nextStep, reportedProblems, valueAt, type Action, type NextStep } from './rules';
import { usePortal } from './session';
import { Choice, Field, More, Notice, ReportedAt, toReportedAt } from './ui';
import { useWrite } from './useWrite';
import { WriteStatus } from './WriteStatus';

type FormAction = Exclude<Action, 'reregister'>;
const TITLES: Record<FormAction, string> = {
  cancel: '반출 취소', check: '현장 확인', approve: '업무 승인', dispute: '이의 제기',
  propose: '정정안 제안', decide: '정정안 답변', withdraw: '정정안 철회',
};
const HELP: Partial<Record<FormAction, string>> = {
  cancel: '기사가 현장을 확인하기 전에만 취소할 수 있습니다. 취소하면 되돌릴 수 없습니다.',
  check: '다시 기록하면 앞서 남긴 확인 내용을 대신합니다.',
  dispute: '문제가 있으면 사유와 사진을 남겨 주세요. 원래 기록과 승인은 그대로 남고, 양측이 정정안에 동의해야 해결됩니다.',
  withdraw: '보낸 정정안을 거두어들입니다. 다시 제안할 수 있습니다.',
};
const DONE: Record<string, string> = {
  cancel: '반출을 취소했습니다.', check: '현장 확인을 기록했습니다.', approve: '승인했습니다.', dispute: '이의를 제기했습니다.',
  propose: '정정안을 보냈습니다.', accept: '정정안에 동의했습니다.', reject: '정정안을 반려했습니다.', withdraw: '정정안을 철회했습니다.',
};
const TURN: Record<NextStep['turn'], readonly [string, LucideIcon]> = {
  me: ['지금 할 일', UserRoundCheck], other: ['상대방 차례', Hourglass], talk: ['협의 중', MessagesSquare], done: ['끝난 인계', CircleCheckBig],
};
/** 차례가 오면 누르지 않아도 펼치는 작업 */
const MAIN: readonly Action[] = ['check', 'approve', 'propose', 'decide'];

type Send = (action: string, path: string, body: object) => void;
interface FormProps { handover: HandoverView; send: Send }

export function Actions({ org, handover: h, disputes, active, onCommitted }: {
  org: OrgPortal; handover: HandoverView; disputes: DisputeRecord[]; active: CorrectionRecord | null; onCommitted: () => void;
}) {
  const { session } = usePortal();
  const [chosen, setChosen] = useState<Action | null>(null);
  const [sent, setSent] = useState('');
  // 처리한 뒤 새 내용을 읽을 때까지는 이미 끝난 작업을 다시 보여주지 않는다.
  const [doneAt, setDoneAt] = useState<string | null>(null);
  const write = useWrite(() => { setChosen(null); setDoneAt(h.updatedTxProposalTime); onCommitted(); });
  const refreshing = doneAt === h.updatedTxProposalTime;

  const unassigned = org === 'carrier' && session.enrollmentId !== h.assignedDriverId;
  const actions = refreshing ? [] : availableActions(org, h, active);
  const main = !unassigned && MAIN.includes(actions[0]) ? actions[0] : null;
  const current = chosen && actions.includes(chosen) ? chosen : main;
  const rest = actions.filter((a) => a !== current && a !== 'reregister') as FormAction[];
  const send: Send = (action, path, body) => { setSent(action); write.submit(action, h.handoverId, path, body); };
  const base = `/handovers/${encodeURIComponent(h.handoverId)}`;
  const open = (a: Action | null) => { write.reset(); setChosen(a); };

  const forms: Record<FormAction, () => ReactNode> = {
    cancel: () => <ReasonForm danger button="반출 취소하기" placeholder="예: 컨테이너를 잘못 선택함" onSubmit={(reason) => send('cancel', `${base}/cancel`, { reason })} />,
    check: () => <CheckForm handover={h} send={send} />,
    approve: () => <ApproveForm key={h.currentPayloadHash} handover={h} disputes={disputes} send={send} />,
    dispute: () => <DisputeForm handover={h} send={send} />,
    propose: () => <ProposeForm handover={h} disputes={disputes} send={send} />,
    decide: () => <DecideForm key={active!.correctionId} handover={h} correction={active!} send={send} />,
    withdraw: () => <ReasonForm button="철회하기" placeholder="예: 번호를 잘못 적음" onSubmit={(reason) => send('withdraw', `/corrections/${encodeURIComponent(active!.correctionId)}/withdraw`, { reason })} />,
  };
  const step = nextStep(org, h, active);
  const [turn, Icon] = TURN[unassigned ? 'other' : step.turn];
  const secondary = current !== null && current !== main;
  const others = rest.map((a) => (
    <button key={a} type="button" disabled={write.locked} onClick={() => open(a)}>{a === 'check' && h.status !== 'REGISTERED' ? '현장 확인 다시 하기' : TITLES[a]}</button>
  ));
  return (
    <section className="card todo" aria-label="할 일" data-turn={unassigned ? 'other' : step.turn}>
      {!refreshing && (secondary ? (
        <header>
          <button type="button" className="back" disabled={write.locked} onClick={() => open(null)}><ArrowLeft aria-hidden />돌아가기</button>
          <h2>{TITLES[current as FormAction]}</h2>{HELP[current as FormAction] && <p>{HELP[current as FormAction]}</p>}
        </header>
      ) : (
        <header>
          <p className="turn"><Icon aria-hidden />{turn}</p>
          <h2>{unassigned ? '다른 기사에게 배정된 인계입니다' : step.title}</h2>
          {!unassigned && <p>{step.detail}</p>}
        </header>
      ))}
      {unassigned && <Notice tone="warn">{personName(h.assignedDriverId)}에게 배정되었습니다. {personName(session.enrollmentId)} 계정으로 시도하면 원장이 거부합니다.</Notice>}
      {current && <fieldset disabled={write.locked}>{forms[current as FormAction]()}</fieldset>}
      {actions.includes('reregister') && (
        <Link className="button primary big" to={`/terminal/new?${new URLSearchParams({ supersedes: h.handoverId, containerNo: h.containerNo })}`}><PackagePlus aria-hidden />다시 등록</Link>
      )}
      <WriteStatus write={write} done={DONE[sent]} />
      {!secondary && rest.length > 0 && (unassigned
        ? <More summary="권한 검사 직접 확인하기 (시연용)"><footer>{others}</footer></More>
        : <footer>{main && <span>다른 작업</span>}{others}</footer>)}
    </section>
  );
}

function ReasonForm({ button, placeholder, danger, onSubmit }: { button: string; placeholder: string; danger?: boolean; onSubmit: (reason: string) => void }) {
  const [reason, setReason] = useState('');
  return (
    <form onSubmit={(e) => { e.preventDefault(); onSubmit(reason); }}>
      <Reason placeholder={placeholder} value={reason} onChange={setReason} />
      <button type="submit" className={danger ? 'danger big' : 'primary big'} disabled={!reason.trim()}>{button}</button>
    </form>
  );
}
const Reason = ({ label = '사유', placeholder, value, onChange }: { label?: string; placeholder?: string; value: string; onChange: (v: string) => void }) => (
  <Field label={label}><textarea maxLength={500} placeholder={placeholder} value={value} onChange={(e) => onChange(e.target.value)} /></Field>
);

/** 화면에서 확인한 내용의 해시를 보낸다. 내용이 바뀌면 이 폼이 새로 만들어져 확인 표시가 풀린다. */
function ApproveForm({ handover: h, disputes, send }: FormProps & { disputes: DisputeRecord[] }) {
  const [confirmed, setConfirmed] = useState(false);
  const hash = payloadHash(h);
  if (hash !== h.currentPayloadHash) return <Notice tone="bad">화면에 보이는 내용이 원장의 기록과 달라 승인할 수 없습니다. 관제 담당자에게 알려 주세요.</Notice>;
  const problems = reportedProblems(h);
  const notes = [h.terminalCheck.notes, h.carrierCheck?.notes].filter(Boolean).length;
  const photos = h.evidences.length + disputes.reduce((sum, d) => sum + d.evidences.length, 0);
  return (
    <form onSubmit={(e) => { e.preventDefault(); send('approve', `/handovers/${encodeURIComponent(h.handoverId)}/approve`, { expectedPayloadHash: hash }); }}>
      <dl className="summary">
        <dt>컨테이너</dt><dd>{formatContainer(h.containerNo)}</dd>
        <dt>봉인번호</dt><dd>{h.sealNo}{h.carrierCheck?.sealMatched && <span className="same"><CheckCheck aria-hidden />양측 일치</span>}</dd>
        <dt>상태</dt><dd>{problems.length ? <span className="error">터미널 신고: {problems.join(', ')}</span> : '이상 없음'}</dd>
        <dt>사진·특이사항</dt><dd>사진 {photos}장{notes > 0 && `, 특이사항 ${notes}건`}</dd>
      </dl>
      <label className="confirm"><input type="checkbox" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} />
        <span>인계 내용과 사진을 확인했으며, 이 내용대로 인계하는 데 동의합니다.</span></label>
      <button type="submit" className="primary big" disabled={!confirmed}>승인하기</button>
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
      <p className="expected">등록된 봉인번호 <strong>{h.sealNo}</strong></p>
      <Field label="실제로 본 봉인번호" hint={!check.observedSealNo ? '봉인이 없거나 읽을 수 없으면 비워 두세요.'
        : check.observedSealNo === h.sealNo ? <span className="same"><CheckCheck aria-hidden />등록된 번호와 같습니다.</span> : <span className="error"><CircleX aria-hidden />등록된 번호와 다릅니다.</span>}>
        <input maxLength={64} autoComplete="off" autoCapitalize="characters" value={sealNo} onChange={(e) => setSealNo(e.target.value)} />
      </Field>
      <Choice legend="봉인 상태" name="seal" options={[['yes', '온전', 'good'], ['no', '훼손', 'bad']]} value={seal} onChange={setSeal} />
      <Choice<Damage> legend="외관 파손" name="damage" value={damage} onChange={setDamage} options={[
        ['none', '없음', 'good'], ...(h.terminalCheck.exteriorDamage ? [['known', '터미널이 신고한 파손만 있음', 'good'] as const] : []), ['new', '신고되지 않은 파손이 있음', 'bad'],
      ]} />
      <Choice legend="도어 잠금" name="door" options={[['yes', '정상', 'good'], ['no', '이상', 'bad']]} value={door} onChange={setDoor} />
      {abnormal.length > 0 ? (
        <>
          <Notice tone="warn"><strong>이상 항목: {abnormal.join(', ')}</strong><br />그대로 인수하지 않고 이의 제기로 기록합니다. 사유와 사진을 남겨 주세요.</Notice>
          <Reason label="이의 제기 사유" placeholder="무엇이 어떻게 다른지 적어 주세요." value={reason} onChange={setReason} />
        </>
      ) : null}
      <EvidenceUpload label="사진 추가" hint={abnormal.length ? '이상한 부분이 보이게 1장 이상' : '선택 사항입니다'} value={evidences} onChange={setEvidences} />
      <More summary="추가 정보 입력 (선택)">
        {!abnormal.length && <Field label="특이사항" optional><textarea maxLength={1000} value={notes} onChange={(e) => setNotes(e.target.value)} /></Field>}
        <ReportedAt value={reportedAt} onChange={setReportedAt} />
      </More>
      <button type="submit" className={abnormal.length ? 'danger big' : 'primary big'} disabled={!answered || (abnormal.length > 0 && (!reason.trim() || !evidences.length))}>
        {abnormal.length ? '이의 제기하기' : '현장 확인 완료'}
      </button>
    </form>
  );
}

function DisputeForm({ handover, send }: FormProps) {
  const [reason, setReason] = useState('');
  const [evidences, setEvidences] = useState<EvidenceInput[]>([]);
  return (
    <form onSubmit={(e) => { e.preventDefault(); send('dispute', `/handovers/${encodeURIComponent(handover.handoverId)}/disputes`, { reason, evidences }); }}>
      <Reason placeholder="무엇이 어떻게 다른지 적어 주세요." value={reason} onChange={setReason} />
      <EvidenceUpload label="사진 추가" hint="근거가 되는 사진 1장 이상" value={evidences} onChange={setEvidences} />
      <button type="submit" className="danger big" disabled={!reason.trim() || !evidences.length}>이의 제기하기</button>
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
      <Choice<ResolutionType> legend="해결 방법" name="resolution" value={type} onChange={setType} options={[
        ...(canConfirm ? [['CONFIRM_HANDOVER', '인계는 유지하고 틀린 값만 바로잡기'] as const] : []),
        ['CANCEL_BY_AGREEMENT', '이 인계를 취소하기 (필요하면 다시 등록)'],
      ]} />
      <Reason placeholder="예: 현장에서 다시 확인함" value={reason} onChange={setReason} />
      <Field label="정정 내용 요약"><textarea maxLength={1000} placeholder="예: 봉인번호 끝자리 정정" value={summary} onChange={(e) => setSummary(e.target.value)} /></Field>
      <Field label="바로잡을 항목 추가" optional>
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
      <Field label="근거 사진" optional>
        <select value={evidenceHash} onChange={(e) => setEvidenceHash(e.target.value)}>
          <option value="">선택 안 함</option>
          {evidences.map((e) => <option key={`${e.stage}/${e.evidenceId}`} value={e.sha256Hash}>{e.fileName}</option>)}
        </select>
      </Field>
      <button type="submit" className="primary big" disabled={!reason.trim() || !summary.trim()}>정정안 보내기</button>
    </form>
  );
}

function DecideForm({ handover: h, correction: c, send }: FormProps & { correction: CorrectionRecord }) {
  const [rejecting, setRejecting] = useState(false);
  const [reason, setReason] = useState('');
  const path = `/corrections/${encodeURIComponent(c.correctionId)}`;
  return (
    <form onSubmit={(e) => { e.preventDefault(); if (rejecting) send('reject', `${path}/reject`, { reason }); else send('accept', `${path}/approve`, { reason: '' }); }}>
      <dl className="summary">
        <dt>제안한 사람</dt><dd>{personName(c.proposedBy.enrollmentId)}</dd>
        <dt>해결 방법</dt><dd>{RESOLUTION[c.resolutionType]}</dd>
        <dt>사유</dt><dd>{c.reason}</dd>
        <dt>내용</dt><dd>{c.proposedChanges.summary}</dd>
        {Object.entries(c.proposedChanges.adjustedFields).map(([key, value]) => {
          const field = FIELDS.find((f) => f.key === key);
          return <Change key={key} label={field?.label ?? key} from={displayValue(field, valueAt(h, key))} to={displayValue(field, value)} />;
        })}
      </dl>
      {rejecting && <Reason label="반려 사유" placeholder="동의하지 않는 이유를 적어 주세요." value={reason} onChange={setReason} />}
      <div className="pair">
        {rejecting
          ? <><button type="submit" className="danger big" disabled={!reason.trim()}>반려하기</button><button type="button" className="big" onClick={() => setRejecting(false)}>취소</button></>
          : <><button type="submit" className="primary big">동의하기</button><button type="button" className="big" onClick={() => setRejecting(true)}>반려</button></>}
      </div>
    </form>
  );
}
const Change = ({ label, from, to }: { label: string; from: string; to: string }) =>
  <><dt>{label}</dt><dd><s>{from}</s> → <strong>{to}</strong></dd></>;
