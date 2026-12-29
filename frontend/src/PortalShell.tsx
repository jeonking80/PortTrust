// 포털 공통 틀: 로그인, 메뉴, 시연용 계정 전환
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { Activity, ArrowLeft, ArrowLeftRight, CircleUser, ClipboardList, Container, History, LogOut, PackagePlus, type LucideIcon } from 'lucide-react';
import { Link, NavLink, Outlet } from 'react-router';
import { ApiFailure, call, type Portal, type Session } from './api';
import { Harbor } from './Harbor';
import { personName, PORTALS } from './labels';
import { isExpired, PortalProvider } from './session';
import { Loading, Notice, PasswordInput } from './ui';

type Login = (userId: string, password: string) => Promise<void>;

export function PortalShell({ portal }: { portal: Portal }) {
  // undefined: 확인 중, null: 로그인 필요
  const [session, setSession] = useState<Session | null | undefined>();
  const [error, setError] = useState<string | null>(null);
  const [accountOpen, setAccountOpen] = useState(false); // 좁은 화면에서만 접힌다.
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

  if (session === null) return <LoginPage portal={portal} login={login} notice={error} />;
  const menu = MENUS[portal];
  return (
    <div className="shell" data-portal={portal}>
      <header>
        <Link to="/" className="brand"><Container aria-hidden />PortTrust</Link>
        <strong className="portal">{PORTALS[portal].name}</strong>
        {session && (
          <>
            <nav aria-label="메뉴" onClick={() => setAccountOpen(false)}>
              {menu.map(({ to, label, icon: Icon }) => <NavLink key={to} to={to} end><Icon aria-hidden />{label}</NavLink>)}
            </nav>
            <button type="button" className="icon account-toggle" aria-label="계정 메뉴" aria-expanded={accountOpen} onClick={() => setAccountOpen(!accountOpen)}><CircleUser aria-hidden /></button>
            <div className="account" role="group" aria-label="로그인 계정" data-open={accountOpen || undefined}>
              <p><CircleUser aria-hidden /><span><strong>{personName(session.userId)}</strong><small>{session.enrollmentId}</small></span></p>
              {PORTALS[portal].accounts.filter((a) => a !== session.userId).map((userId) => (
                <SwitchAccount key={userId} userId={userId} login={login} remembered={() => passwords.current.get(userId)} />
              ))}
              <button type="button" onClick={logout}><LogOut aria-hidden />로그아웃</button>
            </div>
          </>
        )}
      </header>
      <main>
        {error && <Notice tone="bad">{error} <button type="button" className="link" onClick={refresh}>다시 시도</button></Notice>}
        {!session && !error && <Loading />}
        {context && <PortalProvider key={context.session.enrollmentId} value={context}><Outlet /></PortalProvider>}
      </main>
    </div>
  );
}

const MENUS: Record<Portal, { to: string; label: string; icon: LucideIcon }[]> = {
  terminal: [
    { to: '/terminal', label: '인계 업무', icon: ClipboardList }, { to: '/terminal/new', label: '반출 등록', icon: PackagePlus },
    { to: '/terminal/requests', label: '처리 내역', icon: History },
  ],
  carrier: [{ to: '/carrier', label: '내 배정', icon: ClipboardList }, { to: '/carrier/requests', label: '처리 내역', icon: History }],
  monitor: [{ to: '/monitor', label: '원장 상태', icon: Activity }, { to: '/monitor/handovers', label: '인계 조회', icon: ClipboardList }],
};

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

function LoginPage({ portal, login, notice }: { portal: Portal; login: Login; notice: string | null }) {
  const { accounts, name, description } = PORTALS[portal];
  const [userId, setUserId] = useState(accounts[0]);
  const [password, setPassword] = useState('');
  const { busy, error, run } = useLogin(login);
  const onSubmit = (e: FormEvent) => { e.preventDefault(); void run(userId, password); };
  return (
    <div className="login" data-portal={portal}>
      <title>{`로그인 | ${name}`}</title>
      <aside><Harbor /><div><Link to="/" className="brand"><Container aria-hidden />PortTrust</Link><p>{description}</p></div></aside>
      <main>
        <form onSubmit={onSubmit}>
          <h1>{name} 로그인</h1>
          {notice && <Notice tone="bad">{notice}</Notice>}
          {accounts.length > 1 ? (
            <fieldset className="people">
              <legend>누구로 로그인할까요?</legend>
              {accounts.map((a) => (
                <label key={a}><input type="radio" name="userId" checked={userId === a} onChange={() => setUserId(a)} /><CircleUser aria-hidden />
                  <span><strong>{personName(a)}</strong><small>{a}</small></span></label>
              ))}
            </fieldset>
          ) : <p className="person"><CircleUser aria-hidden /><span><strong>{personName(userId)}</strong><small>{userId}</small></span></p>}
          <div className="field"><span>비밀번호</span><PasswordInput label="비밀번호" value={password} onChange={setPassword} autoFocus /></div>
          {error && <Notice tone="bad">{error}</Notice>}
          <button type="submit" className="primary big" disabled={busy}>{busy ? '확인하는 중…' : '로그인'}</button>
          <small>시연용 비밀번호는 network/demo-accounts.txt 파일에 있습니다.</small>
          <Link to="/" className="back"><ArrowLeft aria-hidden />다른 역할 선택</Link>
        </form>
      </main>
    </div>
  );
}

/** 실제 로그인 API를 호출해 계정을 바꾼다. 처음 한 번은 그 계정의 비밀번호가 필요하다. */
function SwitchAccount({ userId, login, remembered }: { userId: string; login: Login; remembered: () => string | undefined }) {
  const [asking, setAsking] = useState(false);
  const [password, setPassword] = useState('');
  const { busy, error, run } = useLogin(login);
  const name = personName(userId);
  const start = async () => {
    const known = remembered();
    // 기억한 비밀번호로 전환하지 못하면 입력칸을 열어 이유를 보여준다.
    if (!known || !(await run(userId, known))) setAsking(true);
  };
  if (!asking) return <button type="button" disabled={busy} onClick={start}><ArrowLeftRight aria-hidden />{name}로 전환</button>;
  return (
    <form className="switch" onSubmit={(e) => { e.preventDefault(); void run(userId, password); }}>
      <PasswordInput label={`${name} 비밀번호`} value={password} onChange={setPassword} autoFocus />
      {error && <span role="alert" className="error">{error}</span>}
      <div><button type="submit" className="primary" disabled={busy}>전환</button><button type="button" onClick={() => setAsking(false)}>취소</button></div>
    </form>
  );
}
