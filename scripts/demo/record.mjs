// 실제 네트워크에 연결된 화면을 자동으로 조작하면서 시연 영상을 녹화한다. scripts/demo.sh로 실행한다.
// 화면은 편집하지 않는다. 아래쪽 설명 띠와 누르는 곳의 테두리만 녹화용으로 덧붙인다.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { drawPhoto } from './photo.mjs';

const ROOT = path.join(import.meta.dirname, '../..');
const { chromium } = createRequire(path.join(ROOT, 'scripts/gate-3/'))('playwright-core');
const ORIGIN = 'http://localhost:4000';
const SIZE = { width: 1280, height: 720 };
const passwords = Object.fromEntries(readFileSync(path.join(ROOT, 'network/demo-accounts.txt'), 'utf8').trim().split('\n').map((l) => l.split(' ').slice(1)));
const docker = (...args) => execFileSync('docker', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const id = `HDV-DEMO-${Date.now().toString(36).toUpperCase()}`;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined, channel: process.env.CHROMIUM_PATH ? undefined : 'chromium' });
const context = await browser.newContext({ viewport: SIZE, locale: 'ko-KR', timezoneId: 'Asia/Seoul' });
context.setDefaultTimeout(45_000);
// 설명 띠. 화면을 옮겨도 이어서 보인다.
await context.addInitScript(() => {
  const show = () => {
    if (!document.body) return;
    let bar = document.getElementById('demo-caption');
    if (!bar) {
      bar = document.body.appendChild(document.createElement('div'));
      bar.id = 'demo-caption';
      Object.assign(bar.style, { position: 'fixed', left: 0, right: 0, bottom: 0, zIndex: 9999, padding: '14px 28px', background: '#14202b', color: '#fff',
        font: '600 21px/1.45 sans-serif', whiteSpace: 'pre-line', pointerEvents: 'none', minHeight: '62px', boxSizing: 'border-box' });
      document.body.style.paddingBottom = '110px';
      // 왼쪽 아래의 계정 메뉴가 설명 띠에 가리지 않게 한다.
      const sheet = new CSSStyleSheet();
      sheet.replaceSync('.shell > header { height: calc(100dvh - 92px) !important; }');
      document.adoptedStyleSheets = [sheet];
      document.documentElement.style.scrollPaddingBottom = '130px';
    }
    bar.textContent = sessionStorage.getItem('demo-caption') ?? '';
  };
  document.addEventListener('DOMContentLoaded', show);
  window.addEventListener('demo-caption', show);
});
const page = await context.newPage();
for (const [portal, user] of [['terminal', 'operator01'], ['carrier', 'driver01'], ['monitor', 'auditor01']]) {
  await page.goto(`${ORIGIN}/${portal}`);
  await page.getByLabel('비밀번호', { exact: true }).fill(passwords[user]);
  await page.getByRole('button', { name: '로그인' }).click();
  await page.getByRole('button', { name: '로그아웃' }).waitFor();
}

// 화면이 바뀔 때마다 오는 원본 프레임을 시각과 함께 모은다.
const frames = [];
const dir = mkdtempSync(path.join(tmpdir(), 'porttrust-demo-'));
const cdp = await context.newCDPSession(page);
cdp.on('Page.screencastFrame', ({ data, metadata, sessionId }) => {
  const file = path.join(dir, `${String(frames.length).padStart(5, '0')}.jpg`);
  writeFileSync(file, Buffer.from(data, 'base64'));
  frames.push({ file, at: metadata.timestamp });
  void cdp.send('Page.screencastFrameAck', { sessionId }).catch(() => undefined);
});

