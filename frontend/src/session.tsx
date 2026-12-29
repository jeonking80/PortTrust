// 포털 하나의 로그인 상태와 데이터 조회
import { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { ApiFailure, call, type Portal, type Session } from './api';

export interface PortalContext {
  portal: Portal;
  session: Session;
  /** 세션이 끝났을 때(401) 로그인 화면으로 돌아간다. */
  expire: () => void;
}
const Context = createContext<PortalContext | null>(null);
export const PortalProvider = Context.Provider;
export const usePortal = (): PortalContext => useContext(Context)!;

export const isExpired = (error: unknown): boolean => error instanceof ApiFailure && error.code === 'UNAUTHENTICATED';

export interface Query<T> {
  data?: T;
  /** 마지막 조회의 오류. data가 함께 있으면 그 전에 받은 값이다. */
  error?: ApiFailure;
  peer: string | null;
  reload: () => void;
}

/** 경로가 바뀌거나 reload하면 다시 읽고, intervalMs가 있으면 주기적으로 갱신한다. */
export function useQuery<T>(path: string, intervalMs = 0): Query<T> {
  const { portal, expire } = usePortal();
  const [state, setState] = useState<{ path: string; data?: T; error?: ApiFailure; peer: string | null }>({ path, peer: null });
  const [version, setVersion] = useState(0);
  const reload = useCallback(() => setVersion((v) => v + 1), []);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const load = async () => {
      try {
        const { data, peer } = await call<T>(portal, 'GET', path, { signal });
        if (signal.aborted) return;
        setState({ path, data, peer });
      } catch (error) {
        if (signal.aborted) return;
        if (isExpired(error)) return expire();
        setState((s) => ({ ...(s.path === path ? s : { peer: null }), path, error: error as ApiFailure }));
      }
      if (intervalMs) timer = setTimeout(load, intervalMs);
    };
    void load();
    return () => { controller.abort(); clearTimeout(timer); };
  }, [portal, path, intervalMs, version, expire]);

  // 경로가 막 바뀐 순간에 이전 경로의 데이터를 보여주지 않는다.
  return state.path === path ? { ...state, reload } : { peer: null, reload };
}
