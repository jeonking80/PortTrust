// 포털 공통 틀: 로그인, 메뉴, 시연용 계정 전환
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { Link, NavLink, Outlet } from 'react-router';
import { ApiFailure, call, type Portal, type Session } from './api';
import { PORTALS } from './labels';
import { isExpired, PortalProvider } from './session';
import { Field, Notice } from './ui';

type Login = (userId: string, password: string) => Promise<void>;

export function PortalShell({ portal }: { portal: Portal }) {
  // undefined: 확인 중, null: 로그인 필요
  const [session, setSession] = useState<Session | null | undefined>();
  const [error, setError] = useState<string | null>(null);
  // 시연 중 계정을 오갈 때 다시 입력하지 않도록 이 화면의 메모리에만 둔다. 새로 고치거나 로그아웃하면 사라진다.
  const passwords = useRef(new Map<string, string>());

  const refresh = useCallback(async () => {
    try {
      const { data } = await call<Session>(portal, 'GET', '/auth/me');
      setSession((s) => (s?.enrollmentId === data.enrollmentId ? s : data));
      setError(null);
    } catch (e) {
      if (isExpired(e)) {
        setSession(null);
        setError(null);
      } else {
        setError((e as ApiFailure).message);
      }
    }
  }, [portal]);
  useEffect(() => {
    void refresh();
    // 다른 탭에서 계정을 바꾸면 쿠키도 바뀐다. 화면의 계정과 실제 서명 계정이 어긋나지 않게 다시 확인한다.
    window.addEventListener('focus', refresh);
    return () => window.removeEventListener('focus', refresh);
  }, [refresh]);

  const login: Login = async (userId, password) => {
    const { data } = await call<Session>(portal, 'POST', '/auth/login', { json: { userId, password } });
    passwords.current.set(userId, password);
    setSession(data);
    setError(null);
  };
  const logout = async () => {
    try {
      await call(portal, 'POST', '/auth/logout');
    } catch (e) {
      if (!isExpired(e)) return setError(`로그아웃하지 못했습니다. ${(e as ApiFailure).message}`);
    }
    passwords.current.clear();
    setSession(null);
  };
  const expire = useCallback(() => setSession(null), []);
  const context = useMemo(() => session && { portal, session, expire }, [portal, session, expire]);

  return (
    <div className="shell" data-portal={portal}>
      <header>
        <Link to="/" className="brand">PortTrust</Link>
        <strong>{PORTALS[portal].name}</strong>
        {session && (
          <>
            <nav>
              <NavLink to={`/${portal}`} end>{portal === 'monitor' ? '관제' : '인계 목록'}</NavLink>
              {portal === 'terminal' && <NavLink to="/terminal/new">반출 등록</NavLink>}
              {portal !== 'monitor' && <NavLink to={`/${portal}/requests`}>내 요청</NavLink>}
            </nav>
            <div className="account">
              <span>{session.userId} <small>({session.enrollmentId})</small></span>
              {PORTALS[portal].accounts.filter((a) => a !== session.userId).map((userId) => (
                <SwitchAccount key={userId} userId={userId} login={login} remembered={() => passwords.current.get(userId)} />
              ))}
              <button type="button" onClick={logout}>로그아웃</button>
            </div>
          </>
        )}
      </header>
      <main>
        {error && <Notice tone="bad">{error} <button type="button" className="link" onClick={refresh}>다시 시도</button></Notice>}
        {context && <PortalProvider key={context.session.enrollmentId} value={context}><Outlet /></PortalProvider>}
        {session === null && <LoginForm accounts={PORTALS[portal].accounts} login={login} />}
      </main>
    </div>
  );
}

function useLogin(login: Login) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = async (userId: string, password: string) => {
    setBusy(true);
    setError(null);
    try {
      await login(userId, password);
      return true;
    } catch (e) {
      setError((e as ApiFailure).message);
      return false;
    } finally {
      setBusy(false);
    }
  };
  return { busy, error, run };
}

function LoginForm({ accounts, login }: { accounts: readonly string[]; login: Login }) {
  const [userId, setUserId] = useState(accounts[0]);
  const [password, setPassword] = useState('');
  const { busy, error, run } = useLogin(login);
  const onSubmit = (e: FormEvent) => { e.preventDefault(); void run(userId, password); };
  return (
    <form className="card login" onSubmit={onSubmit}>
      <h1>로그인</h1>
      <Field label="계정">
        <select name="userId" value={userId} onChange={(e) => setUserId(e.target.value)}>
          {accounts.map((a) => <option key={a}>{a}</option>)}
        </select>
      </Field>
      <Field label="비밀번호" hint="시연용 비밀번호는 network/demo-accounts.txt에 있습니다.">
        <input type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} />
      </Field>
      {error && <Notice tone="bad">{error}</Notice>}
      <button type="submit" className="primary" disabled={busy}>로그인</button>
    </form>
  );
}

/** 실제 로그인 API를 호출해 계정을 바꾼다. 처음 한 번은 그 계정의 비밀번호가 필요하다. */
function SwitchAccount({ userId, login, remembered }: { userId: string; login: Login; remembered: () => string | undefined }) {
  const [asking, setAsking] = useState(false);
  const [password, setPassword] = useState('');
  const { busy, error, run } = useLogin(login);
  const start = async () => {
    const known = remembered();
    // 기억한 비밀번호로 전환하지 못하면 입력칸을 열어 이유를 보여준다.
    if (!known || !(await run(userId, known))) setAsking(true);
  };
  if (!asking) return <button type="button" disabled={busy} onClick={start}>{userId}(으)로 전환</button>;
  return (
    <form className="switch" onSubmit={(e) => { e.preventDefault(); void run(userId, password); }}>
      <input type="password" aria-label={`${userId} 비밀번호`} placeholder={`${userId} 비밀번호`} autoComplete="off" autoFocus required
        value={password} onChange={(e) => setPassword(e.target.value)} />
      <button type="submit" disabled={busy}>전환</button>
      <button type="button" onClick={() => setAsking(false)}>취소</button>
      {error && <span role="alert" className="error">{error}</span>}
    </form>
  );
}
