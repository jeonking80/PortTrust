// 입력 형식 검사 (검사 순서 ②). 원장을 읽지 않고 판단할 수 있는 것만 다룬다.
import {
  contentAddressedKey, EVIDENCE_MAX_BYTES, EVIDENCE_MIME_TYPES, isSha256Hex, normalizeSealNo,
  type EvidenceMeta, type EvidenceStage, type TerminalCheck,
} from '../../shared/src';
import { reject, type ErrorCode } from './errors';
import type { Caller } from './identity';

type Fields = Record<string, unknown>;

export function asObject(value: unknown, name: string, allowed: string[], code: ErrorCode = 'INVALID_INPUT'): Fields {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) reject(code, `${name}: 객체가 필요합니다.`);
  const unknown = Object.keys(value).filter((k) => !allowed.includes(k));
  if (unknown.length) reject(code, `${name}: 알 수 없는 필드 ${unknown.join(', ')}`);
  return value as Fields;
}

export function parseJson(json: string, name: string, allowed: string[]): Fields {
  let value: unknown;
  try {
    value = JSON.parse(json);
  } catch {
    reject('INVALID_INPUT', `${name}: JSON 형식이 아닙니다.`);
  }
  return asObject(value, name, allowed);
}

function bool(o: Fields, key: string): boolean {
  const v = o[key];
  if (typeof v !== 'boolean') reject('INVALID_CHECK_INPUT', `${key}: true 또는 false가 필요합니다.`);
  return v;
}

/** 앞뒤 공백을 뺀 문자열. min이 0이면 빈 문자열을 허용한다. */
export function text(value: unknown, name: string, min: number, max: number): string {
  if (typeof value !== 'string') reject('INVALID_INPUT', `${name}: 문자열이 필요합니다.`);
  const s = value.trim();
  if (s.length < min || s.length > max) reject('INVALID_INPUT', `${name}: ${min}~${max}자여야 합니다.`);
  return s;
}

/** 키 구분자(:)가 들어가지 않는 식별자 */
export function identifier(value: unknown, name: string): string {
  if (typeof value !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(value)) {
    reject('INVALID_INPUT', `${name}: 영문·숫자·._- 1~64자여야 합니다.`);
  }
  return value;
}

/** 정정 ID는 `{handoverId}:{seq}`이다. */
export function correctionIdentifier(value: unknown): string {
  if (typeof value !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}:[1-9]\d{0,8}$/.test(value)) {
    reject('INVALID_INPUT', 'correctionId: {handoverId}:{순번} 형식이어야 합니다.');
  }
  return value;
}

export function sha256Hex(value: unknown, name: string): string {
  if (typeof value !== 'string' || !isSha256Hex(value)) reject('INVALID_INPUT', `${name}: 소문자 64자리 16진수여야 합니다.`);
  return value;
}

/** 현장 신고 시각. 참고용 값이며 입력하지 않으면 null로 고정한다. */
function reportedAt(o: Fields): string | null {
  const v = o.reportedAt ?? null;
  if (v === null) return null;
  if (typeof v !== 'string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d{1,3})?(Z|[+-]\d\d:\d\d)$/.test(v) || Number.isNaN(Date.parse(v))) {
    reject('INVALID_CHECK_INPUT', 'reportedAt: 시간대가 있는 ISO-8601 시각이어야 합니다.');
  }
  return v;
}

export function terminalCheckInput(value: unknown): TerminalCheck {
  const o = asObject(value, 'terminalCheck',
    ['exteriorDamage', 'doorLockOk', 'sealIntact', 'floorClean', 'notes', 'reportedAt'], 'INVALID_CHECK_INPUT');
  return {
    exteriorDamage: bool(o, 'exteriorDamage'),
    doorLockOk: bool(o, 'doorLockOk'),
    sealIntact: bool(o, 'sealIntact'),
    floorClean: bool(o, 'floorClean'),
    notes: text(o.notes ?? '', 'notes', 0, 1000),
    reportedAt: reportedAt(o),
  };
}

