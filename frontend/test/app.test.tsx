import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { actor, apiError, carrierCheck, correction, handover, open, requestView, time, type Sent } from './helpers';

const user = userEvent.setup();
const H = '/api/handovers/H-1';
const photo = { fileName: 'a.png', mimeType: 'image/png', sha256Hash: 'ab'.repeat(32), contentAddressedKey: 'k', sizeBytes: 3 };
const upload = async () => user.upload(screen.getByLabelText(/^사진 추가/), new File(['abc'], 'a.png', { type: 'image/png' }));
const click = async (name: string | RegExp) => user.click(await screen.findByRole('button', { name }));

beforeEach(() => { vi.useFakeTimers({ shouldAdvanceTime: true, toFake: ['setTimeout', 'clearTimeout'] }); });
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); });
const advance = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

describe('승인', () => {
  const checked = handover({ status: 'CARRIER_CHECKED', carrierCheck });
  const approve = async (reply: (s: Sent) => any, extra = {}) => {
    const page = open('/terminal/handovers/H-1', { [`GET /terminal${H}`]: () => [200, checked], [`POST /terminal${H}/approve`]: reply, ...extra });
    // 차례가 온 작업은 누르지 않아도 펼쳐져 있다.
    expect((await screen.findByRole<HTMLButtonElement>('button', { name: '승인하기' })).disabled).toBe(true);
    await user.click(screen.getByRole('checkbox'));
    await click('승인하기');
    return page;
  };

  test('화면 내용의 해시를 보내고, 커밋되면 완료로 표시한다', async () => {
    const page = await approve(() => [200, requestView()]);
    await screen.findByText(/원장에 반영되었습니다/);
    // 새 내용을 읽기 전에는 끝난 작업을 다시 내밀지 않는다.
    expect(screen.queryByRole('button', { name: '승인하기' })).toBeNull();
    expect(page.writes()).toHaveLength(1);
    expect(page.writes()[0].body).toEqual({ expectedPayloadHash: checked.currentPayloadHash });
    expect(page.writes()[0].requestId).toMatch(/^approve\.H-1\.[0-9a-f-]{36}$/);
  });

  test('화면 내용과 원장 해시가 다르면 승인할 수 없다', async () => {
    open('/terminal/handovers/H-1', { [`GET /terminal${H}`]: () => [200, { ...checked, sealNo: 'SL2026BUS002' }] });
    await screen.findByText('지금 할 일');
    expect(screen.getByRole('alert').textContent).toContain('승인할 수 없습니다');
    expect(screen.queryByRole('checkbox')).toBeNull();
    expect(screen.getByText('원장 기록과 불일치')).toBeTruthy();
  });

  test('확인한 뒤 내용이 바뀌면 확인 표시가 풀린다', async () => {
    let current = checked;
    open('/terminal/handovers/H-1', { [`GET /terminal${H}`]: () => [200, current] });
    await user.click(await screen.findByRole('checkbox'));
    current = handover({ status: 'CARRIER_CHECKED', carrierCheck: { ...carrierCheck, notes: '긁힘 발견' } });
    await advance(6_000);
    await screen.findByText('긁힘 발견');
    expect(screen.getByRole<HTMLInputElement>('checkbox').checked).toBe(false);
  });

  test.each(['network-error', [502, '<html>Bad Gateway</html>'], [500, { error: { code: 'INTERNAL_ERROR', message: 'x' } }]])(
    '응답을 못 받으면(%j) 실패로 단정하지 않고 같은 요청 번호로만 다시 보낸다', async (lost) => {
      let count = 0;
      const page = await approve(() => (count++ ? [200, requestView()] : lost));
      await screen.findByText(/처리 여부를 알 수 없습니다/);
      expect(screen.getByRole<HTMLButtonElement>('button', { name: '이의 제기' }).disabled).toBe(true);
      expect(screen.getByRole('checkbox').matches(':disabled')).toBe(true);
      await click('결과 확인');
      await screen.findByText(/원장에 반영되었습니다/);
      const [a, b] = page.writes();
      expect(b).toEqual(a);
    });

  test('202는 완료로 보이지 않고 확정될 때까지 서버에 묻기만 한다', async () => {
    let status = requestView({ status: 'UNKNOWN', validationCode: null });
    let id = '';
    const page = await approve((s) => { id = s.requestId!; status = { ...status, requestId: id }; return [202, status]; });
    await screen.findByText(/다시 제출하지 마세요/);
    expect(screen.queryByText(/원장에 반영되었습니다/)).toBeNull();
    await advance(2_100);
    expect(page.sent.filter((s) => s.path === `/terminal/api/requests/${id}`)).toHaveLength(1);
    cleanup();
    expect(page.writes()).toHaveLength(1);
  });

  test('추적 중 조회가 실패해도 계속 묻고, 만료되면 재확인으로 바로잡는다', async () => {
    const answers: any[] = ['network-error', [200, requestView({ status: 'UNKNOWN_EXPIRED' })]];
    const replies: Record<string, (s: Sent) => any> = {
      [`GET /terminal${H}`]: () => [200, checked],
      [`POST /terminal${H}/approve`]: () => [202, requestView({ status: 'PENDING' })],
      'GET /terminal/api/requests/r': () => answers.shift(),
      'POST /terminal/api/requests/r/reconcile': () => [200, { ...requestView(), lookup: 'FOUND' }],
    };
    const page = open('/terminal/handovers/H-1', replies);
    await user.click(await screen.findByRole('checkbox'));
    await click('승인하기');
    await advance(2_100);
    await advance(2_100);
    await screen.findByText(/실패로 단정할 수 없으니/);
    await click('원장 재확인');
    await screen.findByText(/원장에 반영되었습니다/);
    expect(page.writes()).toHaveLength(1);
  });

  test('확정된 실패는 사유를 보여주고, 다시 시도하면 새 요청 번호를 쓴다', async () => {
    const page = await approve(() => [409, requestView({ status: 'INVALID_MVCC', error: { code: 'INVALID_MVCC', message: '먼저 처리됨' } })]);
    await screen.findByText(/먼저 처리됨/);
    await click('승인하기');
    await waitFor(() => expect(page.writes()).toHaveLength(2));
    const [a, b] = page.writes();
    expect(a.requestId).not.toBe(b.requestId);
  });
});

