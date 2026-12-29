// 여러 화면이 함께 쓰는 작은 표시 요소
import type { ReactNode } from 'react';
import { formatTime, type Tone } from './labels';
import type { Query } from './session';

export const Badge = ({ label: [text, tone], title }: { label: readonly [string, Tone]; title?: string }) =>
  <span className="badge" data-tone={tone} title={title}>{text}</span>;

export const Time = ({ iso }: { iso: string }) => <time dateTime={iso} title={iso}>{formatTime(iso)}</time>;

/** 긴 해시와 거래 ID. 앞부분만 보이고 전체 값은 선택하거나 마우스를 올려 볼 수 있다. */
export const Hash = ({ value }: { value: string | null | undefined }) =>
  value ? <code className="hash" title={value}>{value}</code> : <span>-</span>;

const ACTIONS: Record<string, string> = {
  register: '반출 등록', cancel: '반출 취소', check: '현장 확인', approve: '업무 승인', dispute: '이의 제기',
  propose: '정정 제안', accept: '정정 합의', reject: '정정 반려', withdraw: '정정 철회',
};
/** 이 화면이 만든 요청 번호(작업.인계 번호.무작위 값)는 풀어서 보여주고, 다른 도구가 만든 번호는 그대로 둔다. */
export function RequestId({ value }: { value: string }) {
  const [, action, handoverId, unique] = /^([a-z]+)\.(.+)\.([0-9a-f-]{36})$/.exec(value) ?? [];
  if (!ACTIONS[action]) return <span title={value}>{value}</span>;
  return <span title={value}>{ACTIONS[action]}<br /><small>{handoverId} · {unique.slice(0, 8)}</small></span>;
}

export const Notice = ({ tone, children }: { tone: Tone; children: ReactNode }) =>
  <div className="notice" data-tone={tone} role={tone === 'bad' ? 'alert' : 'status'}>{children}</div>;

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

export function Field({ label, hint, children }: { label: string; hint?: ReactNode; children: ReactNode }) {
  return <label className="field"><span>{label}</span>{children}{hint && <small>{hint}</small>}</label>;
}

/** 예/아니요처럼 둘 이상 중 하나를 반드시 고르는 항목. 기본값을 두지 않아 확인 없이 지나칠 수 없다. */
export function Choice<T extends string>({ legend, name, options, value, onChange }: {
  legend: string; name: string; options: readonly (readonly [T, string])[]; value: T | null; onChange: (value: T) => void;
}) {
  return (
    <fieldset className="choice">
      <legend>{legend}</legend>
      {options.map(([key, label]) => (
        <label key={key}><input type="radio" name={name} required checked={value === key} onChange={() => onChange(key)} />{label}</label>
      ))}
    </fieldset>
  );
}

/** datetime-local 입력값(이 PC의 시간대)을 원장 형식으로 바꾼다. */
export const toReportedAt = (local: string): string | null => (local ? new Date(local).toISOString() : null);
export const ReportedAt = ({ value, onChange }: { value: string; onChange: (value: string) => void }) => (
  <Field label="현장 신고 시각 (선택)" hint="실제로 확인한 시각입니다. 원장에 자동으로 남는 거래 제안 시각과 따로 표시됩니다.">
    <input type="datetime-local" value={value} onChange={(e) => onChange(e.target.value)} />
  </Field>
);
