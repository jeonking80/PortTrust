import { useEffect, useRef, useState, type DragEvent } from 'react';
import { Camera, FileText, LoaderCircle, X } from 'lucide-react';
import { EVIDENCE_MAX_BYTES, EVIDENCE_MIME_TYPES } from '../../shared/src';
import { call, type ApiFailure, type EvidenceInput } from './api';
import { isExpired, usePortal } from './session';
import { Notice } from './ui';

/** 파일을 먼저 올리고, 서버가 계산한 해시를 거래에 넣을 증빙 정보로 돌려준다. */
export function EvidenceUpload({ label, hint, value, onChange }: { label: string; hint: string; value: EvidenceInput[]; onChange: (value: EvidenceInput[]) => void }) {
  const { portal, expire } = usePortal();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [over, setOver] = useState(false);
  // 방금 고른 파일의 미리보기. 원장에 보내는 값과 섞이지 않게 따로 둔다.
  const previews = useRef(new Map<string, string>());
  useEffect(() => { const urls = previews.current; return () => urls.forEach((url) => URL.revokeObjectURL(url)); }, []);

  const add = async (files: File[]) => {
    if (busy || !files.length) return;
    setBusy(true);
    setError(null);
    const added = [...value];
    for (const file of files) {
      try {
        if (!EVIDENCE_MIME_TYPES.includes(file.type)) throw new Error('JPG, PNG, WebP, PDF만 올릴 수 있습니다.');
        if (file.size === 0 || file.size > EVIDENCE_MAX_BYTES) throw new Error('1바이트 이상 10MB 이하의 파일만 올릴 수 있습니다.');
        const { data } = await call<Omit<EvidenceInput, 'evidenceId'>>(portal, 'POST', `/evidences?${new URLSearchParams({ fileName: file.name })}`, { file });
        const evidenceId = `EV-${crypto.randomUUID()}`;
        if (file.type.startsWith('image/')) previews.current.set(evidenceId, URL.createObjectURL(file));
        added.push({ evidenceId, ...data });
      } catch (failure) {
        if (isExpired(failure)) return expire();
        setError(`${file.name}: ${(failure as ApiFailure).message}`);
        break;
      }
    }
    onChange(added);
    setBusy(false);
  };
  const drag = (inside: boolean) => (e: DragEvent) => { e.preventDefault(); setOver(inside); };
  return (
    <div className="upload">
      <div className="tiles">
        {value.map((e) => (
          <figure key={e.evidenceId}>
            {previews.current.has(e.evidenceId) ? <img src={previews.current.get(e.evidenceId)} alt="" /> : <FileText aria-hidden />}
            <figcaption>{e.fileName}</figcaption>
            <button type="button" className="icon" aria-label={`${e.fileName} 빼기`} onClick={() => onChange(value.filter((x) => x !== e))}><X aria-hidden /></button>
          </figure>
        ))}
        <label className="drop" data-over={over || undefined} onDragOver={drag(true)} onDragLeave={drag(false)}
          onDrop={(e) => { drag(false)(e); void add([...e.dataTransfer.files]); }}>
          {busy ? <LoaderCircle className="spin" aria-hidden /> : <Camera aria-hidden />}
          <strong>{label}</strong><small role={busy ? 'status' : undefined}>{busy ? '올리는 중…' : hint}</small>
          <input type="file" multiple accept={EVIDENCE_MIME_TYPES.join(',')} disabled={busy}
            onChange={(e) => { const files = [...(e.target.files ?? [])]; e.target.value = ''; void add(files); /* 같은 파일을 다시 고를 수 있게 비운다. */ }} />
        </label>
      </div>
      {error && <Notice tone="bad">{error}</Notice>}
    </div>
  );
}