describe('현장 확인', () => {
  const start = async (h = handover(), me = 'carrier_drv_01') => {
    const page = open('/carrier/handovers/H-1', {
      [`GET /carrier${H}`]: () => [200, h],
      [`POST /carrier${H}/carrier-check`]: () => [200, requestView()],
      [`POST /carrier${H}/disputes`]: () => [200, requestView()],
      'POST /carrier/api/evidences?fileName=a.png': () => [201, photo],
    }, me);
    await screen.findByLabelText('할 일');
    return page;
  };
  const answer = async (seal: string, damage: string, door: string) => {
    for (const [group, name] of [['봉인 상태', seal], ['외관 파손', damage], ['도어 잠금', door]]) {
      await user.click(within(screen.getByRole('group', { name: group })).getByLabelText(name));
    }
  };

  test('이상이 없으면 현장 확인으로 기록한다', async () => {
    const page = await start();
    expect(screen.queryByLabelText('터미널이 신고한 파손만 있음')).toBeNull();
    await user.type(screen.getByLabelText(/실제로 본 봉인번호/), ' sl2026bus001 ');
    expect(screen.getByText('등록된 번호와 같습니다.')).toBeTruthy();
    await answer('온전', '없음', '정상');
    fireEvent.change(screen.getByLabelText(/현장 신고 시각/), { target: { value: '2026-12-29T10:30' } });
    await click('현장 확인 완료');
    await waitFor(() => expect(page.writes()).toHaveLength(1));
    expect(page.writes()[0]).toMatchObject({ path: `/carrier${H}/carrier-check`, body: { evidences: [], carrierCheck: {
      observedSealNo: 'SL2026BUS001', sealIntact: true, exteriorDamage: false, additionalDamage: false, doorLockOk: true, notes: '',
      reportedAt: new Date('2026-12-29T10:30').toISOString(),
    } } });
  });

  test('터미널이 신고한 파손만 있으면 정상으로 본다', async () => {
    const page = await start(handover({ terminalCheck: { ...handover().terminalCheck, exteriorDamage: true } }));
    await user.type(screen.getByLabelText(/실제로 본 봉인번호/), 'SL2026BUS001');
    await answer('온전', '터미널이 신고한 파손만 있음', '정상');
    await click('현장 확인 완료');
    await waitFor(() => expect(page.writes()[0].body.carrierCheck).toMatchObject({ exteriorDamage: true, additionalDamage: false }));
  });

  test('이상이 있으면 사유와 증빙을 받아 관찰 내용과 함께 이의 제기한다', async () => {
    const page = await start();
    await user.type(screen.getByLabelText(/실제로 본 봉인번호/), 'OTHER1');
    expect(screen.getByText('등록된 번호와 다릅니다.')).toBeTruthy();
    await answer('훼손', '신고되지 않은 파손이 있음', '이상');
    expect(screen.getByText('이상 항목: 봉인번호 불일치, 봉인 훼손, 추가 파손, 도어 잠금 이상')).toBeTruthy();
    const submit = () => screen.getByRole<HTMLButtonElement>('button', { name: '이의 제기하기' });
    expect(submit().disabled).toBe(true);
    await user.type(screen.getByLabelText('이의 제기 사유'), '봉인 교체 흔적');
    expect(submit().disabled).toBe(true);
    await upload();
    await screen.findByText('a.png');
    await user.click(submit());
    await waitFor(() => expect(page.writes()).toHaveLength(1));
    expect(page.writes()[0]).toMatchObject({ path: `/carrier${H}/disputes`, body: {
      reason: '봉인 교체 흔적', evidences: [photo],
      observedCheck: { observedSealNo: 'OTHER1', sealIntact: false, exteriorDamage: true, additionalDamage: true, doorLockOk: false, reportedAt: null },
    } });
  });

  test('배정되지 않은 기사에게 알리되, 시도하면 원장의 거부를 그대로 보여준다', async () => {
    const page = await start(handover(), 'carrier_drv_02');
    page.replies[`POST /carrier${H}/carrier-check`] = () => apiError(403, 'UNASSIGNED_DRIVER') as any;
    expect(screen.getByText(/운송 기사 1에게 배정되었습니다/)).toBeTruthy();
    expect(screen.queryByLabelText(/실제로 본 봉인번호/)).toBeNull();
    await user.click(screen.getByText(/권한 검사 직접 확인하기/));
    await click('현장 확인');
    await user.type(screen.getByLabelText(/실제로 본 봉인번호/), 'SL2026BUS001');
    await answer('온전', '없음', '정상');
    await click('현장 확인 완료');
    await screen.findByText(/UNASSIGNED_DRIVER 설명/);
  });
});

