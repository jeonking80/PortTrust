import type { Context } from 'fabric-contract-api';
import { CARRIER_MSP, TERMINAL_MSP, type Actor, type HandoverAsset } from '../../shared/src';
import { reject } from './errors';

export interface Caller extends Actor {
  role: string;
}

const WRITER_ROLES: Record<string, string> = {
  [TERMINAL_MSP]: 'terminal_operator',
  [CARRIER_MSP]: 'carrier_driver',
};

export const txTime = (ctx: Context): string => ctx.stub.getDateTimestamp().toISOString();

/**
 * 모든 쓰기 함수가 가장 먼저 호출하는 권한 검사 (검사 순서 ①).
 * auditor처럼 쓰기 역할이 아니면 소속과 관계없이 UNAUTHORIZED_ROLE이다.
 */
export function requireWriter(ctx: Context, ...allowedMsps: string[]): Caller {
  const id = ctx.clientIdentity;
  const orgMsp = id.getMSPID();
  const role = id.getAttributeValue('role');
  const enrollmentId = id.getAttributeValue('hf.EnrollmentID');
  if (!role || !enrollmentId || !Object.values(WRITER_ROLES).includes(role)) {
    reject('UNAUTHORIZED_ROLE', '쓰기 권한이 없는 역할입니다.');
  }
  if (!allowedMsps.includes(orgMsp)) reject('WRONG_MSP', `${orgMsp}는 이 작업을 할 수 없습니다.`);
  if (WRITER_ROLES[orgMsp] !== role) reject('UNAUTHORIZED_ROLE', `${orgMsp}에서 사용할 수 없는 역할입니다.`);
  return { orgMsp, enrollmentId, certSubject: id.getID(), role, txId: ctx.stub.getTxID(), txProposalTime: txTime(ctx) };
}

/** 운송사 쪽은 배정된 기사만 쓸 수 있다 (검사 순서 ④). */
export function requireAssignedDriver(caller: Caller, handover: HandoverAsset): void {
  if (caller.orgMsp !== CARRIER_MSP) return;
  if (caller.orgMsp !== handover.assignedCarrierMsp || caller.enrollmentId !== handover.assignedDriverId) {
    reject('UNASSIGNED_DRIVER', '배정된 기사가 아닙니다.');
  }
}

/** 역할이 필요 없는 기록에 남길 주체 정보 */
export function actorOf({ role: _role, ...actor }: Caller): Actor {
  return actor;
}
