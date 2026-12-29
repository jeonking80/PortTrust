// 관제 화면을 실제 브라우저로 열어 배지를 확인하고 화면을 저장한다.
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright-core';
import { password, resultPath } from './api';

export async function openDashboard() {
  const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : { channel: 'chromium' });
  const page = await browser.newPage({ viewport: { width: 1280, height: 620 }, locale: 'ko-KR' });
  page.setDefaultTimeout(30_000);
  await page.goto('http://localhost:4000/monitor');
  await page.getByLabel('비밀번호', { exact: true }).fill(password('auditor01'));
  await page.getByRole('button', { name: '로그인' }).click();
  return {
    /** 원장 상태와 Peer 배지가 기대대로 보일 때까지 기다린 뒤 저장한다. */
    capture: async (name: string, ledger: string, carrier: 'UP' | 'DOWN') => {
      const heading = (level: number, name: RegExp) => page.getByRole('heading', { level, name }).waitFor();
      await Promise.all([heading(2, new RegExp(` ${ledger}$`)), heading(3, /peer0\.terminal UP$/), heading(3, new RegExp(`peer0\\.carrier ${carrier}$`))]);
      mkdirSync(path.dirname(resultPath(name)), { recursive: true });
      await page.screenshot({ path: resultPath(`${name}.png`) });
    },
    close: () => browser.close(),
  };
}
