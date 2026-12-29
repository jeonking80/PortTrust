// Gate 3: 실제 네트워크에 연결된 웹 화면을 브라우저로 조작해 확인한다. 이 PC에서 실행한다.
// 입력별 분기는 화면 테스트(frontend/test)가 맡고, 여기서는 세 화면이 함께 동작하는지를 본다.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright-core';
import { drawPhoto } from '../demo/photo.mjs';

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
const PHONE = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true };
/** 쿠키를 공유하지 않는 별도 브라우저 환경 */
async function newContext(device = { viewport: { width: 1280, height: 860 } }) {
  const context = await browser.newContext({ ...device, locale: 'ko-KR', timezoneId: 'Asia/Seoul', deviceScaleFactor: shots ? 2 : 1 });
  context.setDefaultTimeout(45_000);
  return context;
}
async function portal(context, name, user) {
  const page = await context.newPage();
  page.on('pageerror', (e) => problems.push(`${name}: ${e.message}`));
  // 브라우저는 4xx·5xx 응답도 오류로 남긴다. 화면 코드와 보안 정책의 오류만 모은다.
  page.on('console', (m) => { if (m.type() === 'error' && !m.text().startsWith('Failed to load resource')) problems.push(`${name}: ${m.text()}`); });
  await page.goto(`${ORIGIN}/${name}`);
  await page.getByLabel('비밀번호', { exact: true }).fill(passwords[user]);
  await button(page, '로그인').click();
  await page.getByRole('navigation', { name: '메뉴' }).waitFor();
  return page;
}
const button = (page, name) => page.getByRole('button', { name, exact: true });
const see = (page, text) => page.getByText(text).first().waitFor();
const shot = async (page, name, fullPage = false) => { if (shots) await page.screenshot({ path: path.join(shots, `${name}.png`), fullPage }); };
const attach = async (page, kind, number, name) => {
  await page.getByLabel('사진 추가').setInputFiles({ name, mimeType: 'image/png', buffer: await drawPhoto(browser, kind, number) });
  await see(page, name);
};
/** 저장된 사진이 화면에 실제로 그려졌는지 확인한다. 파일이 없거나 보안 정책에 막히면 크기가 0이다. */
const photosShown = (page, count) => page.waitForFunction((n) => {
  const images = [...document.querySelectorAll('.gallery figure > button img')];
  images.forEach((i) => { i.loading = 'eager'; });
  return images.length === n && images.every((i) => i.complete && i.naturalWidth > 0);
}, count);
const fits = async (page) => assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, `가로로 넘침: ${page.url()}`);
const pick = async (page, group, option) => page.getByRole('group', { name: group }).getByLabel(option, { exact: true }).check();
const committed = (page) => see(page, '원장에 반영되었습니다');
const openHandover = (page, name, id) => page.goto(`${ORIGIN}/${name}/handovers/${id}`);
/** 상태 배지는 5초마다 갱신된다. */
const state = (page, text) => page.locator('h1').getByText(text).waitFor();

async function register(page, id, containerNo) {
  await page.getByText('추가 정보 입력').click();
  await page.getByLabel('인계 번호').fill(id);
  await page.getByLabel('현장 신고 시각').fill('2026-12-29T09:30');
  await page.getByLabel('봉인번호').fill('sl2026bus001');
  for (const [group, option] of [['봉인 상태', '온전'], ['외관 파손', '없음'], ['도어 잠금', '정상'], ['바닥 청결', '깨끗함']]) await pick(page, group, option);
  await attach(page, 'door', containerNo, '컨테이너 문.png');
}
const submit = async (page) => { await button(page, '등록하기').click(); await state(page, '현장 확인 대기'); };
const approve = async (page) => { await page.getByRole('checkbox').check(); await button(page, '승인하기').click(); };
async function propose(page, summary, seal) {
  await page.getByLabel('사유').fill('현장 재확인');
  await page.getByLabel('정정 내용 요약').fill(summary);
  await page.getByLabel('바로잡을 항목 추가').selectOption('sealNo');
  await page.getByRole('textbox', { name: '봉인번호' }).fill(seal);
  await button(page, '정정안 보내기').click();
  await see(page, '정정안을 보냈습니다');
}