test('반출 등록: 체크디지트가 틀리면 보내지 않고, 다시 등록할 때 원본을 참조한다', async () => {
  const page = open('/terminal/new?supersedes=H-0&containerNo=CSQU3054384', {
    'POST /terminal/api/evidences?fileName=a.png': () => [201, photo],
  });
  await screen.findByText(/검증 숫자가 맞지 않습니다/);
  cleanup();

  const ok = open('/terminal/new?supersedes=H-0&containerNo=CSQU3054383', {
    'POST /terminal/api/evidences?fileName=a.png': () => [201, photo],
    'POST /terminal/api/handovers': (s) => [200, requestView({ requestId: s.requestId! })],
    [`GET /terminal${H}`]: () => [200, handover()],
  });
  fireEvent.change(await screen.findByLabelText(/^인계 번호/), { target: { value: 'H-1' } });
  await user.type(await screen.findByLabelText(/^봉인번호/), 'sl2026bus001');
  for (const [group, name] of [['외관 파손', '없음'], ['도어 잠금', '정상'], ['봉인 상태', '온전'], ['바닥 청결', '오염']]) {
    await user.click(within(screen.getByRole('group', { name: group })).getByLabelText(name));
  }
  const submit = screen.getByRole<HTMLButtonElement>('button', { name: '등록하기' });
  expect(submit.disabled).toBe(true);
  await upload();
  await waitFor(() => expect(submit.disabled).toBe(false));
  await user.click(submit);
  await screen.findByRole('heading', { name: /CSQU 305438 3/ }); // 커밋되면 인계 화면으로 옮겨 간다.
  expect(screen.getByText('반출을 등록했습니다.')).toBeTruthy();
  expect(ok.writes()).toHaveLength(1);
  expect(ok.writes()[0].body).toMatchObject({
    containerNo: 'CSQU3054383', sealNo: 'SL2026BUS001', supersedesHandoverId: 'H-0', assignedDriverId: 'carrier_drv_01',
    terminalCheck: { exteriorDamage: false, doorLockOk: true, sealIntact: true, floorClean: false, reportedAt: null },
    evidences: [{ ...photo, evidenceId: expect.stringMatching(/^EV-/) }],
  });
  expect(page.writes()).toHaveLength(0);
});

