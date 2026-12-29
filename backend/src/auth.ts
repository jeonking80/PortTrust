// 로컬 로그인 (기획서 3.4 B). 세션은 메모리에만 두므로 로그아웃하면 즉시 무효가 되고, 재시작하면 다시 로그인해야 한다.
import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { FABRIC_ACCOUNTS, type Instance } from './config';

const SESSION_MS = 8 * 60 * 60 * 1000;
const derive = promisify<string, Buffer, number, Buffer>(scrypt);

export interface Session { userId: string; enrollmentId: string; expiresAt: number }

export class Auth {
  private readonly sessions = new Map<string, Session>();
  readonly cookieName: string;

  constructor(private readonly instance: Instance, private readonly passwordHashes: Record<string, string>) {
    // 쿠키는 포트를 구분하지 않으므로 이름을 달리해 세 API에 동시에 로그인할 수 있게 한다.
    this.cookieName = `porttrust_${instance}`;
  }

  async login(userId: string, password: string): Promise<{ token: string; session: Session } | null> {
    const stored = Object.hasOwn(this.passwordHashes, userId) ? this.passwordHashes[userId] : null;
    // 없는 계정도 같은 시간이 걸리게 해 계정 존재 여부가 드러나지 않게 한다.
    const [salt, expected] = (stored ?? `${'0'.repeat(32)}:${'0'.repeat(64)}`).split(':').map((s) => Buffer.from(s, 'hex'));
    const matched = timingSafeEqual(await derive(password, salt, 32), expected);
    if (!stored || !matched) return null;

    const now = Date.now();
    for (const [token, s] of this.sessions) if (s.expiresAt <= now) this.sessions.delete(token);
    const token = randomBytes(32).toString('hex');
    const session = { userId, enrollmentId: FABRIC_ACCOUNTS[this.instance][userId], expiresAt: now + SESSION_MS };
    this.sessions.set(token, session);
    return { token, session };
  }

  find(cookieHeader: string | undefined): { token: string; session: Session } | null {
    const token = cookieHeader?.split(';').map((c) => c.trim().split('=')).find(([name]) => name === this.cookieName)?.[1];
    const session = token ? this.sessions.get(token) : undefined;
    return token && session && session.expiresAt > Date.now() ? { token, session } : null;
  }

  logout(token: string): void {
    this.sessions.delete(token);
  }
}

export function isBearer(header: string | undefined, token: string): boolean {
  const given = Buffer.from(header ?? '');
  const expected = Buffer.from(`Bearer ${token}`);
  return given.length === expected.length && timingSafeEqual(given, expected);
}
