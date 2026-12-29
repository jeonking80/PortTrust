import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

// 개발 서버도 nginx.conf와 같은 규칙으로 API를 연결한다.
const proxy = Object.fromEntries(Object.entries({ terminal: 4001, carrier: 4002, monitor: 4003 }).map(([portal, port]) => [
  `/${portal}/api/`,
  { target: `http://127.0.0.1:${port}`, rewrite: (path: string) => path.slice(portal.length + 1), cookiePathRewrite: `/${portal}/` },
]));

export default defineConfig({
  plugins: [react()],
  // 작은 글꼴 파일이 data: 주소로 묶이면 보안 정책(font-src 'self')에 막힌다.
  build: { assetsInlineLimit: 0 },
  server: { host: '127.0.0.1', port: 4000, strictPort: true, proxy },
  test: { environment: 'jsdom', include: ['test/**/*.test.{ts,tsx}'], restoreMocks: true },
});
