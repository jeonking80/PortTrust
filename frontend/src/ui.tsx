// 여러 화면이 함께 쓰는 작은 표시 요소
import { useState, type ReactNode } from 'react';
import { Check, ChevronDown, CircleAlert, CircleCheck, Eye, EyeOff, Info, LoaderCircle, TriangleAlert, type LucideIcon } from 'lucide-react';
import { formatShortTime, formatTime, type Tone } from './labels';
import { completedSteps, STEPS } from './rules';
import type { HandoverAsset } from '../../shared/src';
import type { Query } from './session';

/** 브라우저 탭 제목과 화면 제목 */
export const PageTitle = ({ children, title, sub, action }: { children?: ReactNode; title: string; sub?: ReactNode; action?: ReactNode }) => (
  <header className="page-title">
    <title>{`${title} | PortTrust`}</title>
    <div><h1>{children ?? title}</h1>{sub && <p>{sub}</p>}</div>
    {action}
  </header>
);

export const Badge = ({ label: [text, tone], title }: { label: readonly [string, Tone]; title?: string }) =>
  <span className="badge" data-tone={tone} title={title}>{text}</span>;

export const Time = ({ iso, full }: { iso: string; full?: boolean }) =>
  <time dateTime={iso} title={iso}>{full ? formatTime(iso) : formatShortTime(iso)}</time>;

/** 긴 해시와 거래 ID. 앞부분만 보이고 전체 값은 선택하거나 마우스를 올려 볼 수 있다. */
export const Hash = ({ value }: { value: string | null | undefined }) =>
  value ? <code className="hash" title={value}>{value}</code> : <span>-</span>;

const ACTIONS: Record<string, string> = {
  register: '반출 등록', cancel: '반출 취소', check: '현장 확인', approve: '업무 승인', dispute: '이의 제기',
  propose: '정정안 제안', accept: '정정안 동의', reject: '정정안 반려', withdraw: '정정안 철회',
};
/** 이 화면이 만든 요청 번호(작업.인계 번호.무작위 값)를 푼다. 다른 도구가 만든 번호는 null이다. */
export function parseRequestId(value: string): { action: string; handoverId: string; unique: string } | null {
  const [, action, handoverId, unique] = /^([a-z]+)\.(.+)\.([0-9a-f-]{36})$/.exec(value) ?? [];
  return ACTIONS[action] ? { action: ACTIONS[action], handoverId, unique: unique.slice(0, 8) } : null;
}

const NOTICE_ICONS: Record<Tone, LucideIcon> = { neutral: Info, info: Info, good: CircleCheck, warn: TriangleAlert, bad: CircleAlert };
export function Notice({ tone, busy, children }: { tone: Tone; busy?: boolean; children: ReactNode }) {
  const Icon = busy ? LoaderCircle : NOTICE_ICONS[tone];
  return (
    <div className="notice" data-tone={tone} role={tone === 'bad' ? 'alert' : 'status'}>
      <Icon className={busy ? 'spin' : undefined} aria-hidden /><div>{children}</div>
    </div>
  );
}

/** 조회 실패를 알린다. 앞서 받은 값이 화면에 남아 있으면 최신이 아님을 밝힌다. */
export function QueryError({ query }: { query: Query<unknown> }) {
  if (!query.error) return null;
  return (
    <Notice tone="bad">
      {query.error.message}{query.data !== undefined && ' 아래 내용은 마지막으로 받은 값이며 최신이 아닐 수 있습니다.'}{' '}
      <button type="button" className="link" onClick={query.reload}>다시 조회</button>
    </Notice>
  );
}

export const Loading = ({ text = '불러오는 중입니다.' }: { text?: string }) =>
  <div className="loading" role="status"><LoaderCircle className="spin" aria-hidden />{text}</div>;

export const Empty = ({ icon: Icon, title, children }: { icon: LucideIcon; title: string; children?: ReactNode }) =>
  <div className="empty"><Icon aria-hidden /><strong>{title}</strong>{children && <p>{children}</p>}</div>;