const say = async (text, ms = 0) => {
  await page.evaluate((t) => { sessionStorage.setItem('demo-caption', t); window.dispatchEvent(new Event('demo-caption')); }, text);
  if (ms) await sleep(ms);
};
const point = async (locator) => {
  await locator.waitFor();
  await locator.evaluate((e) => { e.scrollIntoView({ block: 'center' }); e.style.outline = '3px solid #e8590c'; e.style.outlineOffset = '3px'; });
  await sleep(450);
};
const release = (locator) => locator.evaluate((e) => { e.style.outline = ''; }, undefined, { timeout: 300 }).catch(() => undefined);
const tap = async (locator) => { await point(locator); await locator.click(); await release(locator); };
const button = (name) => page.getByRole('button', { name, exact: true });
const pick = (group, option) => page.getByRole('group', { name: group }).getByLabel(option, { exact: true }).check();
const type = async (label, text) => page.getByLabel(label).pressSequentially(text, { delay: 35 });
const attach = async (kind, number, name) => {
  await page.getByLabel('사진 추가').setInputFiles({ name, mimeType: 'image/png', buffer: await drawPhoto(browser, kind, number) });
  await page.getByText(name).first().waitFor();
};
const visit = async (route) => { await page.goto(ORIGIN + route); await page.getByRole('button', { name: '로그아웃' }).waitFor(); };
const state = (text) => page.locator('h1').getByText(text).waitFor();
const top = () => page.evaluate(() => scrollTo({ top: 0, behavior: 'smooth' }));
const show = async (locator, ms) => { await locator.first().waitFor(); await locator.first().evaluate((e) => e.scrollIntoView({ block: 'center', behavior: 'smooth' })); await sleep(ms); };
const switchTo = async (user, name, enrollmentId) => {
  await tap(button(`${name}로 전환`));
  await page.getByLabel(`${name} 비밀번호`, { exact: true }).fill(passwords[user]);
  await tap(button('전환'));
  await page.getByText(enrollmentId, { exact: true }).waitFor();
};
const container = () => {
  const body = `CSQU${String(Math.floor(Math.random() * 1e6)).padStart(6, '0')}`;
  const value = (c) => (/\d/.test(c) ? Number(c) : { C: 13, S: 30, Q: 28, U: 32 }[c]);
  return body + ([...body].reduce((sum, c, i) => sum + value(c) * 2 ** i, 0) % 11) % 10;
};

