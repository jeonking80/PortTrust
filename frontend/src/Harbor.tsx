/** 처음 화면과 로그인 화면의 그림: 안벽 크레인이 컨테이너를 트럭에 내린다. */
export const Harbor = () => (
  <svg className="harbor" viewBox="0 0 640 420" preserveAspectRatio="xMidYMax slice" aria-hidden="true">
    <defs>
      <linearGradient id="hb-sea" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#1b5a8c" /><stop offset="1" stopColor="#0f3d66" /></linearGradient>
      <pattern id="hb-rib" width="9" height="9" patternUnits="userSpaceOnUse"><path d="M0 0h3v9H0z" fill="#000" opacity=".16" /></pattern>
    </defs>
    <circle cx="500" cy="118" r="46" fill="#ffd9a0" opacity=".9" />
    <path d="M0 236c70-26 130-30 200-12s120 6 190-14 160-14 250 14v80H0z" fill="#2a6b9e" opacity=".45" />
    <path d="M0 262h640v70H0z" fill="url(#hb-sea)" />
    {/* 배 */}
    <g>
      <path d="M-20 262h290l-26 54H-20z" fill="#c8402f" /><path d="M-20 262h290l-5 11H-20z" fill="#fff" opacity=".85" />
      {[['#f2a33a', 0, 234], ['#3d8fd1', 54, 234], ['#e9eef3', 108, 234], ['#2f9e83', 162, 234], ['#3d8fd1', 0, 206], ['#2f9e83', 54, 206], ['#f2a33a', 108, 206], ['#e9eef3', 0, 178], ['#d6553f', 54, 178]].map(([c, x, y]) => (
        <g key={`${x}/${y}`} transform={`translate(${x} ${y})`}><rect width="52" height="27" fill={c as string} /><rect width="52" height="27" fill="url(#hb-rib)" /><path d="M0 0h52v3H0z" fill="#fff" opacity=".35" /></g>
      ))}
    </g>
    {/* 안벽 */}
    <path d="M286 316h354v104H286z" fill="#0a2238" /><path d="M286 316h354v9H286z" fill="#f2c14e" /><path d="M0 332h286v88H0z" fill="#0c3355" />
    {/* 크레인 */}
    <g fill="none" stroke="#f4f7fa" strokeWidth="9" strokeLinejoin="round">
      <path d="M352 316l14-204M470 316l-14-204M356 236h110M150 112h380M366 112l44-72 46 72" />
      <path d="M410 40L190 108M410 40l110 68" strokeWidth="4" /><path d="M362 176h98M358 236l102-60" strokeWidth="4" />
    </g>
    <rect x="386" y="118" width="40" height="26" rx="3" fill="#f2a33a" />
    <path d="M536 117v96M584 117v96" stroke="#c9d6e2" strokeWidth="2.5" /><path d="M520 104h80v13h-80z" fill="#f2a33a" />
    <g transform="translate(512 213)"><rect width="96" height="42" fill="#1769d6" /><rect width="96" height="42" fill="url(#hb-rib)" /><path d="M0 0h96v5H0z" fill="#fff" opacity=".4" /></g>
    {/* 트럭 */}
    <g>
      <path d="M500 300h118v9H500z" fill="#d8e1ea" /><path d="M462 268h28l10 20v21h-38z" fill="#f4f7fa" /><path d="M468 273h19l7 15h-26z" fill="#1b3a57" />
      {[478, 528, 592, 612].map((x) => <g key={x}><circle cx={x} cy="311" r="10" fill="#14202b" /><circle cx={x} cy="311" r="4" fill="#8fa2b4" /></g>)}
    </g>
  </svg>
);
