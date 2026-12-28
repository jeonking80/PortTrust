// 봉인·파손 판정 (기획서 2.1의 2단계)
import type { HandoverAsset, ObservedCheck } from '../../shared/src';
import { reject } from './errors';
import type { CheckInput } from './input';

/** 파손 입력의 모순을 거부하고 봉인 일치 여부를 직접 계산한다. */
export function evaluateCheck(handover: HandoverAsset, input: CheckInput): ObservedCheck {
  const reported = handover.terminalCheck.exteriorDamage;
  if (input.additionalDamage && !input.exteriorDamage) {
    reject('INVALID_CHECK_INPUT', '추가 파손이 있으면 외관 파손도 true여야 합니다.');
  }
  if (!reported && input.exteriorDamage && !input.additionalDamage) {
    reject('INVALID_CHECK_INPUT', '터미널이 신고하지 않은 파손은 추가 파손으로 표시해야 합니다.');
  }
  return {
    observedSealNo: input.observedSealNo,
    sealMatched: input.observedSealNo === handover.sealNo,
    sealIntact: input.sealIntact,
    exteriorDamage: input.exteriorDamage,
    additionalDamage: input.additionalDamage,
    doorLockOk: input.doorLockOk,
    reportedAt: input.reportedAt,
  };
}

/** 터미널 신고와 비교해 새로 발견된 이상 항목. 비어 있으면 정상 인계할 수 있다. */
export function findAbnormalities({ terminalCheck: t }: HandoverAsset, c: ObservedCheck): string[] {
  return [
    !c.sealMatched && '봉인번호 불일치',
    t.sealIntact && !c.sealIntact && '봉인 훼손',
    c.additionalDamage && '추가 파손',
    t.doorLockOk && !c.doorLockOk && '도어 잠금 이상',
  ].filter((v): v is string => v !== false);
}
