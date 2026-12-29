// 시나리오 2: 인증·권한·중복 배차·현장 확인 정합성·상태 전이의 거부 조합과, 허용되어야 하는 예외
import path from 'node:path';
import { H, NORMAL_CHECK, record, signIn, unique, Client, type Handover, type Parties } from '../support/api';
import { openFabric, openService } from '../support/fabric';

const NONE = unique('NONE');
const HASH = '0'.repeat(64);
const CORRECTION = { resolutionType: 'CANCEL_BY_AGREEMENT', reason: '재인계', proposedChanges: { summary: '봉인 교체', adjustedFields: {} } };

let p: Parties;
let fabric: ReturnType<typeof openFabric>;
let service: ReturnType<typeof openService>;
/** 상태별로 준비한 인계. 거부 조합은 이 상태를 바꾸지 않아야 한다. */
let at: Record<'REGISTERED' | 'CARRIER_CHECKED' | 'PARTIALLY_APPROVED' | 'HANDED_OVER' | 'DISPUTED' | 'CANCELLED', Handover>;
let usedRequestId: string;
let carrierPhoto: object;
let terminalPhoto: object;

beforeAll(async () => {
  p = await signIn();
  fabric = openFabric(path.resolve(__dirname, '../..'));
  service = openService((owner) => fabric.ledger(owner.startsWith('carrier') ? 'carrier' : 'terminal', owner.replace('carrier/', '')));
  [carrierPhoto, terminalPhoto] = await Promise.all([p.drv.evidence(), p.op.evidence()]);
  usedRequestId = unique('SHARED');
  const [REGISTERED, CARRIER_CHECKED, PARTIALLY_APPROVED, HANDED_OVER, DISPUTED, CANCELLED] = await Promise.all([
    p.registered(),
    p.registered().then(async ({ handoverId }) => {
      await p.drv.commit(H(handoverId, 'carrier-check'), { carrierCheck: NORMAL_CHECK }, usedRequestId);
      return p.agreed(handoverId);
    }),
    p.checked().then((h) => p.approve(p.op, h)),
    p.handedOver(),
    p.registered().then(async ({ handoverId }) => {
      // sealMatched는 보내지 않는다. 체인코드가 직접 계산해야 한다.
      await p.drv.commit(H(handoverId, 'disputes'), {
        reason: '봉인 훼손', evidences: [carrierPhoto], observedCheck: { ...NORMAL_CHECK, observedSealNo: 'OTHER1', sealIntact: false },
      });
      return p.agreed(handoverId);
    }),
    p.registered().then(async ({ handoverId }) => { await p.op.commit(H(handoverId, 'cancel'), { reason: '배차 변경' }); return p.agreed(handoverId); }),
  ]);
  at = { REGISTERED, CARRIER_CHECKED, PARTIALLY_APPROVED, HANDED_OVER, DISPUTED, CANCELLED };
});
afterAll(() => { service.close(); fabric.close(); });

type Reply = { http: number; body: any };
type Case = [label: string, http: number, code: string, call: () => Promise<Reply>];
const id = (status: keyof typeof at) => at[status].handoverId;
const check = (client: Client, handoverId: string, over: object = {}) =>
  client.write(H(handoverId, 'carrier-check'), { carrierCheck: { ...NORMAL_CHECK, ...over } });
const approve = (client: Client, handoverId: string, expectedPayloadHash = HASH) => client.write(H(handoverId, 'approve'), { expectedPayloadHash });
const cancel = (handoverId: string) => p.op.write(H(handoverId, 'cancel'), { reason: '사유' });
const dispute = (client: Client, handoverId: string, observedCheck?: object) => client.write(H(handoverId, 'disputes'),
  { reason: '사유', evidences: [client === p.op ? terminalPhoto : carrierPhoto], ...(observedCheck && { observedCheck: { ...NORMAL_CHECK, ...observedCheck } }) });
const propose = (client: Client, handoverId: string, over: object = {}) => client.write(H(handoverId, 'corrections'), { ...CORRECTION, ...over });

