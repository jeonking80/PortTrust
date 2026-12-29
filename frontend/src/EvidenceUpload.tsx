import { useState, type ChangeEvent } from 'react';
import { EVIDENCE_MAX_BYTES, EVIDENCE_MIME_TYPES } from '../../shared/src';
import { call, type ApiFailure, type EvidenceInput } from './api';
import { isExpired, usePortal } from './session';
import { Hash, Notice } from './ui';

/** 파일을 먼저 올리고, 서버가 계산한 해시를 거래에 넣을 증빙 정보로 돌려준다. */
export function EvidenceUpload({ label, value, onChange }: { label: string; value: EvidenceInput[]; onChange: (value: EvidenceInput[]) => void }) {
  const { portal, expire } = usePortal();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const onFiles = async (e: ChangeEvent<HTMLInputElement>) => {
    const files = [...(e.target.files ?? [])];
    e.target.value = ''; // 같은 파일을 다시 고를 수 있게 한다.
    setBusy(true);
    setError(null);
    const added = [...value];
    for (const file of files) {
      try {
        if (!EVIDENCE_MIME_TYPES.includes(file.type)) throw new Error('JPG, PNG, WebP, PDF만 올릴 수 있습니다.');
        if (file.size === 0 || file.size > EVIDENCE_MAX_BYTES) throw new Error('1바이트 이상 10MB 이하의 파일만 올릴 수 있습니다.');
        const { data } = await call<Omit<EvidenceInput, 'evidenceId'>>(portal, 'POST', `/evidences?${new URLSearchParams({ fileName: file.name })}`, { file });
        added.push({ evidenceId: `EV-${crypto.randomUUID()}`, ...data });
      } catch (failure) {
        if (isExpired(failure)) return expire();
        setError(`${file.name}: ${(failure as ApiFailure).message}`);
        break;
      }
    }
    onChange(added);
    setBusy(false);
  };
  return (
    <div className="field">
      <label><span>{label}</span>
        <input type="file" multiple accept={EVIDENCE_MIME_TYPES.join(',')} disabled={busy} onChange={onFiles} />
      </label>
      {busy && <small role="status">올리는 중…</small>}
      {error && <Notice tone="bad">{error}</Notice>}
      <ul className="files">
        {value.map((e) => (
          <li key={e.evidenceId}>{e.fileName} <Hash value={e.sha256Hash} />
            <button type="button" className="link" aria-label={`${e.fileName} 빼기`} onClick={() => onChange(value.filter((x) => x !== e))}>빼기</button>
          </li>
        ))}
      </ul>
    </div>
  );
}
