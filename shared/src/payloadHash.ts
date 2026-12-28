// payloadHash 정규화 규약 (기획서 2.3 C). 규칙을 바꾸면 schemaVersion과 골든 벡터를 함께 올려야 한다.
import { sha256 } from '@noble/hashes/sha2';
import { bytesToHex, utf8ToBytes } from '@noble/hashes/utils';
import type { CarrierCheck, EvidenceMeta, HandoverAsset, TerminalCheck } from './types';

export interface ApprovalSnapshot {
  schemaVersion: 1;
  handoverId: string;
  containerNo: string;
  sealNo: string;
  assignedCarrierMsp: string;
  assignedDriverId: string;
  terminalCheck: TerminalCheck;
  carrierCheck: CarrierCheck | null;
  evidences: Omit<EvidenceMeta, 'txProposalTime'>[];
}

type SnapshotSource = Pick<HandoverAsset,
  'handoverId' | 'containerNo' | 'sealNo' | 'assignedCarrierMsp' | 'assignedDriverId'
  | 'terminalCheck' | 'carrierCheck' | 'evidences'>;

/** 승인 대상 필드만 골라낸다. 허용 필드를 나열하므로 다른 필드가 섞여도 해시가 바뀌지 않는다. */
export function toApprovalSnapshot(h: SnapshotSource): ApprovalSnapshot {
  const t = h.terminalCheck;
  const c = h.carrierCheck;
  return {
    schemaVersion: 1,
    handoverId: h.handoverId,
    containerNo: h.containerNo,
    sealNo: h.sealNo,
    assignedCarrierMsp: h.assignedCarrierMsp,
    assignedDriverId: h.assignedDriverId,
    terminalCheck: {
      exteriorDamage: t.exteriorDamage, doorLockOk: t.doorLockOk, sealIntact: t.sealIntact,
      floorClean: t.floorClean, notes: t.notes, reportedAt: t.reportedAt ?? null,
    },
    carrierCheck: c && {
      observedSealNo: c.observedSealNo, sealMatched: c.sealMatched, sealIntact: c.sealIntact,
      exteriorDamage: c.exteriorDamage, additionalDamage: c.additionalDamage, doorLockOk: c.doorLockOk,
      notes: c.notes, checkedByDriverId: c.checkedByDriverId, reportedAt: c.reportedAt ?? null,
    },
    evidences: h.evidences
      .map((e) => ({
        evidenceId: e.evidenceId, stage: e.stage, fileName: e.fileName, mimeType: e.mimeType,
        sizeBytes: e.sizeBytes, sha256Hash: e.sha256Hash, contentAddressedKey: e.contentAddressedKey,
        uploadedByMsp: e.uploadedByMsp,
      }))
      .sort((a, b) => (a.evidenceId < b.evidenceId ? -1 : a.evidenceId > b.evidenceId ? 1 : 0)),
  };
}

/** 모든 객체의 키를 UTF-16 코드 유닛 순으로 정렬한 공백 없는 JSON. undefined는 허용하지 않는다. */
export function canonicalize(value: unknown): string {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return JSON.stringify(value);
  if (typeof value === 'number' && Number.isFinite(value)) return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalize).join(',')}]`;
  if (typeof value === 'object') {
    const o = value as Record<string, unknown>;
    return `{${Object.keys(o).sort().map((k) => `${JSON.stringify(k)}:${canonicalize(o[k])}`).join(',')}}`;
  }
  throw new TypeError(`정규화할 수 없는 값입니다: ${typeof value}`);
}

export function payloadHash(h: SnapshotSource): string {
  return bytesToHex(sha256(utf8ToBytes(canonicalize(toApprovalSnapshot(h)))));
}
