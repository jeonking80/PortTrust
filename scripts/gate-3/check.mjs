// Gate 3: 실제 네트워크에 연결된 웹 화면을 브라우저로 조작해 확인한다. 이 PC에서 실행한다.
// 입력별 분기는 화면 테스트(frontend/test)가 맡고, 여기서는 세 화면이 함께 동작하는지를 본다.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright-core';

const ORIGIN = 'http://localhost:4000';
const passwords = Object.fromEntries(readFileSync(path.join(import.meta.dirname, '../../network/demo-accounts.txt'), 'utf8')
  .trim().split('\n').map((line) => line.split(' ').slice(1)));
const run = Date.now().toString(36).toUpperCase();
/** 실행할 때마다 다른, 체크디지트가 맞는 컨테이너 번호. 앞선 실행이 남긴 진행 중인 화물과 겹치지 않게 한다. */
function newContainer() {
  const body = `CSQU${String(Math.floor(Math.random() * 1e6)).padStart(6, '0')}`;
  const value = (c) => (/\d/.test(c) ? Number(c) : [10, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 23, 24, 25, 26, 27, 28, 29, 30, 31, 32, 34, 35, 36, 37, 38][c.charCodeAt(0) - 65]);
  return body + ([...body].reduce((sum, c, i) => sum + value(c) * 2 ** i, 0) % 11) % 10;
}
const ok = (m) => console.log(`[확인] ${m}`);
const docker = (...args) => execFileSync('docker', args, { stdio: 'ignore' });
const shots = process.env.SCREENSHOT_DIR;
if (shots) mkdirSync(shots, { recursive: true });

const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined, channel: process.env.CHROMIUM_PATH ? undefined : 'chromium' });
const problems = [];
/** 쿠키를 공유하지 않는 별도 브라우저 환경 */
async function newContext() {
  const context = await browser.newContext({ viewport: { width: 1200, height: 900 }, locale: 'ko-KR', deviceScaleFactor: shots ? 2 : 1 });
  context.setDefaultTimeout(45_000);
  return context;
}
async function portal(context, name, user) {
  const page = await context.newPage();
  page.on('pageerror', (e) => problems.push(`${name}: ${e.message}`));
  // 브라우저는 4xx·5xx 응답도 오류로 남긴다. 화면 코드와 보안 정책의 오류만 모은다.
  page.on('console', (m) => { if (m.type() === 'error' && !m.text().startsWith('Failed to load resource')) problems.push(`${name}: ${m.text()}`); });
  await page.goto(`${ORIGIN}/${name}`);
  await page.getByLabel('계정').selectOption(user);
  await page.getByLabel('비밀번호').fill(passwords[user]);
  await page.getByRole('button', { name: '로그인' }).click();
  await page.getByRole('button', { name: '로그아웃' }).waitFor();
  return page;
}
const button = (page, name) => page.getByRole('button', { name, exact: true });
const see = (page, text) => page.getByText(text).first().waitFor();
const shot = async (page, name) => { if (shots) await page.screenshot({ path: path.join(shots, `${name}.png`), fullPage: true }); };
const file = (name) => ({ name, mimeType: 'image/png', buffer: Buffer.from(`${name}-${run}`) });
const attach = async (page, label, name) => { await page.getByLabel(label).setInputFiles(file(name)); await see(page, name); };
const pick = async (page, group, option) => page.getByRole('group', { name: group }).getByLabel(option, { exact: true }).check();
const committed = (page) => see(page, '원장에 반영되었습니다');
const openHandover = (page, name, id) => page.goto(`${ORIGIN}/${name}/handovers/${id}`);
/** 상태 배지는 5초마다 갱신된다. */
const state = (page, text) => page.locator('h1').getByText(text).waitFor();

async function register(page, id) {
  await page.getByLabel('인계 번호').fill(id);
  await page.getByLabel('봉인번호').fill('sl2026bus001');
  for (const [group, option] of [['외관 파손', '없음'], ['도어 잠금', '정상'], ['봉인 상태', '온전'], ['바닥 청결', '깨끗함']]) await pick(page, group, option);
  await page.getByLabel('현장 신고 시각').fill('2026-12-29T09:30');
  await attach(page, '현장 증빙', '반출 사진.png');
  await button(page, '등록').click();
  await state(page, '등록됨');
}
const approve = async (page) => { await button(page, '업무 승인').click(); await page.getByRole('checkbox').check(); await button(page, '승인').click(); };
async function propose(page, summary, seal) {
  await button(page, '정정 제안').click();
  await page.getByLabel('사유').fill('현장 재확인');
  await page.getByLabel('정정 내용 요약').fill(summary);
  await page.getByLabel('바로잡을 항목 추가').selectOption('sealNo');
  await page.getByRole('textbox', { name: '봉인번호' }).fill(seal);
  await button(page, '제안').click();
  await committed(page);
}

