import { Link } from 'react-router';
import { inProgress, REQUEST } from './labels';
import { usePortal } from './session';
import { Badge, Hash, Notice } from './ui';
import type { Write } from './useWrite';

/** 쓰기 요청의 진행 상태. 결과를 모르면 모른다고 표시하고 실패나 완료로 보이지 않게 한다. */
export function WriteStatus({ write }: { write: Write }) {
  const { portal } = usePortal();
  const { state } = write;
  switch (state.phase) {
    case 'idle': return null;
    case 'sending': return <Notice tone="info">처리 중입니다. 양측 Peer의 보증과 블록 생성을 기다리고 있습니다.</Notice>;
    case 'committed': return <Notice tone="good">원장에 반영되었습니다. 거래 ID <Hash value={state.request.txId} /></Notice>;
    case 'failed': return <Notice tone="bad"><strong>처리되지 않았습니다.</strong> {state.message} <code>{state.code}</code></Notice>;
    case 'lost': return (
      <Notice tone="warn">
        <strong>서버의 응답을 받지 못해 처리 여부를 알 수 없습니다.</strong>{' '}
        같은 요청 번호로 다시 보내면 이미 처리된 경우 그 결과를 받고, 두 번 처리되지 않습니다.{' '}
        <button type="button" onClick={write.resend}>같은 요청 번호로 결과 확인</button>
      </Notice>
    );
    case 'tracking': return (
      <Notice tone="warn">
        <Badge label={REQUEST[state.request.status]} />{' '}
        {inProgress(state.request.status)
          ? '제출했지만 결과가 확정되지 않았습니다. 서버가 원장을 계속 확인하고 있으니 다시 제출하지 마세요.'
          : '제한 시간 안에 원장에서 찾지 못했습니다. 실패로 단정할 수 없으니 원장을 다시 확인하세요.'}{' '}
        <Link to={`/${portal}/requests`}>내 요청</Link>에서도 볼 수 있습니다. 거래 ID <Hash value={state.request.txId} />
        {!inProgress(state.request.status) && <> <button type="button" onClick={write.reconcile}>원장 재확인</button></>}
        {state.note && <p>{state.note}</p>}
      </Notice>
    );
  }
}
