// 쓰기 요청 하나의 진행 상태. 결과를 모르는 동안에는 새 요청을 만들지 않는다(기획서 3.6).
import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiFailure, call, newRequestId, NO_RESPONSE, type RequestView } from './api';
import { inProgress } from './labels';
import { isExpired, usePortal } from './session';

export type WriteState =
  | { phase: 'idle' }
  | { phase: 'sending' }
  /** 응답을 받지 못했다. 처리됐을 수도 있으므로 같은 요청 번호로만 다시 보낸다. */
  | { phase: 'lost'; requestId: string }
  /** 서버가 접수했지만 결과가 확정되지 않았다. */
  | { phase: 'tracking'; request: RequestView; note?: string }
  | { phase: 'committed'; request: RequestView }
  | { phase: 'failed'; code: string; message: string };

export interface Write {
  state: WriteState;
  /** 결과가 확정될 때까지 입력을 잠근다. */
  locked: boolean;
  submit: (action: string, handoverId: string, path: string, body: object) => void;
  resend: () => void;
  reconcile: () => void;
  reset: () => void;
}

const POLL_MS = 2_000;
const UNSETTLED: readonly WriteState['phase'][] = ['sending', 'lost', 'tracking'];

export function useWrite(onCommitted: (request: RequestView) => void): Write {
  const { portal, expire } = usePortal();
  const [state, setShown] = useState<WriteState>({ phase: 'idle' });
  // 화면이 다시 그려지기 전에도 중복 제출을 막을 수 있게 현재 단계를 따로 둔다.
  const phase = useRef<WriteState['phase']>('idle');
  // 화면을 떠난 뒤 도착한 결과로 이동하거나 다른 계정의 세션을 끝내지 않는다. 요청 자체는 '내 요청'에서 확인한다.
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const setState = useCallback((next: WriteState) => { phase.current = next.phase; setShown(next); }, []);
  const attempt = useRef<{ requestId: string; path: string; body: object } | null>(null);
  const committed = useRef(onCommitted);
  useEffect(() => { committed.current = onCommitted; });

  const settle = useCallback((request: RequestView, note?: string) => {
    if (!mounted.current) return;
    if (request.status === 'COMMITTED') {
      setState({ phase: 'committed', request });
      committed.current(request);
    } else if (inProgress(request.status) || request.status === 'UNKNOWN_EXPIRED') {
      setState({ phase: 'tracking', request, note });
    } else {
      setState({ phase: 'failed', code: request.error!.code, message: request.error!.message });
    }
  }, [setState]);

  const send = useCallback(async () => {
    const { requestId, path, body } = attempt.current!;
    setState({ phase: 'sending' });
    try {
      settle((await call<RequestView>(portal, 'POST', path, { json: body, requestId })).data);
    } catch (e) {
      if (!mounted.current) return;
      const error = e as ApiFailure;
      if (isExpired(error)) return expire();
      // 서버 내부 오류는 거래를 제출한 뒤에 났을 수도 있다.
      if (error.code === NO_RESPONSE || error.code === 'INTERNAL_ERROR') setState({ phase: 'lost', requestId });
      else setState({ phase: 'failed', code: error.code, message: error.message });
    }
  }, [portal, expire, settle, setState]);

  const request = state.phase === 'tracking' ? state.request : null;
  useEffect(() => {
    if (!request || !inProgress(request.status)) return;
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const { data } = await call<RequestView>(portal, 'GET', `/requests/${request.requestId}`, { signal: controller.signal });
        if (!controller.signal.aborted) settle(data);
      } catch (error) {
        if (controller.signal.aborted) return;
        if (isExpired(error)) expire();
        else setState({ phase: 'tracking', request: { ...request } }); // 다음 주기에 다시 확인한다.
      }
    }, POLL_MS);
    return () => { controller.abort(); clearTimeout(timer); };
  }, [request, portal, expire, settle, setState]);

  return {
    state,
    locked: UNSETTLED.includes(state.phase),
    submit: (action, handoverId, path, body) => {
      if (UNSETTLED.includes(phase.current)) return;
      attempt.current = { requestId: newRequestId(action, handoverId), path, body };
      void send();
    },
    resend: () => { if (phase.current === 'lost') void send(); },
    reconcile: async () => {
      if (!request) return;
      try {
        const { data } = await call<RequestView & { lookup: string }>(portal, 'POST', `/requests/${request.requestId}/reconcile`);
        settle(data, LOOKUP[data.lookup]);
      } catch (error) {
        if (!mounted.current) return;
        if (isExpired(error)) expire();
        else setState({ phase: 'tracking', request, note: (error as ApiFailure).message });
      }
    },
    reset: () => { if (!UNSETTLED.includes(phase.current)) setState({ phase: 'idle' }); },
  };
}

export const LOOKUP: Record<string, string> = {
  FOUND: '원장에서 거래를 찾았습니다.',
  NOT_FOUND: '원장에 아직 이 거래가 없습니다.',
  PEER_UNAVAILABLE: 'Peer에 연결할 수 없어 확인하지 못했습니다.',
  NOT_NEEDED: '이미 결과가 확정된 요청입니다.',
};
