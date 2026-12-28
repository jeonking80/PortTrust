// Gate 1: 업무 체인코드를 실제 네트워크에서 확인한다. 규칙의 세부 조합은 단위테스트가 맡고,
// 여기서는 단위테스트로 알 수 없는 것(양측 보증, 인덱스, MVCC, 이력, 오류 전달)을 본다.
import assert from 'node:assert/strict';
import { closeAll, commit, errorText, ok, open, text } from '../gate-0b/client.mjs';

const VALID = 0;
const MVCC_READ_WRITE_CONFLICT = 11;
const run = Date.now().toString(36);
const id = (n) => `G1-${run}-${n}`;
const HASH = 'ab'.repeat(32);
const evidence = (evidenceId, slug) => ({
  evidenceId, fileName: '현장 사진.jpg', mimeType: 'image/jpeg', sizeBytes: 1000, sha256Hash: HASH, contentAddressedKey: `${slug}/ab/${HASH}`,
});
const registration = (containerNo, extra = {}) => JSON.stringify({
  containerNo, sealNo: 'SL2026BUS001', assignedCarrierMsp: 'CarrierOrgMSP', assignedDriverId: 'carrier_drv_01',
  terminalCheck: { exteriorDamage: false, doorLockOk: true, sealIntact: true, floorClean: true, notes: '이상 없음', reportedAt: null },
  evidences: [evidence('EV-1', 'terminal')], ...extra,
});
const check = { observedSealNo: 'SL2026BUS001', sealIntact: true, exteriorDamage: false, additionalDamage: false, doorLockOk: true };
const done = async (promise) => assert.equal((await promise).code, VALID);
const rejected = (promise, code) => assert.rejects(promise, (e) => {
  assert.ok(errorText(e).some((m) => m.startsWith(`chaincode response 500, PORTTRUST_ERR:${code}:`)), errorText(e).join(' / '));
  return true;
});