export interface CheckInput {
  observedSealNo: string;
  sealIntact: boolean;
  exteriorDamage: boolean;
  additionalDamage: boolean;
  doorLockOk: boolean;
  reportedAt: string | null;
}

/** 운송사 현장 확인 공통 항목. 클라이언트가 보낸 sealMatched는 읽지 않는다. */
export function checkInput(value: unknown, name: string, extra: string[] = []): { check: CheckInput; raw: Fields } {
  const raw = asObject(value, name, ['observedSealNo', 'sealMatched', 'sealIntact', 'exteriorDamage',
    'additionalDamage', 'doorLockOk', 'reportedAt', ...extra], 'INVALID_CHECK_INPUT');
  return {
    raw,
    check: {
      // 봉인이 없거나 읽을 수 없는 경우도 사실대로 남겨야 하므로 형식은 제한하지 않는다.
      observedSealNo: normalizeSealNo(text(raw.observedSealNo, 'observedSealNo', 0, 64)),
      sealIntact: bool(raw, 'sealIntact'),
      exteriorDamage: bool(raw, 'exteriorDamage'),
      additionalDamage: bool(raw, 'additionalDamage'),
      doorLockOk: bool(raw, 'doorLockOk'),
      reportedAt: reportedAt(raw),
    },
  };
}

/** 증빙 메타. 단계·업로드 기관·시각은 클라이언트가 정할 수 없다. */
export function evidencesInput(value: unknown, stage: EvidenceStage, caller: Caller, min: number): EvidenceMeta[] {
  const list = value ?? [];
  if (!Array.isArray(list) || list.length < min || list.length > 20) {
    reject('INVALID_INPUT', `evidences: ${min}~20건이어야 합니다.`);
  }
  const evidences = list.map((item): EvidenceMeta => {
    const o = asObject(item, 'evidences', ['evidenceId', 'fileName', 'mimeType', 'sizeBytes', 'sha256Hash', 'contentAddressedKey']);
    const fileName = text(o.fileName, 'fileName', 1, 255);
    if (/[/\\\u0000-\u001f]/.test(fileName) || fileName === '.' || fileName === '..') {
      reject('INVALID_INPUT', 'fileName: 경로나 제어 문자를 포함할 수 없습니다.');
    }
    if (typeof o.mimeType !== 'string' || !EVIDENCE_MIME_TYPES.includes(o.mimeType)) {
      reject('INVALID_INPUT', `mimeType: ${EVIDENCE_MIME_TYPES.join(', ')}만 허용합니다.`);
    }
    if (!Number.isInteger(o.sizeBytes) || (o.sizeBytes as number) < 1 || (o.sizeBytes as number) > EVIDENCE_MAX_BYTES) {
      reject('INVALID_INPUT', `sizeBytes: 1~${EVIDENCE_MAX_BYTES}이어야 합니다.`);
    }
    const sha256Hash = sha256Hex(o.sha256Hash, 'sha256Hash');
    if (o.contentAddressedKey !== contentAddressedKey(caller.orgMsp, sha256Hash)) {
      reject('INVALID_INPUT', 'contentAddressedKey: 업로드 기관·해시와 일치하지 않습니다.');
    }
    return {
      evidenceId: identifier(o.evidenceId, 'evidenceId'),
      stage,
      fileName,
      mimeType: o.mimeType,
      sizeBytes: o.sizeBytes as number,
      sha256Hash,
      contentAddressedKey: o.contentAddressedKey as string,
      uploadedByMsp: caller.orgMsp,
      txProposalTime: caller.txProposalTime,
    };
  });
  if (new Set(evidences.map((e) => e.evidenceId)).size !== evidences.length) {
    reject('INVALID_INPUT', 'evidences: evidenceId가 중복됩니다.');
  }
  return evidences;
}
