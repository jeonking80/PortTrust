import { useState, type FormEvent } from 'react';
import { ArrowLeft, Circle, CircleCheck } from 'lucide-react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { CARRIER_MSP, isValidContainerNo, isValidSealNo, normalizeSealNo } from '../../shared/src';
import type { EvidenceInput } from './api';
import { EvidenceUpload } from './EvidenceUpload';
import { DRIVERS, personName } from './labels';
import { normalizeContainerNo } from './rules';
import { Choice, Field, More, Notice, PageTitle, ReportedAt, toReportedAt } from './ui';
import { useWrite } from './useWrite';
import { WriteStatus } from './WriteStatus';

function newHandoverId(): string {
  const now = new Date();
  const date = [now.getFullYear(), now.getMonth() + 1, now.getDate()].map((n) => String(n).padStart(2, '0')).join('');
  return `HDV-${date}-${crypto.randomUUID().slice(0, 6).toUpperCase()}`;
}
const ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const CHECKS = [
  { key: 'sealIntact', legend: '봉인 상태', options: [['yes', '온전', 'good'], ['no', '훼손', 'bad']] },
  { key: 'exteriorDamage', legend: '외관 파손', options: [['no', '없음', 'good'], ['yes', '있음', 'bad']] },
  { key: 'doorLockOk', legend: '도어 잠금', options: [['yes', '정상', 'good'], ['no', '이상', 'bad']] },
  { key: 'floorClean', legend: '바닥 청결', options: [['yes', '깨끗함', 'good'], ['no', '오염', 'bad']] },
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
  const write = useWrite(() => navigate(`/terminal/handovers/${encodeURIComponent(handoverId)}`, { state: { registered: true } }));

  const container = normalizeContainerNo(containerNo);
  const seal = normalizeSealNo(sealNo);
  const answered = CHECKS.filter(({ key }) => checks[key]).length;
  const progress = [
    { label: '컨테이너 번호', done: isValidContainerNo(container) },
    { label: '봉인번호', done: isValidSealNo(seal) },
    { label: `상태 확인 ${answered}/${CHECKS.length}`, done: answered === CHECKS.length },
    { label: '현장 사진 1장 이상', done: evidences.length > 0 },
    ...(ID.test(handoverId) ? [] : [{ label: '인계 번호 형식', done: false }]),
  ];

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    write.submit('register', handoverId, '/handovers', {
      handoverId, containerNo: container, sealNo: seal, assignedCarrierMsp: CARRIER_MSP, assignedDriverId,
      terminalCheck: { ...Object.fromEntries(CHECKS.map(({ key }) => [key, checks[key] === 'yes'])), notes, reportedAt: toReportedAt(reportedAt) },
      evidences, ...(supersedes && { supersedesHandoverId: supersedes }),
    });
  };
  return (
    <>
      <Link className="back" to="/terminal"><ArrowLeft aria-hidden />인계 업무</Link>
      <PageTitle title="반출 등록" sub="나가는 컨테이너의 번호와 상태를 남기면 배정된 기사에게 바로 전달됩니다." />
      {supersedes && <Notice tone="info">취소된 <Link to={`/terminal/handovers/${encodeURIComponent(supersedes)}`}>{supersedes}</Link>을(를) 다시 등록합니다. 컨테이너 번호는 같아야 합니다.</Notice>}
      <form className="with-side" onSubmit={onSubmit}>
        <fieldset disabled={write.locked}>
          <section className="card">
            <h2>화물 정보</h2>
            <div className="columns">
              <Field label="컨테이너 번호" hint={isValidContainerNo(container) ? '올바른 번호입니다.' : '문에 적힌 그대로 입력하세요. 예: CSQU 305438 3'}
                error={container.length >= 11 && !isValidContainerNo(container) && '번호를 다시 확인해 주세요. 마지막 검증 숫자가 맞지 않습니다.'}>
                <input required autoComplete="off" autoCapitalize="characters" readOnly={supersedes !== null && params.has('containerNo')} value={containerNo} onChange={(e) => setContainerNo(e.target.value)} />
              </Field>
              <Field label="봉인번호" hint="영문·숫자 6~20자. 예: SL2026BUS001"
                error={seal.length >= 6 && !isValidSealNo(seal) && '영문·숫자 6~20자여야 합니다.'}>
                <input required autoComplete="off" autoCapitalize="characters" value={sealNo} onChange={(e) => setSealNo(e.target.value)} />
              </Field>
              <Field label="배정 기사" hint="이 기사만 현장 확인과 승인을 할 수 있습니다.">
                <select value={assignedDriverId} onChange={(e) => setDriver(e.target.value)}>{DRIVERS.map((d) => <option key={d} value={d}>{personName(d)}</option>)}</select>
              </Field>
            </div>
          </section>
          <section className="card">
            <h2>반출할 때의 상태</h2>
            <div className="columns">
              {CHECKS.map(({ key, legend, options }) => (
                <Choice key={key} legend={legend} name={key} options={options} value={checks[key] ?? null} onChange={(v) => setChecks((c) => ({ ...c, [key]: v }))} />
              ))}
            </div>
          </section>
          <section className="card">
            <h2>현장 사진</h2>
            <EvidenceUpload label="사진 추가" hint="봉인과 문이 보이게 찍어 주세요" value={evidences} onChange={setEvidences} />
          </section>
          <section className="card">
            <More summary="추가 정보 입력 (선택)">
              <Field label="특이사항" optional><textarea maxLength={1000} placeholder="운송 기사가 알아야 할 내용을 적어 주세요." value={notes} onChange={(e) => setNotes(e.target.value)} /></Field>
              <ReportedAt value={reportedAt} onChange={setReportedAt} />
              <Field label="인계 번호" hint="자동으로 만들어집니다. 사내 번호를 쓰려면 바꿔 주세요." error={!ID.test(handoverId) && '영문·숫자·점·밑줄·하이픈 1~64자여야 합니다.'}>
                <input required value={handoverId} onChange={(e) => setHandoverId(e.target.value)} />
              </Field>
            </More>
          </section>
        </fieldset>
        <aside className="card sticky">
          <h2>입력 확인</h2>
          <ul className="checklist">
            {progress.map(({ label, done }) => <li key={label} data-done={done || undefined}>{done ? <CircleCheck aria-label="입력함" /> : <Circle aria-label="입력 필요" />}{label}</li>)}
          </ul>
          <button type="submit" className="primary big" disabled={write.locked || progress.some((p) => !p.done)}>등록하기</button>
          <WriteStatus write={write} done="반출을 등록했습니다." />
        </aside>
      </form>
    </>
  );
}