const CASES: Case[] = [
  // 인증
  ['로그인 없이 등록', 401, 'UNAUTHENTICATED', () => new Client('terminal').write('/api/handovers', {})],
  ['로그인 없이 조회', 401, 'UNAUTHENTICATED', () => new Client('monitor').send('GET', '/api/handovers')],
  ['토큰 없이 내부 경로 호출', 401, 'UNAUTHENTICATED', () => p.op.send('GET', '/internal/requests')],
  // 기관과 역할
  ['관제 계정의 쓰기', 403, 'READ_ONLY_INSTANCE', () => p.mon.write('/api/handovers', {})],
  ['터미널 감사자 인증서로 직접 취소', 403, 'UNAUTHORIZED_ROLE', () => service.write('auditor_01', unique('R'), 'CancelHandover', [id('REGISTERED'), '사유'])],
  ['운송사 감사자 인증서로 직접 확인', 403, 'UNAUTHORIZED_ROLE', () =>
    service.write('carrier/auditor_01', unique('R'), 'RecordCarrierCheck', [id('REGISTERED'), JSON.stringify({ carrierCheck: NORMAL_CHECK })])],
  ['운송사가 반출 등록', 403, 'WRONG_MSP', async () => p.drv.write('/api/handovers', await p.registration({ evidences: [carrierPhoto] }))],
  ['터미널이 운송사 현장 확인', 403, 'WRONG_MSP', () => check(p.op, id('REGISTERED'))],
  ['운송사가 반출 취소', 403, 'WRONG_MSP', () => p.drv.write(H(id('REGISTERED'), 'cancel'), { reason: '사유' })],
  // 배정되지 않은 기사
  ['미배정 기사의 현장 확인', 403, 'UNASSIGNED_DRIVER', () => check(p.drv2, id('REGISTERED'))],
  ['미배정 기사의 승인', 403, 'UNASSIGNED_DRIVER', () => approve(p.drv2, id('CARRIER_CHECKED'), at.CARRIER_CHECKED.currentPayloadHash)],
  ['미배정 기사의 이의 제기', 403, 'UNASSIGNED_DRIVER', () => dispute(p.drv2, id('CARRIER_CHECKED'))],
  ['미배정 기사의 정정 제안', 403, 'UNASSIGNED_DRIVER', () => propose(p.drv2, id('DISPUTED'))],
  ['미배정 기사가 배정 기사의 성공한 요청 번호를 재사용', 403, 'UNASSIGNED_DRIVER', () =>
    p.drv2.write(H(id('CARRIER_CHECKED'), 'carrier-check'), { carrierCheck: NORMAL_CHECK }, usedRequestId)],
  // 중복 배차와 등록 규칙
  ['진행 중인 컨테이너 중복 등록', 409, 'CONTAINER_ALREADY_ACTIVE', async () =>
    p.op.write('/api/handovers', await p.registration({ containerNo: at.REGISTERED.containerNo }))],
  ['같은 인계 번호로 다시 등록', 409, 'HANDOVER_ALREADY_EXISTS', async () => p.op.write('/api/handovers', await p.registration({ handoverId: id('CANCELLED') }))],
  ['체크디지트가 틀린 컨테이너', 400, 'INVALID_INPUT', async () => p.op.write('/api/handovers', await p.registration({ containerNo: 'CSQU3054384' }))],
  ['취소되지 않은 인계를 대체해 등록', 409, 'SUPERSEDE_NOT_ALLOWED', async () =>
    p.op.write('/api/handovers', await p.registration({ supersedesHandoverId: id('HANDED_OVER'), containerNo: at.HANDED_OVER.containerNo }))],
  ['업로드하지 않은 증빙으로 등록', 400, 'EVIDENCE_NOT_UPLOADED', async () => p.op.write('/api/handovers', await p.registration({ evidences: [carrierPhoto] }))],
  // 현장 확인의 정합성
  ['미신고 파손을 추가 파손이 아니라고 입력', 400, 'INVALID_CHECK_INPUT', () => check(p.drv, id('REGISTERED'), { exteriorDamage: true, additionalDamage: false })],
  ['파손 없음과 추가 파손을 함께 입력', 400, 'INVALID_CHECK_INPUT', () => check(p.drv, id('REGISTERED'), { exteriorDamage: false, additionalDamage: true })],
  ['봉인 훼손을 정상 확인으로 기록', 409, 'CHECK_ABNORMAL_USE_DISPUTE', () => check(p.drv, id('REGISTERED'), { sealIntact: false })],
  ['다른 봉인번호에 sealMatched=true를 위조', 409, 'CHECK_ABNORMAL_USE_DISPUTE', () => check(p.drv, id('REGISTERED'), { observedSealNo: 'OTHER1', sealMatched: true })],
  ['추가 파손을 정상 확인으로 기록', 409, 'CHECK_ABNORMAL_USE_DISPUTE', () => check(p.drv, id('REGISTERED'), { exteriorDamage: true, additionalDamage: true })],
  ['도어 이상을 정상 확인으로 기록', 409, 'CHECK_ABNORMAL_USE_DISPUTE', () => check(p.drv, id('REGISTERED'), { doorLockOk: false })],
  // 승인과 동결
  ['현장 확인 전 승인', 409, 'CARRIER_CHECK_REQUIRED', () => approve(p.op, id('REGISTERED'), at.REGISTERED.currentPayloadHash)],
  ['다른 내용의 해시로 승인', 409, 'PAYLOAD_HASH_MISMATCH', () => approve(p.op, id('CARRIER_CHECKED'))],
  ['이미 승인한 기관의 재승인', 409, 'ALREADY_APPROVED_BY_ORG', () => approve(p.op, id('PARTIALLY_APPROVED'), at.PARTIALLY_APPROVED.currentPayloadHash)],
  ['승인이 시작된 뒤 현장 확인 수정', 409, 'PAYLOAD_FROZEN', () => check(p.drv, id('PARTIALLY_APPROVED'))],
  // 일방 취소
  ['현장 확인 후 터미널의 일방 취소', 409, 'CANCEL_NOT_ALLOWED_AFTER_CHECK', () => cancel(id('CARRIER_CHECKED'))],
  ['한쪽 승인 후 터미널의 일방 취소', 409, 'CANCEL_NOT_ALLOWED_AFTER_CHECK', () => cancel(id('PARTIALLY_APPROVED'))],
  // 이의 제기와 명시하지 않은 전이
  ['이상이 없는데 확인 전 이의 제기', 400, 'NO_ABNORMALITY_FOR_DIRECT_DISPUTE', () => dispute(p.drv, id('REGISTERED'), {})],
  ['관찰 내용 없이 확인 전 이의 제기', 400, 'INVALID_CHECK_INPUT', () => dispute(p.drv, id('REGISTERED'))],
  ['확인 전 터미널의 이의 제기', 409, 'INVALID_STATE_TRANSITION', () => dispute(p.op, id('REGISTERED'))],
  ['이의 제기 중 다시 이의 제기', 409, 'ALREADY_DISPUTED', () => dispute(p.op, id('DISPUTED'))],
  ['이의 제기 중 승인', 409, 'INVALID_STATE_TRANSITION', () => approve(p.op, id('DISPUTED'), at.DISPUTED.currentPayloadHash)],
  ['이의 제기 중 취소', 409, 'INVALID_STATE_TRANSITION', () => cancel(id('DISPUTED'))],
  ['이의 제기 중 현장 확인', 409, 'INVALID_STATE_TRANSITION', () => check(p.drv, id('DISPUTED'))],
  ['완료 전 분쟁을 완료 유지로 해소', 409, 'INVALID_STATE_TRANSITION', () => propose(p.op, id('DISPUTED'), { resolutionType: 'CONFIRM_HANDOVER' })],
  ['분쟁이 아닌 인계에 정정 제안', 409, 'INVALID_STATE_TRANSITION', () => propose(p.op, id('HANDED_OVER'))],
  ['완료된 인계 승인', 409, 'INVALID_STATE_TRANSITION', () => approve(p.op, id('HANDED_OVER'), at.HANDED_OVER.currentPayloadHash)],
  ['완료된 인계 취소', 409, 'INVALID_STATE_TRANSITION', () => cancel(id('HANDED_OVER'))],
  ['취소된 인계 현장 확인', 409, 'INVALID_STATE_TRANSITION', () => check(p.drv, id('CANCELLED'))],
  ['취소된 인계 이의 제기', 409, 'INVALID_STATE_TRANSITION', () => dispute(p.op, id('CANCELLED'))],
  // 없는 대상
  ['없는 인계 조회', 404, 'NOT_FOUND', () => p.op.send('GET', H(NONE))],
  ['없는 인계 이력 조회', 404, 'NOT_FOUND', () => p.mon.send('GET', H(NONE, 'history'))],
  ['없는 인계 현장 확인', 404, 'NOT_FOUND', () => check(p.drv, NONE)],
  ['없는 인계 승인', 404, 'NOT_FOUND', () => approve(p.op, NONE)],
  ['없는 인계 취소', 404, 'NOT_FOUND', () => cancel(NONE)],
  ['없는 인계 이의 제기', 404, 'NOT_FOUND', () => dispute(p.op, NONE)],
  ['없는 인계 정정 제안', 404, 'NOT_FOUND', () => propose(p.op, NONE)],
  ['없는 정정 합의', 404, 'NOT_FOUND', () => p.op.write(`/api/corrections/${id('DISPUTED')}:9/approve`, {})],
  ['없는 정정 철회', 404, 'NOT_FOUND', () => p.op.write(`/api/corrections/${id('DISPUTED')}:9/withdraw`, { reason: '사유' })],
  // 형식을 갖추지 않은 체인코드 예외(인자 개수 오류)
  ['정형화되지 않은 체인코드 예외', 500, 'CHAINCODE_ERROR', () => service.write('term_op_01', unique('R'), 'CancelHandover', [id('REGISTERED')])],
];