/** 평소에는 필요 없는 정보를 접어 둔다. */
export const More = ({ summary, open, children, onOpen }: { summary: ReactNode; open?: boolean; children: ReactNode; onOpen?: (open: boolean) => void }) => (
  <details className="more" open={open} onToggle={(e) => onOpen?.(e.currentTarget.open)}>
    <summary><ChevronDown aria-hidden />{summary}</summary><div>{children}</div>
  </details>
);

export function Field({ label, optional, hint, error, children }: { label: string; optional?: boolean; hint?: ReactNode; error?: string | false; children: ReactNode }) {
  return (
    <label className="field">
      <span>{label}{optional && <em>선택</em>}</span>{children}
      {error ? <small className="error">{error}</small> : hint && <small>{hint}</small>}
    </label>
  );
}

/** 예/아니요처럼 둘 이상 중 하나를 반드시 고르는 항목. 기본값을 두지 않아 확인 없이 지나칠 수 없다. */
export function Choice<T extends string>({ legend, name, options, value, onChange }: {
  legend: string; name: string; options: readonly (readonly [key: T, label: string, tone?: 'good' | 'bad'])[]; value: T | null; onChange: (value: T) => void;
}) {
  return (
    <fieldset className="choice">
      <legend>{legend}</legend>
      <div>
        {options.map(([key, label, tone]) => (
          <label key={key} data-tone={tone}>
            <input type="radio" name={name} required checked={value === key} onChange={() => onChange(key)} />
            <span>{value === key && <Check aria-hidden />}{label}</span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

export function PasswordInput({ label, value, onChange, autoFocus }: { label: string; value: string; onChange: (value: string) => void; autoFocus?: boolean }) {
  const [shown, setShown] = useState(false);
  const Icon = shown ? EyeOff : Eye;
  return (
    <span className="password">
      <input type={shown ? 'text' : 'password'} aria-label={label} autoComplete="current-password" required autoFocus={autoFocus}
        value={value} onChange={(e) => onChange(e.target.value)} />
      <button type="button" className="icon" aria-label={shown ? '입력 내용 가리기' : '입력 내용 보기'} onClick={() => setShown(!shown)}><Icon aria-hidden /></button>
    </span>
  );
}

/** 인계의 4단계 중 어디까지 왔는지 보여준다. */
export function Steps({ handover: h, compact }: { handover: HandoverAsset; compact?: boolean }) {
  const done = completedSteps(h);
  const stopped = h.status === 'CANCELLED' || h.status === 'DISPUTED';
  if (compact) {
    return <span className="dots" data-state={h.status} role="img" aria-label={`4단계 중 ${done}단계 완료`}>{STEPS.map((s, i) => <i key={s} data-done={i < done || undefined} />)}</span>;
  }
  return (
    <ol className="steps" data-state={h.status} aria-label="진행 단계">
      {STEPS.map((step, i) => {
        const state = i < done ? 'done' : i === done && !stopped ? 'now' : 'todo';
        const approvals = Number(!!h.approvals.terminal) + Number(!!h.approvals.carrier);
        return (
          <li key={step} data-step={state} aria-current={state === 'now' ? 'step' : undefined}>
            <b>{state === 'done' ? <Check aria-hidden /> : i + 1}</b>
            <span>{step}{i === 2 && approvals === 1 && <small> 1/2</small>}</span>
          </li>
        );
      })}
    </ol>
  );
}

/** datetime-local 입력값(이 PC의 시간대)을 원장 형식으로 바꾼다. */
export const toReportedAt = (local: string): string | null => (local ? new Date(local).toISOString() : null);
export const ReportedAt = ({ value, onChange }: { value: string; onChange: (value: string) => void }) => (
  <Field label="현장 신고 시각" optional hint="실제로 확인한 시각이 지금과 다를 때 적어 주세요. 기록이 저장된 시각은 자동으로 따로 남습니다.">
    <input type="datetime-local" value={value} onChange={(e) => onChange(e.target.value)} />
  </Field>
);