/** 정상 인계부터 사후 정정까지 */
async function handoverStory({ terminal, carrier, monitor }) {
  // 2. 정상 인계
  const A = `HDV-G3-${run}-A`;
  await terminal.getByRole('link', { name: '반출 등록' }).click();
  await terminal.getByRole('heading', { name: '반출 등록' }).waitFor(); // 목록 화면에도 컨테이너 번호 입력칸이 있다.
  await terminal.getByLabel('컨테이너 번호').fill(newContainer());
  await register(terminal, A);
  await carrier.getByRole('link', { name: A }).click();
  await button(carrier, '현장 확인').click();
  await carrier.getByLabel('실제로 본 봉인번호').fill('SL2026BUS001');
  for (const [group, option] of [['봉인 상태', '온전'], ['외관 파손', '없음'], ['도어 잠금', '정상']]) await pick(carrier, group, option);
  await button(carrier, '현장 확인 기록').click();
  await committed(carrier);

  // 3. 계정 전환과 배정되지 않은 기사 차단
  await button(carrier, 'driver02(으)로 전환').click();
  await carrier.getByLabel('driver02 비밀번호').fill(passwords.driver02);
  await button(carrier, '전환').click();
  await see(carrier, '(carrier_drv_02)');
  await see(carrier, 'carrier_drv_01에게 배정되었습니다');
  await approve(carrier);
  await see(carrier, 'UNASSIGNED_DRIVER');
  await shot(carrier, '1-unassigned-driver');
  await button(carrier, 'driver01(으)로 전환').click();
  await see(carrier, '(carrier_drv_01)');
  ok('등록 → 현장 확인, 배정되지 않은 기사로 전환해 승인하면 원장이 거부(UNASSIGNED_DRIVER)');

  // 4. 응답을 받지 못한 승인: 서버는 처리했지만 화면은 모르는 상황을 만든다.
  await state(terminal, '현장 확인됨');
  let sent = 0;
  await terminal.route('**/approve', async (route) => { sent++; if (sent === 1) { await route.fetch(); await route.abort(); } else await route.continue(); });
  await approve(terminal);
  await see(terminal, '처리 여부를 알 수 없습니다');
  await shot(terminal, '2-lost-response');
  await button(terminal, '같은 요청 번호로 결과 확인').click();
  await committed(terminal);
  assert.equal(sent, 2);
  await state(terminal, '한쪽만 승인');
  await state(carrier, '한쪽만 승인');
  await approve(carrier);
  await state(carrier, '인계 완료');
  ok('승인 응답을 잃어도 같은 요청 번호로 결과를 받고, 양측 승인으로 인계 완료');

  // 5. 이의 제기 → 제안 → 철회 → 다시 제안 → 합의, 원본과 정정값 표시
  await button(carrier, '이의 제기').click();
  await carrier.getByLabel('사유').fill('봉인번호 오입력');
  await attach(carrier, '분쟁 증빙', '봉인 사진.png');
  await carrier.locator('form').getByRole('button', { name: '이의 제기' }).click();
  await state(carrier, '이의 제기 중');
  await state(terminal, '이의 제기 중');
  await propose(terminal, '잘못 적은 제안', 'SL2026BUS008');
  await button(terminal, '정정 철회').click();
  await terminal.getByLabel('사유').fill('번호를 잘못 적음');
  await terminal.locator('form').getByRole('button', { name: '정정 철회' }).click();
  await see(terminal, '철회됨');
  await propose(terminal, '봉인번호 정정', 'SL2026BUS009');
  await see(carrier, '봉인번호 정정');
  await button(carrier, '정정 합의·반려').click();
  await button(carrier, '합의').click();
  await state(carrier, '인계 완료');
  const seal = carrier.getByRole('row').filter({ has: carrier.getByRole('rowheader', { name: '봉인번호', exact: true }) });
  await seal.getByText('SL2026BUS009').waitFor();
  assert.deepEqual(await seal.getByRole('cell').allTextContents(), ['SL2026BUS001', 'SL2026BUS009']);
  ok('정정 철회 후 다시 제안해 합의, 원본과 합의 정정값을 나란히 표시');

  // 6. 관제: 이중 계층, 증빙 검증, 이력
  await see(monitor, 'MATCHED');
  await shot(monitor, '3-monitor');
  await openHandover(monitor, 'monitor', A);
  const technical = monitor.locator('section', { has: monitor.getByRole('heading', { name: '기술 검증 (Fabric)' }) });
  await technical.getByText('0 (VALID)').nth(1).waitFor();
  assert.equal(await technical.getByText('터미널(TerminalOrgMSP)').count(), 2);
  assert.equal(await monitor.getByText('승인함').count(), 2);
  await button(monitor, '무결성 검증').click();
  await monitor.getByText('원본과 일치').nth(1).waitFor();
  assert.equal(await monitor.locator('.timeline > li').count(), 9);
  await shot(monitor, '4-monitor-handover');
  ok('관제: 업무 승인과 기술 검증 분리 표시, 증빙 2건 일치, 이력 9건(응답을 잃은 승인도 1건)');
}