const chapters = [];
const chapter = (name) => { chapters.push({ name, at: Date.now() / 1000 }); console.log(`[녹화] ${name}`); };
let failed;
try {
  await page.goto(ORIGIN);
  // 설명 띠만 바뀌는 장면은 프레임이 하나뿐이므로 건너뛰지 않는다.
  await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 92, everyNthFrame: 1 });
  chapter('시작');
  await say('PortTrust — 터미널과 운송사가 각자의 노드로 같은 원장을 검증하는 화물 인수·인계 시스템\n로컬 Fabric 네트워크를 자동 조작한 녹화이며, 화물과 계정은 모두 가상입니다.', 6000);
  if (!frames.length || frames[0].at - chapters[0].at > 1) throw new Error('첫 화면이 녹화되지 않았습니다.');

  chapter('1. 터미널: 반출 등록');
  await say('1. 터미널 담당자가 반출을 등록합니다. 사진 파일은 서버에 두고 SHA-256 해시를 원장에 남깁니다.', 3000);
  await tap(page.getByRole('link', { name: '터미널 담당자' }));
  await tap(page.getByRole('main').getByRole('link', { name: '반출 등록' }));
  await page.getByRole('heading', { name: '반출 등록' }).waitFor();
  const containerNo = container();
  await page.getByText('추가 정보 입력').click();
  await page.getByLabel('인계 번호').fill(id);
  await page.getByText('추가 정보 입력').click();
  await top();
  await type('컨테이너 번호', containerNo);
  await type('봉인번호', 'SL2026BUS001');
  for (const [group, option] of [['봉인 상태', '온전'], ['외관 파손', '없음'], ['도어 잠금', '정상'], ['바닥 청결', '깨끗함']]) { await pick(group, option); await sleep(250); }
  await attach('door', containerNo, '컨테이너 문.png');
  await attach('seal', 'SL2026BUS001', '봉인.png');
  await show(page.getByText('봉인.png'), 1200);
  await tap(button('등록하기'));
  await state('현장 확인 대기');
  await top();
  await say('양측 Peer가 모두 보증해 커밋되었습니다. 같은 컨테이너는 이 인계가 끝날 때까지 다시 등록할 수 없습니다.', 6000);

  chapter('2. 운송사: 현장 확인');
  await visit('/carrier');
  await say('2. 배정된 기사의 목록 맨 위에 할 일이 나타납니다. 현장에서 봉인과 외관을 직접 확인합니다.', 3000);
  await tap(page.getByRole('link', { name: id }));
  await type('실제로 본 봉인번호', 'SL2026BUS001');
  for (const [group, option] of [['봉인 상태', '온전'], ['외관 파손', '없음'], ['도어 잠금', '정상']]) { await pick(group, option); await sleep(250); }
  await tap(button('현장 확인 완료'));
  await state('승인 대기');
  await sleep(1500);

  chapter('3. 배정되지 않은 기사 차단');
  await say('3. 배정되지 않은 운송 기사 2로 바꿔 승인해 봅니다.', 2000);
  await switchTo('driver02', '운송 기사 2', 'carrier_drv_02');
  await tap(page.getByText('권한 검사 직접 확인하기'));
  await tap(button('업무 승인'));
  await page.getByRole('checkbox').check();
  await tap(button('승인하기'));
  await show(page.getByText('UNASSIGNED_DRIVER'), 500);
  await say('화면이 아니라 체인코드가 인증서의 신원을 보고 거부했습니다(403 UNASSIGNED_DRIVER).', 5000);
  await switchTo('driver01', '운송 기사 1', 'carrier_drv_01');

  chapter('4. 양측 업무 승인');
  await visit(`/terminal/handovers/${id}`);
  await say('4. 터미널이 먼저 승인합니다. 브라우저가 화면 내용의 해시를 다시 계산해 원장과 대조합니다.', 2500);
  await show(page.getByRole('heading', { name: '현장 사진·서류' }), 2500);
  await tap(page.getByRole('checkbox'));
  await page.getByRole('checkbox').check();
  await tap(button('승인하기'));
  await state('한쪽만 승인');
  await top();
  await say('Peer 보증은 양측이 했지만 업무 승인은 한쪽뿐이라 인계는 끝나지 않습니다.', 5000);
  await visit(`/carrier/handovers/${id}`);
  await say('운송사도 같은 내용에 승인합니다.', 1500);
  await tap(page.getByRole('checkbox'));
  await page.getByRole('checkbox').check();
  await tap(button('승인하기'));
  await state('인계 완료');
  await top();
  await sleep(2500);

  chapter('5. 이의 제기와 정정 합의');
  await say('5. 완료된 뒤 봉인번호 오류를 발견했습니다. 원본은 고칠 수 없고, 정정을 제안해 상대가 합의해야 합니다.', 4000);
  await tap(button('이의 제기'));
  await page.getByLabel('사유').fill('봉인번호 오입력');
  await attach('seal', 'SL2026BUS009', '실제 봉인.png');
  await tap(button('이의 제기하기'));
  await state('이의 제기 중');
  await visit(`/terminal/handovers/${id}`);
  await say('터미널이 바로잡을 값을 제안합니다.', 1500);
  await page.getByLabel('사유').fill('현장 재확인');
  await page.getByLabel('정정 내용 요약').fill('봉인번호 정정');
  await page.getByLabel('바로잡을 항목 추가').selectOption('sealNo');
  await page.getByRole('textbox', { name: '봉인번호' }).fill('SL2026BUS009');
  await tap(button('정정안 보내기'));
  await page.getByText('원장에 반영되었습니다').first().waitFor();
  await visit(`/carrier/handovers/${id}`);
  await say('제안한 쪽은 스스로 동의할 수 없습니다. 운송사가 동의해야 효력이 생깁니다.', 2500);
  await tap(button('동의하기'));
  await state('인계 완료');
  await say('원본 값은 그대로 두고, 합의한 정정값을 함께 표시합니다.');
  await show(page.getByText('합의 정정값'), 5000);

  chapter('6. 관제: 기술 검증과 증빙 변조');
  await visit(`/monitor/handovers/${id}`);
  await say('6. 관제는 업무 승인과 기술 검증(Peer 보증·커밋 결과)을 따로 보여줍니다.');
  await show(page.getByRole('heading', { name: '기술 검증 (Fabric)' }), 5000);
  await tap(button('위변조 검사'));
  await page.getByText('원본과 일치').nth(2).waitFor();
  await say('저장된 사진이 원장의 해시와 일치합니다. 이제 서버에서 파일에 1바이트를 덧붙여 보겠습니다.', 4500);
  // 이 네트워크에서 가장 최근에 저장된 터미널 증빙이 이 인계의 사진이다.
  docker('exec', 'api-terminal', 'sh', '-c', 'f=$(find /evidence/terminal -type f -exec stat -c "%Y %n" {} + | sort -n | tail -1 | cut -d" " -f2-) && chmod u+w "$f" && printf x >> "$f"');
  await tap(button('위변조 검사'));
  await page.getByText('변조 의심').first().waitFor();
  await say('1바이트만 달라져도 변조로 드러납니다. 원본을 다시 올려도 변조된 파일을 덮어쓰지 않습니다.', 5500);

  chapter('7. 장애: 모르는 것을 정상으로 표시하지 않음');
  await visit('/monitor');
  await say('7. 관제는 양측 Peer에 직접 물어 블록 해시와 COMMIT_HASH를 비교합니다.');
  await page.getByText('MATCHED').first().waitFor();
  await sleep(4000);
  await say('운송사 Peer를 멈춥니다. (docker stop peer0.carrier)', 1500);
  docker('stop', 'peer0.carrier');
  await page.getByText('UNAVAILABLE').first().waitFor();
  await say('비교할 수 없으면 이전의 정상 표시를 지웁니다. 이때는 쓰기도 503으로 거부됩니다(AND 보증의 대가).', 5500);
  await say('Peer를 다시 켭니다. (docker start peer0.carrier)', 1500);
  docker('start', 'peer0.carrier');
  await page.getByText('MATCHED').first().waitFor();
  await say('양측 원장을 다시 비교해 MATCHED로 돌아왔습니다.', 4000);
  chapter('끝');
  await say('동시 승인 충돌, 응답 유실, 재시작 복구 등 7개 시나리오는 scripts/gate-4.sh가 자동으로 검증합니다.\ngithub.com/jeonking80/PortTrust', 5500);
} catch (error) {
  failed = error;
  await page.screenshot({ path: path.join(ROOT, 'tests/results/demo-failed.png') }).catch(() => undefined);
}
await cdp.send('Page.stopScreencast').catch(() => undefined);
const end = Date.now() / 1000;
await browser.close();
docker('start', 'peer0.carrier');
if (failed) { rmSync(dir, { recursive: true }); throw failed; }