try {
  const [op, drv, drv2, audT, audC] = await Promise.all([
    ['terminal', 'term_op_01'], ['carrier', 'carrier_drv_01'], ['carrier', 'carrier_drv_02'], ['terminal', 'auditor_01'], ['carrier', 'auditor_01'],
  ].map(([org, user]) => open(org, user, 'porttrust')));
  const get = async (user, fn, ...args) => JSON.parse(text(await user.get(fn, ...args)));
  // 커밋은 자기 조직 Peer 기준이므로 상대 Peer가 따라올 때까지 기다린 뒤 비교한다.
  const both = async (fn, ...args) => {
    for (const until = Date.now() + 15_000; ;) {
      const [a, b] = await Promise.all([get(audT, fn, ...args), get(audC, fn, ...args)]);
      try { assert.deepEqual(a, b); return a; } catch (e) { if (Date.now() > until) throw e; }
      await new Promise((r) => setTimeout(r, 300));
    }
  };

  // 1. 정상 인계
  const A = id('A');
  await done(op.write('RegisterHandover', [A, registration('CSQU3054383')]));
  await both('GetHandover', A);
  await rejected(op.endorse('RegisterHandover', [id('X'), registration('CSQU3054383')]), '409:CONTAINER_ALREADY_ACTIVE');
  await rejected(drv2.endorse('RecordCarrierCheck', [A, JSON.stringify({ carrierCheck: check })]), '403:UNASSIGNED_DRIVER');
  await done(drv.write('RecordCarrierCheck', [A, JSON.stringify({ carrierCheck: check, evidences: [evidence('CV-1', 'carrier')] })]));
  const { currentPayloadHash } = await both('GetHandover', A);
  // 같은 상태에서 양측이 동시에 승인하면 하나만 커밋된다.
  const approvals = await Promise.all([
    op.endorse('ApproveByTerminal', [A, currentPayloadHash]), drv.endorse('ApproveByCarrier', [A, currentPayloadHash]),
  ]);
  const codes = (await Promise.all(approvals.map(commit))).map((s) => s.code);
  assert.deepEqual([...codes].sort((a, b) => a - b), [VALID, MVCC_READ_WRITE_CONFLICT]);
  await both('GetHandover', A);
  await done(codes[0] === VALID ? drv.write('ApproveByCarrier', [A, currentPayloadHash]) : op.write('ApproveByTerminal', [A, currentPayloadHash]));
  const a = await both('GetHandover', A);
  assert.equal(a.status, 'HANDED_OVER');
  assert.equal(a.currentPayloadHash, a.frozenPayloadHash);
  ok('정상 인계 완료, 동시 승인은 1건만 커밋(나머지 MVCC 11)');

  // 2. 늦은 커밋: 보증만 받아 둔 등록이 그 사이 등록·취소된 뒤에 제출되면 무효여야 한다.
  const C2 = 'MSKU9070323';
  const late = await op.endorse('RegisterHandover', [id('LATE'), registration(C2)]);
  await done(op.write('RegisterHandover', [id('B'), registration(C2)]));
  await both('GetHandover', id('B'));
  await done(op.write('CancelHandover', [id('B'), '배차 변경']));
  assert.equal((await commit(late)).code, MVCC_READ_WRITE_CONFLICT);
  await rejected(audT.get('GetHandover', id('LATE')), '404:NOT_FOUND');
  ok('늦은 등록 거래는 MVCC 11로 무효');

  // 3. 이상 발견 → 이의 제기 → 합의 취소 → 재등록
  const D = id('D');
  await done(op.write('RegisterHandover', [D, registration('TGHU7599330')]));
  await both('GetHandover', D);
  await done(drv.write('RaiseDispute', [D, JSON.stringify({
    reason: '봉인 훼손', evidences: [evidence('DV-1', 'carrier')], observedCheck: { ...check, sealIntact: false },
  })]));
  await both('GetDisputesByHandover', D);
  await done(drv.write('ProposeCorrection', [D, JSON.stringify({
    resolutionType: 'CANCEL_BY_AGREEMENT', reason: '재봉인 후 재인계', proposedChanges: { summary: '봉인 교체', adjustedFields: { sealNo: 'SL2026BUS002' } },
  })]));
  await both('GetCorrectionsByHandover', D);
  await rejected(drv.endorse('ApproveCorrection', [`${D}:1`, '']), '403:SELF_APPROVAL_FORBIDDEN');
  await done(op.write('ApproveCorrection', [`${D}:1`, '동의']));
  await both('GetHandover', D);
  await done(op.write('RegisterHandover', [id('E'), registration('TGHU7599330', { sealNo: 'SL2026BUS002', supersedesHandoverId: D })]));
  const d = await both('GetHandover', D);
  assert.deepEqual([d.status, d.supersededByHandoverId], ['CANCELLED', id('E')]);
  ok('이의 제기 → 합의 취소 → 재등록 완료');

  // 4. 조회: 정렬이 있는 CouchDB 쿼리는 맞는 인덱스가 없으면 오류가 난다.
  assert.deepEqual((await both('GetHistory', A)).map((h) => h.value.status), ['HANDED_OVER', 'PARTIALLY_APPROVED', 'CARRIER_CHECKED', 'REGISTERED']);
  assert.equal((await both('GetDisputesByHandover', D))[0].observedCheck.sealIntact, false);
  assert.equal((await both('GetCorrectionsByHandover', D))[0].status, 'CORRECTION_ACCEPTED');
  assert.deepEqual(await both('GetDisputesByHandover', A), []);
  assert.deepEqual((await both('FindByContainer', 'TGHU7599330')).map((h) => h.handoverId).sort(), [D, id('E')]);
  const page1 = await both('ListHandovers', '', '3', '');
  const page2 = await both('ListHandovers', '', '3', page1.bookmark);
  const listed = [...page1.items, ...page2.items];
  assert.deepEqual(new Set(listed.map((h) => h.handoverId)), new Set([A, id('B'), D, id('E')]));
  assert.deepEqual(listed.map((h) => h.updatedTxProposalTime), listed.map((h) => h.updatedTxProposalTime).sort().reverse());
  assert.deepEqual((await both('ListHandovers', 'HANDED_OVER', '', '')).items.map((h) => h.handoverId), [A]);
  ok('이력·분쟁·정정·컨테이너·목록(쪽 나눔) 조회 양측 일치');

  // 5. 오류 전달과 노출 함수
  for (const u of [audT, audC]) {
    await rejected(u.endorse('CancelHandover', [A, '사유']), '403:UNAUTHORIZED_ROLE');
    await rejected(u.get('GetHistory', id('NONE')), '404:NOT_FOUND');
  }
  const meta = await get(audT, 'org.hyperledger.fabric:GetMetadata');
  const exposed = meta.contracts.HandoverContract.transactions.map((t) => t.name).sort();
  assert.equal(exposed.length, 16, exposed.join(', '));
  ok(`auditor 쓰기 403, 미존재 조회 404, 노출 함수 ${exposed.length}개(쓰기 10, 읽기 6)`);
} finally {
  closeAll();
}