/** 현장 이상부터 다시 등록까지 */
async function abnormalStory(context) {
  const [terminal, carrier] = await Promise.all([portal(context, 'terminal', 'operator01'), portal(context, 'carrier', 'driver01')]);
  // 7. 현장 이상 → 이의 제기 직행 → 합의 취소 → 다시 등록
  const B = `HDV-G3-${run}-B`;
  await terminal.goto(`${ORIGIN}/terminal/new`);
  await terminal.getByLabel('컨테이너 번호').fill(newContainer());
  await register(terminal, B);
  await openHandover(carrier, 'carrier', B);
  await button(carrier, '현장 확인').click();
  await carrier.getByLabel('실제로 본 봉인번호').fill('OTHER1');
  for (const [group, option] of [['봉인 상태', '훼손'], ['외관 파손', '없음'], ['도어 잠금', '정상']]) await pick(carrier, group, option);
  await see(carrier, '이상 항목: 봉인번호 불일치, 봉인 훼손');
  await carrier.getByLabel('이의 제기 사유').fill('봉인 교체 흔적');
  await attach(carrier, '분쟁 증빙', '훼손 사진.png');
  await shot(carrier, '5-abnormal-check');
  await carrier.locator('form').getByRole('button', { name: '이의 제기' }).click();
  await state(carrier, '이의 제기 중');
  await state(terminal, '이의 제기 중');
  await propose(terminal, '재봉인 후 다시 등록', 'SL2026BUS002');
  await button(carrier, '정정 합의·반려').click();
  await button(carrier, '합의').click();
  await state(carrier, '취소됨');
  await terminal.getByRole('link', { name: '다시 등록' }).click();
  await register(terminal, `${B}2`);
  await terminal.getByRole('link', { name: B, exact: true }).click();
  await terminal.getByRole('link', { name: `${B}2` }).waitFor();
  ok('현장 이상은 이의 제기로 직행, 합의 취소 후 원본을 참조해 다시 등록');
}

const context = await newContext();
try {
  const [terminal, carrier, monitor] = await Promise.all([['terminal', 'operator01'], ['carrier', 'driver01'], ['monitor', 'auditor01']]
    .map(([name, user]) => portal(context, name, user)));

  // 1. 프록시 경계
  const cookies = await context.cookies(['terminal', 'carrier', 'monitor'].map((p) => `${ORIGIN}/${p}/api`));
  assert.deepEqual(cookies.map((c) => `${c.name} ${c.path} ${c.httpOnly} ${c.sameSite}`).sort(),
    ['carrier', 'monitor', 'terminal'].map((p) => `porttrust_${p} /${p}/ true Strict`));
  for (const route of ['/terminal/internal/requests', '/terminal/api/../internal/requests', '/internal/requests']) {
    const r = await fetch(ORIGIN + route);
    assert.match(r.headers.get('content-type'), /text\/html/, route);
  }
  ok('세션 쿠키는 자기 포털 경로에만 전달되고, 내부 경로는 밖에서 부를 수 없음');

  // 2~7. 서로 다른 화물이므로 동시에 진행한다.
  await Promise.all([handoverStory({ terminal, carrier, monitor }), abnormalStory(await newContext())]);

  // 8. 장애: 이전의 정상 표시를 남기지 않는다.
  await monitor.goto(`${ORIGIN}/monitor`);
  await see(monitor, 'MATCHED');
  docker('stop', 'peer0.carrier', 'api-carrier');
  await see(monitor, 'UNAVAILABLE');
  await see(monitor, 'DOWN');
  await see(monitor, 'api-carrier에 연결할 수 없어');
  assert.equal(await monitor.getByText('MATCHED').count(), 0);
  await shot(monitor, '6-monitor-peer-down');
  docker('start', 'peer0.carrier', 'api-carrier');
  await see(monitor, 'MATCHED');
  await monitor.getByText('api-carrier에 연결할 수 없어').waitFor({ state: 'detached' });
  // API가 다시 시작되면 세션이 끝난다.
  await carrier.reload();
  await carrier.getByRole('heading', { name: '로그인' }).waitFor();
  ok('운송사 Peer·API 중단 시 DOWN/UNAVAILABLE과 집계 누락을 표시하고, 복구 후 MATCHED와 재로그인');

  assert.deepEqual(problems, [], '브라우저 오류');
  ok('브라우저 콘솔과 보안 정책(CSP) 오류 없음');
} catch (error) {
  for (const [i, page] of browser.contexts().flatMap((c) => c.pages()).entries()) {
    console.error(`-- ${page.url()}\n${(await page.locator('main').innerText().catch(() => '')).slice(0, 1500)}`);
    await shot(page, `failed-${i}`);
  }
  if (problems.length) console.error(problems.join('\n'));
  throw error;
} finally {
  await browser.close();
}