// 프레임마다 실제로 보인 시간을 그대로 써서 영상으로 묶는다. 속도를 바꾸거나 잘라내지 않는다.
const list = frames.map((f, i) => `file '${f.file}'\nduration ${Math.max(0.001, (frames[i + 1]?.at ?? end) - f.at).toFixed(4)}`).join('\n');
writeFileSync(path.join(dir, 'list.txt'), `${list}\nfile '${frames.at(-1).file}'\n`);
const out = path.join(ROOT, 'docs/demo');
mkdirSync(out, { recursive: true });
const ffmpeg = (...args) => execFileSync(process.env.FFMPEG_PATH || 'ffmpeg', ['-y', '-loglevel', 'error', ...args], { stdio: 'inherit' });
ffmpeg('-f', 'concat', '-safe', '0', '-i', path.join(dir, 'list.txt'), '-vf', `scale=${SIZE.width}:${SIZE.height},fps=15,format=yuv420p`,
  '-c:v', 'libx264', '-crf', '26', '-preset', 'slow', '-map_metadata', '-1', '-movflags', '+faststart', path.join(out, 'porttrust-demo.mp4'));
// README에 바로 보이는 6배속 요약
ffmpeg('-i', path.join(out, 'porttrust-demo.mp4'), '-vf', 'setpts=PTS/6,fps=4,scale=960:-1:flags=lanczos,split[a][b];[a]palettegen=max_colors=64:stats_mode=diff[p];[b][p]paletteuse=dither=none:diff_mode=rectangle',
  path.join(out, 'porttrust-demo-6x.gif'));
rmSync(dir, { recursive: true });
const start = frames[0].at;
const stamp = (at) => { const s = Math.max(0, Math.round(at - start)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
console.log(chapters.map((c) => `${stamp(c.at)} ${c.name}`).join('\n'));
console.log(`[확인] docs/demo/porttrust-demo.mp4 (${stamp(end)}), porttrust-demo-6x.gif`);
