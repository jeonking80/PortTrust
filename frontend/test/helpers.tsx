import { render } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { vi } from 'vitest';
import { CARRIER_MSP, payloadHash, TERMINAL_MSP, type CorrectionRecord, type DisputeRecord, type HandoverAsset } from '../../shared/src';
import { App } from '../src/App';
import type { HandoverView, RequestView } from '../src/api';

export const time = (minute: number) => `2026-12-29T01:${String(minute).padStart(2, '0')}:00.000Z`;
export const actor = (org: 'terminal' | 'carrier', txId: string, minute = 0) => ({
  orgMsp: org === 'terminal' ? TERMINAL_MSP : CARRIER_MSP, enrollmentId: org === 'terminal' ? 'term_op_01' : 'carrier_drv_01',
  certSubject: 'CN', txId, txProposalTime: time(minute),
});

export function handover(over: Partial<HandoverAsset> = {}): HandoverView {
  const h: HandoverAsset = {
    docType: 'handover', handoverId: 'H-1', supersedesHandoverId: null, supersededByHandoverId: null, containerNo: 'CSQU3054383',
    sealNo: 'SL2026BUS001', assignedCarrierMsp: CARRIER_MSP, assignedDriverId: 'carrier_drv_01', status: 'REGISTERED',
    disputedFromStatus: null, activeCorrectionId: null, resolvedCorrectionId: null, disputeSeq: 0, correctionSeq: 0,
    payloadFrozen: false, frozenPayloadHash: null, cancelReason: null,
    terminalCheck: { exteriorDamage: false, doorLockOk: true, sealIntact: true, floorClean: true, notes: '', reportedAt: null },
    carrierCheck: null, evidences: [], approvals: { terminal: null, carrier: null }, txProposalTime: time(0), updatedTxProposalTime: time(0), ...over,
  };
  return { ...h, currentPayloadHash: payloadHash(h) };
}
export const carrierCheck = {
  observedSealNo: 'SL2026BUS001', sealMatched: true, sealIntact: true, exteriorDamage: false, additionalDamage: false,
  doorLockOk: true, notes: '', checkedByDriverId: 'carrier_drv_01', reportedAt: null,
};
export const dispute = (over: Partial<DisputeRecord> = {}): DisputeRecord => ({
  docType: 'dispute', disputeId: 'H-1:1', refHandoverId: 'H-1', seq: 1, raisedFromStatus: 'HANDED_OVER', reason: '문 안쪽 파손',
  observedCheck: null, evidences: [], raisedBy: { ...actor('carrier', 'd1'), role: 'carrier_driver' }, ...over,
});
export const correction = (over: Partial<CorrectionRecord> = {}): CorrectionRecord => ({
  docType: 'correction', correctionId: 'H-1:1', refHandoverId: 'H-1', seq: 1, resolutionType: 'CONFIRM_HANDOVER', status: 'CORRECTION_PROPOSED',
  reason: '오입력', proposedChanges: { summary: '봉인번호 정정', adjustedFields: { sealNo: 'SL2026BUS009' } }, evidenceHash: null,
  proposedBy: actor('terminal', 'c1'), counterPartyDecision: null, withdrawnBy: null, ...over,
});
export const requestView = (over: Partial<RequestView> = {}): RequestView => ({
  ownerEnrollmentId: 'term_op_01', requestId: 'r', txId: 'f'.repeat(64), status: 'COMMITTED', validationCode: 0, errorCode: null,
  reconcileState: 'IDLE', reconcileElapsedValidSec: 0, lastReconcileCheckedAt: null, createdAt: time(0), updatedAt: time(0), ...over,
});

export interface Sent { method: string; path: string; body: any; requestId: string | null }
type Reply = [status: number, body: unknown] | 'network-error' | Promise<[number, unknown]>;
export const apiError = (status: number, code: string): Reply => [status, { error: { code, message: `${code} 설명` } }];

/** 경로별 응답을 정해 화면을 연다. 정하지 않은 조회는 빈 목록(인계 목록은 빈 쪽)으로 답한다. */
export function open(route: string, replies: Record<string, (sent: Sent) => Reply>, user = 'term_op_01') {
  const sent: Sent[] = [];
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    const headers = init.headers as Record<string, string>;
    const request: Sent = {
      method: init.method!, path: url, requestId: headers['Idempotency-Key'] ?? null,
      body: typeof init.body === 'string' ? JSON.parse(init.body) : init.body,
    };
    sent.push(request);
    const key = `${request.method} ${url}`;
    const reply = await (replies[key]?.(request)
      ?? (url.endsWith('/auth/me') ? [200, { userId: 'user', enrollmentId: user }] : request.method !== 'GET' ? [500, null]
        : [200, url.includes('/handovers?') ? { items: [], nextBookmark: null } : []]));
    if (reply === 'network-error') throw new TypeError('Failed to fetch');
    const [status, body] = reply as [number, unknown];
    return typeof body === 'string' ? new Response(body, { status }) : new Response(status === 204 ? null : JSON.stringify(body), { status });
  });
  Object.assign(URL, { createObjectURL: () => 'blob:preview', revokeObjectURL: () => {} }); // jsdom에는 없다
  const view = render(<MemoryRouter initialEntries={[route]}><App /></MemoryRouter>);
  return { ...view, sent, replies, writes: () => sent.filter((s) => s.requestId) };
}