test('정정 제안: 완료 전 분쟁은 합의 취소만 고를 수 있고, 바로잡을 값을 담는다', async () => {
  const page = open('/terminal/handovers/H-1', {
    [`GET /terminal${H}`]: () => [200, handover({ status: 'DISPUTED', disputedFromStatus: 'REGISTERED' })],
    [`POST /terminal${H}/corrections`]: () => [200, requestView()],
  });
  await screen.findByText('어떻게 해결할지 제안해 주세요');
  expect(screen.getAllByRole('radio')).toHaveLength(1);
  await user.type(screen.getByLabelText('사유'), '재봉인');
  await user.type(screen.getByLabelText('정정 내용 요약'), '봉인 교체');
  await user.selectOptions(screen.getByLabelText(/^바로잡을 항목 추가/), ['sealNo']);
  const seal = screen.getByRole<HTMLInputElement>('textbox', { name: /^봉인번호/ });
  expect(seal.value).toBe('SL2026BUS001');
  await user.clear(seal);
  await user.type(seal, 'SL2026BUS002');
  await user.selectOptions(screen.getByLabelText(/^바로잡을 항목 추가/), ['terminalCheck.exteriorDamage']);
  await click('정정안 보내기');
  await waitFor(() => expect(page.writes()[0].body).toEqual({
    resolutionType: 'CANCEL_BY_AGREEMENT', reason: '재봉인',
    proposedChanges: { summary: '봉인 교체', adjustedFields: { sealNo: 'SL2026BUS002', 'terminalCheck.exteriorDamage': true } },
  }));
});

test('정정 결정: 반려에는 사유가 필요하고 합의는 해당 정정 번호로 보낸다', async () => {
  const page = open('/carrier/handovers/H-1', {
    [`GET /carrier${H}`]: () => [200, handover({ status: 'DISPUTED', activeCorrectionId: 'H-1:1', disputedFromStatus: 'HANDED_OVER' })],
    [`GET /carrier${H}/corrections`]: () => [200, [correction()]],
    'POST /carrier/api/corrections/H-1%3A1/approve': () => [200, requestView()],
  }, 'carrier_drv_01');
  await click('반려');
  expect(screen.getByRole<HTMLButtonElement>('button', { name: '반려하기' }).disabled).toBe(true);
  await click('취소');
  await click('동의하기');
  await waitFor(() => expect(page.writes()[0]).toMatchObject({ path: '/carrier/api/corrections/H-1%3A1/approve', body: { reason: '' } }));
});

describe('로그인', () => {
  test('세션이 끝나면 로그인 화면으로 돌아간다', async () => {
    let expired = false;
    open('/terminal', {
      'GET /terminal/api/handovers?status=REGISTERED': () => (expired ? apiError(401, 'UNAUTHENTICATED') : [200, { items: [], nextBookmark: null }]) as any,
    });
    await screen.findByText('지금 할 일이 없습니다.');
    expired = true;
    await advance(5_100);
    await screen.findByLabelText('비밀번호', { exact: false });
  });

  test('계정 전환은 실제 로그인 API를 쓰고, 한 번 로그인한 계정은 다시 묻지 않는다', async () => {
    const names: Record<string, string> = { driver01: 'carrier_drv_01', driver02: 'carrier_drv_02' };
    const page = open('/carrier', {
      'GET /carrier/api/auth/me': () => apiError(401, 'UNAUTHENTICATED') as any,
      'POST /carrier/api/auth/login': (s) => (s.body.password === `pw-${s.body.userId}`
        ? [200, { userId: s.body.userId, enrollmentId: names[s.body.userId] }] : apiError(401, 'LOGIN_FAILED')) as any,
    });
    await user.type(await screen.findByLabelText(/^비밀번호/), 'pw-driver01');
    await click('로그인');
    await click('운송 기사 2로 전환');
    await user.type(screen.getByLabelText('운송 기사 2 비밀번호'), 'bad');
    await click('전환');
    await screen.findByText('LOGIN_FAILED 설명');
    expect(screen.getByText('carrier_drv_01')).toBeTruthy();
    await user.clear(screen.getByLabelText('운송 기사 2 비밀번호'));
    await user.type(screen.getByLabelText('운송 기사 2 비밀번호'), 'pw-driver02');
    await click('전환');
    await screen.findByText('carrier_drv_02');
    await click('운송 기사 1로 전환');
    await screen.findByText('carrier_drv_01');
    expect(page.sent.filter((s) => s.path.endsWith('/login'))).toHaveLength(4);
  });

  test('기억한 비밀번호로 전환하지 못하면 이유를 보여준다', async () => {
    let down = false;
    open('/carrier', {
      'GET /carrier/api/auth/me': () => apiError(401, 'UNAUTHENTICATED') as any,
      'POST /carrier/api/auth/login': (s) => (down ? 'network-error' : [200, { userId: s.body.userId, enrollmentId: s.body.userId.replace('driver', 'carrier_drv_') }]),
    });
    await user.type(await screen.findByLabelText(/^비밀번호/), 'pw');
    await click('로그인');
    await click('운송 기사 2로 전환');
    await user.type(screen.getByLabelText('운송 기사 2 비밀번호'), 'pw');
    await click('전환');
    down = true;
    await click('운송 기사 1로 전환');
    await screen.findByText('서버의 응답을 받지 못했습니다.');
    expect(screen.getByText('carrier_drv_02')).toBeTruthy();
  });

  test('다른 탭에서 계정이 바뀌면 화면의 계정도 바뀐다', async () => {
    let me = 'carrier_drv_01';
    open('/carrier', {
      'GET /carrier/api/auth/me': () => [200, { userId: 'u', enrollmentId: me }],
    });
    await screen.findByText('carrier_drv_01');
    me = 'carrier_drv_02';
    fireEvent.focus(window);
    await screen.findByText('carrier_drv_02');
  });
});

