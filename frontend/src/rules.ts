// 화면에 보여줄 작업과 값의 규칙. 최종 판단은 언제나 체인코드가 한다.
import { CARRIER_MSP, TERMINAL_MSP, type CorrectionRecord, type HandoverAsset } from '../../shared/src';
import type { OrgPortal, Portal } from './api';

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

export interface Cell { key: string; text: string; tone: 'good' | 'bad' | null; agreed: string | null }
export interface Comparison {
  /** 컨테이너와 배정 정보 */
  facts: (Cell & { label: string })[];
  /** 같은 항목에 대한 양측의 확인. 그 기관이 확인하지 않는 항목은 null이다. */
  rows: { label: string; terminal: Cell | null; carrier: Cell | null; differs: boolean }[];
  /** 위에 자리가 없는 정정 항목. 다른 화면이나 도구가 보낸 것도 빠뜨리지 않는다. */
  others: (Cell & { label: string })[];
}

const FACTS = ['containerNo', 'assignedCarrierMsp', 'assignedDriverId', 'carrierCheck.checkedByDriverId'];
const PAIRS: readonly (readonly [label: string, terminal: string | null, carrier: string | null])[] = [
  ['봉인번호', 'sealNo', 'carrierCheck.observedSealNo'],
  ['봉인 상태', 'terminalCheck.sealIntact', 'carrierCheck.sealIntact'],
  ['외관 파손', 'terminalCheck.exteriorDamage', 'carrierCheck.exteriorDamage'],
  ['추가 파손', null, 'carrierCheck.additionalDamage'],
  ['도어 잠금', 'terminalCheck.doorLockOk', 'carrierCheck.doorLockOk'],
  ['바닥 청결', 'terminalCheck.floorClean', null],
  ['특이사항', 'terminalCheck.notes', 'carrierCheck.notes'],
];
const isDamage = (key: string) => key.endsWith('Damage');

/** 양측이 확인한 값을 나란히 놓고, 합의한 정정값을 원본과 함께 보여준다. 원본은 바꾸지 않는다(기획서 2.3 B). */
export function compare(h: HandoverAsset, resolved: CorrectionRecord | null): Comparison {
  const adjusted = resolved?.status === 'CORRECTION_ACCEPTED' ? resolved.proposedChanges.adjustedFields : {};
  const cell = (key: string): Cell => {
    const field = FIELDS.find((f) => f.key === key);
    const value = valueAt(h, key);
    return {
      key, text: displayValue(field, value),
      tone: typeof value === 'boolean' && field ? (value === isDamage(key) ? 'bad' : 'good') : null,
      agreed: Object.hasOwn(adjusted, key) ? displayValue(field, adjusted[key]) : null,
    };
  };
  const labelled = (key: string) => ({ label: FIELDS.find((f) => f.key === key)?.label ?? key, ...cell(key) });
  const placed = new Set([...FACTS, ...PAIRS.flatMap(([, t, c]) => [t, c])]);
  return {
    facts: FACTS.filter((key) => h.carrierCheck || !key.startsWith('carrierCheck.') || Object.hasOwn(adjusted, key)).map(labelled),
    rows: PAIRS.map(([label, t, c]) => {
      const [terminal, carrier] = [t ? cell(t) : null, c ? cell(c) : null];
      return { label, terminal, carrier, differs: label !== '특이사항' && !!h.carrierCheck && !!terminal && !!carrier && terminal.text !== carrier.text };
    }),
    others: Object.keys(adjusted).filter((key) => !placed.has(key)).map(labelled),
  };
}

/** 터미널이 반출할 때 이미 신고한 문제 */
export function reportedProblems({ terminalCheck: t }: HandoverAsset): string[] {
  return [t.exteriorDamage && '외관 파손', !t.sealIntact && '봉인 훼손', !t.doorLockOk && '도어 잠금 이상', !t.floorClean && '바닥 오염']
    .filter((v): v is string => v !== false);
}

export interface NextStep {
  /** me: 내가 할 일, other: 상대를 기다림, talk: 정정 협의 중, done: 끝남 */
  turn: 'me' | 'other' | 'talk' | 'done';
  /** 목록에 쓰는 짧은 말 */
  short: string;
  title: string;
  detail: string;
}

