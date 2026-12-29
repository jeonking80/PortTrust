// 화면에 보여줄 작업과 값의 규칙. 최종 판단은 언제나 체인코드가 한다.
import { CARRIER_MSP, TERMINAL_MSP, type CorrectionRecord, type HandoverAsset } from '../../shared/src';
import type { OrgPortal } from './api';

export const MSP: Record<OrgPortal, string> = { terminal: TERMINAL_MSP, carrier: CARRIER_MSP };

export type Action = 'cancel' | 'check' | 'approve' | 'dispute' | 'propose' | 'decide' | 'withdraw' | 'reregister';

/** 현재 상태에서 이 조직이 할 수 있는 작업 (기획서 2.2) */
export function availableActions(org: OrgPortal, h: HandoverAsset, active: CorrectionRecord | null): Action[] {
  switch (h.status) {
    case 'REGISTERED': return org === 'terminal' ? ['cancel'] : ['check'];
    case 'CARRIER_CHECKED': return org === 'terminal' ? ['approve', 'dispute'] : ['approve', 'check', 'dispute'];
    case 'PARTIALLY_APPROVED': return h.approvals[org] ? ['dispute'] : ['approve', 'dispute'];
    case 'HANDED_OVER': return ['dispute'];
    case 'DISPUTED':
      if (!h.activeCorrectionId) return ['propose'];
      if (active?.correctionId !== h.activeCorrectionId) return []; // 정정 내용을 아직 못 읽었다.
      return active.proposedBy.orgMsp === MSP[org] ? ['withdraw'] : ['decide'];
    case 'CANCELLED': return org === 'terminal' && !h.supersededByHandoverId ? ['reregister'] : [];
  }
}

export interface Field { key: string; label: string; yes?: string; no?: string }

/** 인계의 핵심 필드. 정정 제안의 adjustedFields는 이 key를 그대로 쓴다. */
export const FIELDS: readonly Field[] = [
  { key: 'containerNo', label: '컨테이너 번호' },
  { key: 'sealNo', label: '봉인번호' },
  { key: 'assignedCarrierMsp', label: '배정 운송사' },
  { key: 'assignedDriverId', label: '배정 기사' },
  { key: 'terminalCheck.exteriorDamage', label: '터미널 확인 · 외관 파손', yes: '있음', no: '없음' },
  { key: 'terminalCheck.doorLockOk', label: '터미널 확인 · 도어 잠금', yes: '정상', no: '이상' },
  { key: 'terminalCheck.sealIntact', label: '터미널 확인 · 봉인 상태', yes: '온전', no: '훼손' },
  { key: 'terminalCheck.floorClean', label: '터미널 확인 · 바닥 청결', yes: '깨끗함', no: '오염' },
  { key: 'terminalCheck.notes', label: '터미널 확인 · 특이사항' },
  { key: 'carrierCheck.observedSealNo', label: '운송사 확인 · 봉인번호' },
  { key: 'carrierCheck.sealMatched', label: '운송사 확인 · 봉인번호 일치', yes: '일치', no: '불일치' },
  { key: 'carrierCheck.sealIntact', label: '운송사 확인 · 봉인 상태', yes: '온전', no: '훼손' },
  { key: 'carrierCheck.exteriorDamage', label: '운송사 확인 · 외관 파손', yes: '있음', no: '없음' },
  { key: 'carrierCheck.additionalDamage', label: '운송사 확인 · 추가 파손', yes: '있음', no: '없음' },
  { key: 'carrierCheck.doorLockOk', label: '운송사 확인 · 도어 잠금', yes: '정상', no: '이상' },
  { key: 'carrierCheck.notes', label: '운송사 확인 · 특이사항' },
  { key: 'carrierCheck.checkedByDriverId', label: '운송사 확인 · 확인한 기사' },
];

export function valueAt(source: object, key: string): unknown {
  return key.split('.').reduce<unknown>((o, k) => (o as Record<string, unknown> | null)?.[k], source);
}

export function displayValue(field: Field | undefined, value: unknown): string {
  if (typeof value === 'boolean') return field?.yes && field.no ? (value ? field.yes : field.no) : value ? '예' : '아니요';
  if (value === null || value === undefined || value === '') return '-';
  return typeof value === 'string' ? value : JSON.stringify(value);
}

export interface FieldRow { key: string; label: string; original: string; agreed: string | null }

/** 원본과 합의한 정정값을 나란히 놓는다. 원본은 바꾸지 않는다(기획서 2.3 B). */
export function fieldRows(h: HandoverAsset, resolved: CorrectionRecord | null): FieldRow[] {
  const adjusted = resolved?.status === 'CORRECTION_ACCEPTED' ? resolved.proposedChanges.adjustedFields : {};
  const known = FIELDS.filter((f) => h.carrierCheck || !f.key.startsWith('carrierCheck.') || Object.hasOwn(adjusted, f.key));
  return [
    ...known.map((f) => ({
      key: f.key, label: f.label, original: displayValue(f, valueAt(h, f.key)),
      agreed: Object.hasOwn(adjusted, f.key) ? displayValue(f, adjusted[f.key]) : null,
    })),
    // 다른 화면이나 도구가 보낸 항목도 빠뜨리지 않는다.
    ...Object.keys(adjusted).filter((key) => !FIELDS.some((f) => f.key === key)).map((key) => ({
      key, label: key, original: displayValue(undefined, valueAt(h, key)), agreed: displayValue(undefined, adjusted[key]),
    })),
  ];
}