/** 정상 인계부터 사후 정정까지 */
async function handoverStory({ terminal, carrier, monitor }) {
  // 2. 정상 인계
  const A = `HDV-G3-${run}-A`;
  await terminal.getByRole('link', { name: '반출 등록' }).first().click();
  await terminal.getByRole('heading', { name: '반출 등록' }).waitFor(); // 목록 화면에도 컨테이너 번호 입력칸이 있다.
  const container = newContainer();
  await terminal.getByLabel('컨테이너 번호').fill(container);
  await register(terminal, A, container);
  await attach(terminal, 'seal', 'SL2026BUS001', '봉인.png');
  await shot(terminal, '1-register');
  await submit(terminal);
  await carrier.getByRole('region', { name: '내가 할 일' }).getByRole('link', { name: A }).click();
  await carrier.getByLabel('실제로 본 봉인번호').fill('SL2026BUS001');
  for (const [group, option] of [['봉인 상태', '온전'], ['외관 파손', '없음'], ['도어 잠금', '정상']]) await pick(carrier, group, option);
  await button(carrier, '현장 확인 완료').click();
  await committed(carrier);

  // 3. 계정 전환과 배정되지 않은 기사 차단
  await button(carrier, '운송 기사 2로 전환').click();
  await carrier.getByLabel('운송 기사 2 비밀번호', { exact: true }).fill(passwords.driver02);
  await button(carrier, '전환').click();
  await see(carrier, 'carrier_drv_02');
  await see(carrier, '운송 기사 1에게 배정되었습니다');
  await carrier.getByText('권한 검사 직접 확인하기').click();
  await button(carrier, '업무 승인').click();
  await approve(carrier);
  await see(carrier, 'UNASSIGNED_DRIVER');
  await shot(carrier, '3-unassigned-driver');
  await button(carrier, '운송 기사 1로 전환').click();
  await see(carrier, 'carrier_drv_01');
  ok('등록 → 현장 확인, 배정되지 않은 기사로 전환해 승인하면 원장이 거부(UNASSIGNED_DRIVER)');

  // 4. 응답을 받지 못한 승인: 서버는 처리했지만 화면은 모르는 상황을 만든다.
  await state(terminal, '승인 대기');
  await photosShown(terminal, 2);
  await shot(terminal, '4-approve');
  let sent = 0;
  await terminal.route('**/approve', async (route) => { sent++; if (sent === 1) { await route.fetch(); await route.abort(); } else await route.continue(); });
  await approve(terminal);
  await see(terminal, '처리 여부를 알 수 없습니다');
  await shot(terminal, '5-lost-response');
  await button(terminal, '결과 확인').click();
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
  await attach(carrier, 'seal', 'SL2026BUS009', '실제 봉인.png');
  await button(carrier, '이의 제기하기').click();
  await state(carrier, '이의 제기 중');
  await state(terminal, '이의 제기 중');
  await propose(terminal, '잘못 적은 제안', 'SL2026BUS008');
  await button(terminal, '정정안 철회').click();
  await terminal.getByLabel('사유').fill('번호를 잘못 적음');
  await button(terminal, '철회하기').click();
  await see(terminal, '철회됨');
  await propose(terminal, '봉인번호 정정', 'SL2026BUS009');
  await see(carrier, '봉인번호 정정');
  await button(carrier, '동의하기').click();
  await state(carrier, '인계 완료');
  const seal = carrier.getByRole('row').filter({ has: carrier.getByRole('rowheader', { name: '봉인번호', exact: true }) });
  await seal.getByText('SL2026BUS009').waitFor();
  assert.deepEqual(await seal.getByRole('cell').allTextContents(), ['SL2026BUS001합의 정정값 SL2026BUS009', 'SL2026BUS001']);
  await photosShown(carrier, 3); // 터미널이 올린 사진도 운송사가 볼 수 있다.
  ok('정정 철회 후 다시 제안해 합의, 원본과 합의 정정값을 나란히 표시');

  // 6. 관제: 이중 계층, 증빙 검증, 이력
  await see(monitor, 'MATCHED');
  await shot(monitor, '6-monitor');
  await openHandover(monitor, 'monitor', A);
  const technical = monitor.locator('section', { has: monitor.getByRole('heading', { name: '기술 검증 (Fabric)' }) });
  await technical.getByText('0 (VALID)').nth(1).waitFor();
  assert.equal(await technical.getByText('터미널(TerminalOrgMSP)').count(), 2);
  assert.equal(await monitor.getByText('승인함').count(), 2);
  await photosShown(monitor, 3);
  await button(monitor, '위변조 검사').click();
  await monitor.getByText('원본과 일치').nth(2).waitFor();
  assert.equal(await monitor.locator('.timeline > li').count(), 9);
  await shot(monitor, '7-monitor-handover', true);
  ok('관제: 업무 승인과 기술 검증 분리 표시, 사진 3건 표시와 일치, 이력 9건(응답을 잃은 승인도 1건)');
}