// 상대 기관을 문장에 넣을 때 쓰는 말
const COUNTERPART: Record<Portal, { name: string; topic: string; subject: string }> = {
  terminal: { name: '운송사', topic: '운송사는', subject: '운송사가' },
  carrier: { name: '터미널', topic: '터미널은', subject: '터미널이' },
  monitor: { name: '상대', topic: '상대는', subject: '상대가' },
};

/** 지금 누가 무엇을 할 차례인가. active는 진행 중인 정정이며 목록에서는 알 수 없어 null을 넘긴다. */
export function nextStep(portal: Portal, h: HandoverAsset, active: CorrectionRecord | null): NextStep {
  const step = (turn: NextStep['turn'], short: string, title: string, detail: string): NextStep => ({ turn, short, title, detail });
  const other = COUNTERPART[portal];
  switch (h.status) {
    case 'REGISTERED':
      return portal === 'carrier'
        ? step('me', '현장 확인하기', '컨테이너를 직접 확인해 주세요', '봉인번호와 상태를 눈으로 보고 입력하면 됩니다.')
        : step('other', '기사 확인 대기', '운송 기사의 현장 확인을 기다리고 있습니다', '기사가 봉인과 외관을 확인하면 양측이 승인할 수 있습니다.');
    case 'CARRIER_CHECKED':
      return portal === 'monitor'
        ? step('other', '양측 승인 대기', '양측의 승인을 기다리고 있습니다', '현장 확인이 끝났습니다.')
        : step('me', '승인하기', '내용을 확인하고 승인해 주세요', '양측이 모두 승인하면 인계가 끝납니다. 첫 승인 뒤에는 내용을 고칠 수 없습니다.');
    case 'PARTIALLY_APPROVED': {
      const waiting = h.approvals.terminal ? '운송사' : '터미널';
      if (portal === 'monitor' || h.approvals[portal]) {
        return step('other', `${waiting} 승인 대기`, `${waiting}의 승인을 기다리고 있습니다`, '한쪽만 승인한 상태이며 인계는 아직 끝나지 않았습니다.');
      }
      return step('me', '승인하기', '내용을 확인하고 승인해 주세요', `${other.topic} 이미 승인했습니다. 승인하면 인계가 끝납니다.`);
    }
    case 'HANDED_OVER':
      return step('done', '완료', '인계가 끝났습니다', '양측이 같은 내용에 승인했습니다. 기록은 고칠 수 없습니다.');
    case 'DISPUTED':
      if (!h.activeCorrectionId) {
        return portal === 'monitor'
          ? step('talk', '정정안 대기', '정정안을 기다리고 있습니다', '어느 쪽이든 정정안을 제안할 수 있습니다.')
          : step('talk', '정정안 제안하기', '어떻게 해결할지 제안해 주세요', `제안한 내용에 ${other.subject} 동의하면 해결됩니다.`);
      }
      if (portal === 'monitor' || active?.correctionId !== h.activeCorrectionId) {
        return step('talk', '정정안 협의 중', '정정안을 협의하고 있습니다', '한쪽이 제안한 내용에 상대가 답할 차례입니다.');
      }
      return active.proposedBy.orgMsp === MSP[portal]
        ? step('other', '정정안 답변 대기', `${other.name}의 답변을 기다리고 있습니다`, '보낸 정정안에 상대가 동의하면 해결됩니다.')
        : step('me', '정정안 확인하기', `${other.subject} 보낸 정정안을 확인해 주세요`, '동의하면 바로 해결되고, 반려하면 다시 협의합니다.');
    case 'CANCELLED':
      return step('done', '취소됨', '취소된 인계입니다', h.supersededByHandoverId ? '새 인계로 다시 등록되었습니다.' : '더 이상 진행되지 않습니다.');
  }
}

export const STEPS = ['반출 등록', '현장 확인', '양측 승인', '인계 완료'] as const;
/** 끝난 단계 수 */
export function completedSteps(h: HandoverAsset): number {
  if (h.approvals.terminal && h.approvals.carrier) return 4;
  return h.carrierCheck ? 2 : 1;
}

/** 공백과 하이픈을 섞어 적은 번호도 받아들인다. */
export const normalizeContainerNo = (value: string): string => value.replace(/[\s-]/g, '').toUpperCase();
