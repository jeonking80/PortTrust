// Gate 3에서 올리는 가상 현장 사진. 실제 사진이 아니라 그림이며, 화물 번호도 지어낸 값이다.
const door = (no) => `<svg xmlns="http://www.w3.org/2000/svg" width="960" height="720" viewBox="0 0 960 720">
<defs><linearGradient id="s" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#9fc3dd"/><stop offset="1" stop-color="#dfe9ef"/></linearGradient>
<linearGradient id="p" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#1c5fa8"/><stop offset="1" stop-color="#174f8d"/></linearGradient>
<pattern id="r" width="46" height="46" patternUnits="userSpaceOnUse"><path d="M0 0h14v46H0z" fill="#000" opacity=".13"/><path d="M14 0h4v46h-4z" fill="#fff" opacity=".12"/></pattern></defs>
<path fill="url(#s)" d="M0 0h960v560H0z"/><path fill="#8b949a" d="M0 540h960v180H0z"/><path fill="#6f787e" d="M0 540h960v12H0z"/><ellipse cx="480" cy="652" rx="370" ry="26" opacity=".35"/>
<path fill="#123f73" d="M140 70h680v580H140z"/><path fill="url(#p)" d="M164 98h308v524H164zM488 98h308v524H488z"/><path fill="url(#r)" d="M164 98h308v524H164zM488 98h308v524H488z"/>
${[236, 398, 562, 724].map((x) => `<path d="M${x} 86v548" stroke="#cfd8df" stroke-width="13"/><path d="M${x + 4} 86v548" stroke="#8d99a3" stroke-width="4"/><path d="M${x - 14} 150h28v16h-28zM${x - 14} 560h28v16h-28z" fill="#e4eaee"/>`).join('')}
<path d="M398 430h-92M562 430h92" stroke="#e4eaee" stroke-width="15" stroke-linecap="round"/><rect x="546" y="438" width="26" height="46" rx="5" fill="#f2b42c"/>
<text x="642" y="180" fill="#fff" font-family="Arial,sans-serif" font-weight="700" font-size="35" text-anchor="middle" transform="translate(0 20)">${no.slice(0, 4)}</text>
<text x="642" y="238" fill="#fff" font-family="Arial,sans-serif" font-weight="700" font-size="32" text-anchor="middle">${no.slice(4, 10)} ${no.slice(10)}</text></svg>`;
const seal = (no) => `<svg xmlns="http://www.w3.org/2000/svg" width="960" height="720" viewBox="0 0 960 720">
<defs><linearGradient id="p" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#1c5fa8"/><stop offset="1" stop-color="#174f8d"/></linearGradient>
<linearGradient id="b" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#9aa6af"/><stop offset=".4" stop-color="#eef2f5"/><stop offset="1" stop-color="#83909a"/></linearGradient></defs>
<path fill="url(#p)" d="M0 0h960v720H0z"/><path fill="#000" opacity=".14" d="M80 0h70v720H80zM770 0h70v720h-70z"/>
<path fill="url(#b)" d="M420 0h120v720H420z"/><path fill="#dfe6eb" d="M330 210h300v86H330z"/><path fill="#aab5bd" d="M330 280h300v16H330z"/>
<path fill="url(#b)" d="M462 180h36v190h-36z"/><circle cx="480" cy="176" r="34" fill="#c4ced6"/><rect x="300" y="352" width="360" height="150" rx="22" fill="#f2b42c"/><rect x="300" y="476" width="360" height="26" rx="13" fill="#cf9312"/>
<text x="480" y="442" fill="#14202b" font-family="Arial,sans-serif" font-weight="700" font-size="43" text-anchor="middle">${no}</text></svg>`;

/** 컨테이너 문(kind: door) 또는 봉인(kind: seal)의 PNG */
export async function drawPhoto(browser, kind, number) {
  const page = await browser.newPage({ viewport: { width: 960, height: 720 } });
  await page.setContent(`<body style="margin:0">${{ door, seal }[kind](number)}</body>`);
  const png = await page.screenshot();
  await page.close();
  return png;
}