describe('관제', () => {
  const peer = { status: 'UP', height: 8, headerHash: 'h', commitHash: 'c' };
  const status = (ledger: string, carrier: object = peer) =>
    ({ checkedAt: time(0), peers: { terminal: peer, carrier }, ledger: { status: ledger, comparedBlock: 7, heightDifferenceSec: 0 } });
  const row = (over: object) => ({ orgMsp: 'M', ...requestView(over) });

  test('상태를 확인하지 못하면 이전의 MATCHED를 남기지 않는다', async () => {
    let reply: any = [200, status('MATCHED')];
    open('/monitor', { 'GET /monitor/api/monitor/status': () => reply, 'GET /monitor/api/monitor/requests': () => [200, { terminal: { available: true, items: [] }, carrier: { available: true, items: [] } }] });
    await screen.findByText('MATCHED');
    reply = [200, status('UNAVAILABLE', { status: 'DOWN', height: null, headerHash: null, commitHash: null })];
    await advance(3_100);
    await screen.findByText('UNAVAILABLE');
    expect(screen.getByText('DOWN')).toBeTruthy();
    reply = [200, status('MATCHED')];
    await advance(3_100);
    await screen.findByText('MATCHED');
    reply = 'network-error';
    await advance(3_100);
    await screen.findByText(/현재 상태를 확인할 수 없습니다/);
    expect(screen.queryByText('MATCHED')).toBeNull();
  });

  test.each(['MATCHED', 'SYNCING', 'SYNC_STALLED', 'DIVERGED', 'UNAVAILABLE'])('원장 상태 %s를 그대로 표시한다', async (name) => {
    open('/monitor', {
      'GET /monitor/api/monitor/status': () => [200, status(name)],
      'GET /monitor/api/monitor/requests': () => [200, { terminal: { available: true, items: [] }, carrier: { available: true, items: [] } }],
    });
    await screen.findByText(name);
    expect(screen.queryAllByText(/^(MATCHED|SYNCING|SYNC_STALLED|DIVERGED|UNAVAILABLE)$/)).toHaveLength(1);
  });

  test('이력의 거래는 펼친 것만 원장에 묻는다', async () => {
    const txIds = ['1', '2', '3'].map((c) => c.repeat(64));
    const page = open('/monitor/handovers/H-1', {
      [`GET /monitor${H}`]: () => [200, handover()],
      [`GET /monitor${H}/history`]: () => [200, txIds.map((txId) => ({ txId, txProposalTime: time(0), value: handover() }))],
      ...Object.fromEntries(txIds.map((txId) => [`GET /monitor/api/ledger/transactions/${txId}`,
        () => [200, { txId, terminal: { result: 'NOT_FOUND' }, carrier: { result: 'NOT_FOUND' } }]])),
    } as never);
    const asked = () => page.sent.map((s) => s.path.split('/transactions/')[1]).filter(Boolean);
    await screen.findAllByText('거래 없음');
    expect(asked()).toEqual([txIds[0]]); // 상단의 마지막 거래 검증
    await user.click(screen.getAllByText('원장 조회')[1]);
    await waitFor(() => expect(asked()).toEqual([txIds[0], txIds[1]]));
  });

  test('한쪽 API가 멈춰도 다른 쪽 요청을 보여주고, 원장 조회는 읽기만 한다', async () => {
    const txId = 'e'.repeat(64);
    const page = open('/monitor', {
      'GET /monitor/api/monitor/status': () => [200, status('MATCHED')],
      'GET /monitor/api/monitor/requests': () => [200, { terminal: { available: true, items: [row({ requestId: `approve.H.1.${'0'.repeat(36)}`, status: 'UNKNOWN', txId, reconcileState: 'PAUSED_PEER_UNAVAILABLE' })] }, carrier: { available: false, items: [] } }],
      [`GET /monitor/api/ledger/transactions/${txId}`]: () => [200, { txId, terminal: { result: 'FOUND', validationCode: 11, endorsingMsps: ['CarrierOrgMSP', 'TerminalOrgMSP'], blockNumber: 9, headerHash: 'h', commitHash: 'c' }, carrier: { result: 'PEER_UNAVAILABLE' } }],
    });
    await screen.findByText(/api-carrier에 연결할 수 없어/);
    expect(screen.getByText('H.1')).toBeTruthy();
    expect(screen.getByText('결과 확인 중')).toBeTruthy();
    expect(screen.getByText(/Peer 장애로 멈춤/)).toBeTruthy();
    await click('원장 조회');
    await screen.findByText('11 (MVCC_READ_CONFLICT)');
    expect(screen.getByText('Peer 확인 불가')).toBeTruthy();
    expect(page.sent.every((s) => s.method === 'GET')).toBe(true);
  });

  test('인계 화면에 쓰기 작업이 없고, 증빙 결과를 구분해 보여준다', async () => {
    const evidences = ['E1', 'E2', 'E3'].map((evidenceId) => ({ ...photo, evidenceId, stage: 'TERMINAL', uploadedByMsp: 'TerminalOrgMSP', txProposalTime: time(0) }));
    open('/monitor/handovers/H-1', {
      [`GET /monitor${H}`]: () => [200, handover({ evidences } as never)],
      [`GET /monitor${H}/evidences/verification`]: () => [200, { handoverId: 'H-1', items: ['VERIFIED', 'MISMATCH', 'MISSING'].map((result, i) => ({ evidenceId: `E${i + 1}`, disputeId: null, sha256Hash: '', result })) }],
    });
    await click('위변조 검사');
    for (const text of ['원본과 일치', '변조 의심', '파일 없음']) await screen.findByText(text);
    expect(screen.getByText('2건에 문제가 있습니다.')).toBeTruthy();
    expect(screen.queryByLabelText('할 일')).toBeNull();
  });
});