const results: object[] = [];
test.each(CASES)('%s → %i %s', async (label, http, code, call) => {
  const reply = await call();
  results.push({ case: label, expected: `${http} ${code}`, actual: `${reply.http} ${reply.body.error?.code}` });
  expect({ http: reply.http, code: reply.body.error?.code }).toEqual({ http, code });
});

test('거부된 요청은 어느 인계도 바꾸지 않았다', async () => {
  record('2-rejections', results);
  expect(results).toHaveLength(CASES.length);
  for (const before of Object.values(at)) expect(await p.agreed(before.handoverId)).toEqual(before);
});

test('이상 발견 시 확인 단계를 건너뛰고 DISPUTED가 되며, 관찰 내용이 분쟁 기록에 남는다', async () => {
  const h = at.DISPUTED;
  expect(h).toMatchObject({ status: 'DISPUTED', disputedFromStatus: 'REGISTERED', carrierCheck: null, disputeSeq: 1 });
  const disputes = await p.mon.get(H(h.handoverId, 'disputes'));
  expect(disputes).toHaveLength(1);
  expect(disputes[0]).toMatchObject({
    disputeId: `${h.handoverId}:1`, raisedFromStatus: 'REGISTERED', raisedBy: { enrollmentId: 'carrier_drv_01' },
    observedCheck: { observedSealNo: 'OTHER1', sealMatched: false, sealIntact: false },
  });
});

test('터미널이 이미 신고한 파손은 정상 인계로 완료된다', async () => {
  const terminalCheck = { exteriorDamage: true, doorLockOk: true, sealIntact: true, floorClean: true, notes: '좌측 긁힘' };
  const h = await p.handedOver({ terminalCheck }, { ...NORMAL_CHECK, exteriorDamage: true, additionalDamage: false });
  expect(h).toMatchObject({ status: 'HANDED_OVER', disputeSeq: 0, carrierCheck: { exteriorDamage: true, additionalDamage: false } });
});
