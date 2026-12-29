// 여러 계층이 똑같이 적용해야 하는 형식 규칙
import { CARRIER_MSP, TERMINAL_MSP, type HandoverAsset, type ObservedCheck } from './types';

/** ISO 6346: 소유자 코드 3자 + 장비 구분 U/J/Z + 일련번호 6자 + 체크디지트 */
export function isValidContainerNo(containerNo: string): boolean {
  if (!/^[A-Z]{3}[UJZ]\d{7}$/.test(containerNo)) return false;
  let sum = 0;
  for (let i = 0; i < 10; i++) {
    const code = containerNo.charCodeAt(i);
    let value = code - 48; // 숫자
    if (code >= 65) {
      value = code - 55; // A=10부터 시작하되 11의 배수(11, 22, 33)는 건너뛴다.
      value += Math.floor((value - 1) / 10);
    }
    sum += value * 2 ** i;
  }
  return (sum % 11) % 10 === Number(containerNo[10]);
}

export const normalizeSealNo = (sealNo: string): string => sealNo.trim().toUpperCase();
export const isValidSealNo = (normalized: string): boolean => /^[A-Z0-9]{6,20}$/.test(normalized);

export const isSha256Hex = (s: string): boolean => /^[0-9a-f]{64}$/.test(s);

export const EVIDENCE_MIME_TYPES: readonly string[] = ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'];
export const EVIDENCE_MAX_BYTES = 10 * 1024 * 1024;

const ORG_SLUGS: Record<string, string> = { [TERMINAL_MSP]: 'terminal', [CARRIER_MSP]: 'carrier' };

export function contentAddressedKey(uploadedByMsp: string, sha256Hash: string): string {
  const slug = ORG_SLUGS[uploadedByMsp];
  if (!slug) throw new Error(`알 수 없는 조직입니다: ${uploadedByMsp}`);
  return `${slug}/${sha256Hash.slice(0, 2)}/${sha256Hash}`;
}

/** 터미널 신고와 비교해 새로 발견된 이상 항목. 비어 있으면 정상 인계할 수 있다. */
export function findAbnormalities({ terminalCheck: t }: Pick<HandoverAsset, 'terminalCheck'>, c: Omit<ObservedCheck, 'reportedAt'>): string[] {
  return [
    !c.sealMatched && '봉인번호 불일치',
    t.sealIntact && !c.sealIntact && '봉인 훼손',
    c.additionalDamage && '추가 파손',
    t.doorLockOk && !c.doorLockOk && '도어 잠금 이상',
  ].filter((v): v is string => v !== false);
}