test('보낸 뒤 화면을 떠나면, 늦게 도착한 결과가 화면을 옮기지 않는다', async () => {
  let reply!: (r: [number, unknown]) => void;
  open('/terminal/new', {
    'POST /terminal/api/evidences?fileName=a.png': () => [201, photo],
    'POST /terminal/api/handovers': () => new Promise((resolve) => { reply = resolve; }),
  });
  await user.type(await screen.findByLabelText(/^컨테이너 번호/), 'CSQU3054383');
  await user.type(screen.getByRole('textbox', { name: /^봉인번호/ }), 'SL2026BUS001');
  for (const name of ['없음', '정상', '온전', '깨끗함']) await user.click(screen.getByLabelText(name));
  await upload();
  await screen.findByText('a.png');
  await click('등록하기');
  await user.click(within(screen.getByRole('navigation', { name: '메뉴' })).getByRole('link', { name: '인계 업무' }));
  await screen.findByText('지금 할 일이 없습니다.');
  await act(async () => reply([200, requestView()]));
  await advance(100);
  expect(screen.getByText('지금 할 일이 없습니다.')).toBeTruthy();
});

describe('인계 목록', () => {
  const one = (status: string, over: object = {}) => handover({ status, handoverId: `H-${status}`, ...over } as never);
  const pages = (portal: string, items: ReturnType<typeof handover>[]) => Object.fromEntries(
    ['REGISTERED', 'CARRIER_CHECKED', 'PARTIALLY_APPROVED', 'DISPUTED'].map((status) =>
      [`GET /${portal}/api/handovers?status=${status}`, () => [200, { items: items.filter((h) => h.status === status), nextBookmark: null }] as any]));

  test('내가 할 일을 먼저 보여주고, 상대를 기다리는 건과 나눈다', async () => {
    open('/terminal', pages('terminal', [
      one('REGISTERED'), one('CARRIER_CHECKED', { carrierCheck }), one('DISPUTED'),
      one('PARTIALLY_APPROVED', { approvals: { terminal: { ...actor('terminal', 'a'), role: 'r', approvedPayloadHash: 'h' }, carrier: null } }),
    ]));
    const group = async (name: string) => within(await screen.findByRole('region', { name })).getAllByRole('link').map((a) => a.getAttribute('href')!.split('/').at(-1));
    expect(await group('내가 할 일')).toEqual(['H-CARRIER_CHECKED']);
    expect(await group('이의 제기 중')).toEqual(['H-DISPUTED']);
    expect((await group('상대방을 기다리는 중')).sort()).toEqual(['H-PARTIALLY_APPROVED', 'H-REGISTERED']);
  });

  test('다음 쪽을 이어 붙이고, 모두 불러오기 전에는 건수를 확정하지 않는다', async () => {
    open('/terminal', {
      ...pages('terminal', []),
      'GET /terminal/api/handovers?status=CARRIER_CHECKED': () => [200, { items: [one('CARRIER_CHECKED')], nextBookmark: 'b/1' }],
      'GET /terminal/api/handovers?status=CARRIER_CHECKED&bookmark=b%2F1': () => [200, { items: [one('CARRIER_CHECKED', { handoverId: 'H-2' })], nextBookmark: null }],
    });
    expect((await screen.findByRole('heading', { name: /내가 할 일/ })).textContent).toBe('내가 할 일 1+');
    await click('더 보기');
    await screen.findByText('H-2');
    expect(screen.getByRole('heading', { name: /내가 할 일/ }).textContent).toBe('내가 할 일 2');
    expect(screen.queryByRole('button', { name: '더 보기' })).toBeNull();
  });

  test('띄어 쓴 컨테이너 번호로 찾고, 그 밖의 값은 인계 번호로 연다', async () => {
    open('/carrier', {
      'GET /carrier/api/handovers?containerNo=CSQU3054383': () => [200, { items: [one('HANDED_OVER')], nextBookmark: null }],
      [`GET /carrier${H}`]: () => [200, handover()],
    }, 'carrier_drv_01');
    await user.type(await screen.findByLabelText('컨테이너 번호 또는 인계 번호'), 'csqu 305438 3');
    await click('찾기');
    await screen.findByText('H-HANDED_OVER');
    await user.clear(screen.getByLabelText('컨테이너 번호 또는 인계 번호'));
    await user.type(screen.getByLabelText('컨테이너 번호 또는 인계 번호'), 'H-1');
    await click('찾기');
    await screen.findByText('지금 할 일');
  });
});

test('승인자가 사진을 열어 볼 수 있고, 열 수 없는 사진은 그렇다고 표시한다', async () => {
  const evidence = (id: string, over = {}) => ({ ...photo, evidenceId: id, fileName: `${id}.png`, stage: 'TERMINAL', uploadedByMsp: 'TerminalOrgMSP', txProposalTime: time(0), ...over });
  const { container } = open('/carrier/handovers/H-1', {
    [`GET /carrier${H}`]: () => [200, handover({ evidences: [evidence('E1'), evidence('E2', { mimeType: 'application/pdf', fileName: 'E2.pdf' })] } as never)],
  }, 'carrier_drv_01');
  const url = `/carrier${H}/evidences/${photo.sha256Hash}`;
  const thumbnail = (await screen.findByRole('button', { name: 'E1.png 크게 보기' })).querySelector('img')!;
  expect(thumbnail.getAttribute('src')).toBe(url);
  expect(container.querySelector('dialog img')!.getAttribute('src')).toBe(url);
  expect(screen.getByRole('link', { name: 'E2.pdf 내려받기' }).getAttribute('href')).toBe(url);
  fireEvent.error(thumbnail);
  await screen.findByText(/사진을 열 수 없습니다/);
});
