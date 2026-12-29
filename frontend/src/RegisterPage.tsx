import { useState, type FormEvent } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { CARRIER_MSP, isValidContainerNo, isValidSealNo, normalizeSealNo } from '../../shared/src';
import type { EvidenceInput } from './api';
import { EvidenceUpload } from './EvidenceUpload';
import { DRIVERS } from './labels';
import { Choice, Field, Notice, ReportedAt, toReportedAt } from './ui';
import { useWrite } from './useWrite';
import { WriteStatus } from './WriteStatus';

function newHandoverId(): string {
  const now = new Date();
  const date = [now.getFullYear(), now.getMonth() + 1, now.getDate()].map((n) => String(n).padStart(2, '0')).join('');
  return `HDV-${date}-${crypto.randomUUID().slice(0, 6).toUpperCase()}`;
}
const CHECKS = [
  { key: 'exteriorDamage', legend: '외관 파손', yes: '있음', no: '없음' },
  { key: 'doorLockOk', legend: '도어 잠금', yes: '정상', no: '이상' },
  { key: 'sealIntact', legend: '봉인 상태', yes: '온전', no: '훼손' },
  { key: 'floorClean', legend: '바닥 청결', yes: '깨끗함', no: '오염' },
] as const;
type CheckKey = (typeof CHECKS)[number]['key'];

export function RegisterPage() {
  const [params] = useSearchParams();
  const supersedes = params.get('supersedes');
  const navigate = useNavigate();
  const [handoverId, setHandoverId] = useState(newHandoverId);
  const [containerNo, setContainerNo] = useState(params.get('containerNo') ?? '');
  const [sealNo, setSealNo] = useState('');
  const [assignedDriverId, setDriver] = useState(DRIVERS[0]);
  const [checks, setChecks] = useState<Partial<Record<CheckKey, 'yes' | 'no'>>>({});
  const [notes, setNotes] = useState('');
  const [reportedAt, setReportedAt] = useState('');
  const [evidences, setEvidences] = useState<EvidenceInput[]>([]);
  const write = useWrite(() => navigate(`/terminal/handovers/${encodeURIComponent(handoverId)}`));

  const container = containerNo.trim().toUpperCase();
  const seal = normalizeSealNo(sealNo);
  const badContainer = container !== '' && !isValidContainerNo(container);
  const badSeal = seal !== '' && !isValidSealNo(seal);
  const ready = isValidContainerNo(container) && isValidSealNo(seal) && evidences.length > 0;

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    write.submit('register', handoverId, '/handovers', {
      handoverId, containerNo: container, sealNo: seal, assignedCarrierMsp: CARRIER_MSP, assignedDriverId,
      terminalCheck: { ...Object.fromEntries(CHECKS.map(({ key }) => [key, checks[key] === 'yes'])), notes, reportedAt: toReportedAt(reportedAt) },
      evidences, ...(supersedes && { supersedesHandoverId: supersedes }),
    });
  };
  return (
    <section className="card">
      <h1>반출 등록</h1>
      {supersedes && <Notice tone="info">취소된 <Link to={`/terminal/handovers/${encodeURIComponent(supersedes)}`}>{supersedes}</Link>을(를) 다시 등록합니다. 컨테이너 번호가 같아야 합니다.</Notice>}
      <form onSubmit={onSubmit}>
        <fieldset disabled={write.locked}>
          <div className="columns">
            <Field label="인계 번호"><input required pattern="[A-Za-z0-9][A-Za-z0-9._\-]{0,63}" value={handoverId} onChange={(e) => setHandoverId(e.target.value)} /></Field>
            <Field label="배정 기사">
              <select value={assignedDriverId} onChange={(e) => setDriver(e.target.value)}>{DRIVERS.map((d) => <option key={d}>{d}</option>)}</select>
            </Field>
            <Field label="컨테이너 번호" hint={badContainer ? <span className="error">ISO 6346 형식이나 체크디지트가 맞지 않습니다.</span> : '예: CSQU3054383'}>
              <input required aria-invalid={badContainer} readOnly={supersedes !== null && params.has('containerNo')} value={containerNo} onChange={(e) => setContainerNo(e.target.value)} />
            </Field>
            <Field label="봉인번호" hint={badSeal ? <span className="error">영문·숫자 6~20자여야 합니다.</span> : '예: SL2026BUS001'}>
              <input required aria-invalid={badSeal} value={sealNo} onChange={(e) => setSealNo(e.target.value)} />
            </Field>
          </div>
          <div className="columns">
            {CHECKS.map(({ key, legend, yes, no }) => (
              <Choice key={key} legend={legend} name={key} options={[['yes', yes], ['no', no]]} value={checks[key] ?? null}
                onChange={(v) => setChecks((c) => ({ ...c, [key]: v }))} />
            ))}
          </div>
          <Field label="특이사항 (선택)"><textarea maxLength={1000} value={notes} onChange={(e) => setNotes(e.target.value)} /></Field>
          <ReportedAt value={reportedAt} onChange={setReportedAt} />
          <EvidenceUpload label="현장 증빙 (1건 이상)" value={evidences} onChange={setEvidences} />
          <button type="submit" className="primary" disabled={!ready}>등록</button>
        </fieldset>
      </form>
      <WriteStatus write={write} />
    </section>
  );
}