/** 현장 이상부터 다시 등록까지. 운송 기사는 휴대폰 크기의 화면을 쓴다. */
async function abnormalStory() {
  const [terminal, carrier] = await Promise.all([portal(await newContext(), 'terminal', 'operator01'), portal(await newContext(PHONE), 'carrier', 'driver01')]);
  await fits(carrier);
  // 7. 현장 이상 → 이의 제기 직행 → 합의 취소 → 다시 등록
  const B = `HDV-G3-${run}-B`;
  await terminal.goto(`${ORIGIN}/terminal/new`);
  const container = newContainer();
  await terminal.getByLabel('컨테이너 번호').fill(container);
  await register(terminal, B, container);
  await submit(terminal);
  await see(carrier, B);
  await shot(carrier, '2-phone-list');
  await openHandover(carrier, 'carrier', B);
  await carrier.getByLabel('실제로 본 봉인번호').fill('OTHER1');
  for (const [group, option] of [['봉인 상태', '훼손'], ['외관 파손', '없음'], ['도어 잠금', '정상']]) await pick(carrier, group, option);
  await see(carrier, '이상 항목: 봉인번호 불일치, 봉인 훼손');
  await carrier.getByLabel('이의 제기 사유').fill('봉인 교체 흔적');
  await attach(carrier, 'seal', 'OTHER1', '훼손된 봉인.png');
  await fits(carrier);
  await carrier.getByLabel('실제로 본 봉인번호').scrollIntoViewIfNeeded();
  await shot(carrier, '2-phone-check');
  await button(carrier, '이의 제기하기').click();
  await state(carrier, '이의 제기 중');
  await state(terminal, '이의 제기 중');
  await propose(terminal, '재봉인 후 다시 등록', 'SL2026BUS002');
  await fits(carrier);
  await button(carrier, '동의하기').click();
  await state(carrier, '취소됨');
  await terminal.getByRole('link', { name: '다시 등록' }).click();
  await register(terminal, `${B}2`, container);
  await submit(terminal);
  await terminal.getByRole('link', { name: B, exact: true }).click();
  await terminal.getByRole('link', { name: `${B}2` }).waitFor();
  ok('휴대폰 화면(390px)에서 현장 이상을 이의 제기로 직행, 합의 취소 후 원본을 참조해 다시 등록');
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
  await Promise.all([handoverStory({ terminal, carrier, monitor }), abnormalStory()]);

  // 8. 장애: 이전의 정상 표시를 남기지 않는다.
  await monitor.goto(`${ORIGIN}/monitor`);
  await see(monitor, 'MATCHED');
  docker('stop', 'peer0.carrier', 'api-carrier');
  await see(monitor, 'UNAVAILABLE');
  await see(monitor, 'DOWN');
  await see(monitor, 'api-carrier에 연결할 수 없어');
  assert.equal(await monitor.getByText('MATCHED').count(), 0);
  await shot(monitor, '8-monitor-peer-down');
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
