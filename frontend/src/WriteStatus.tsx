import { Link } from 'react-router';
import { inProgress, REQUEST } from './labels';
import { usePortal } from './session';
import { Badge, Hash, Notice } from './ui';
import type { Write } from './useWrite';

/** 자주 만나는 실패에는 사용자가 다음에 할 일을 덧붙인다. */
const ADVICE: Record<string, string> = {
  INVALID_MVCC: '상대방이 같은 때 처리했습니다. 바뀐 내용을 확인한 뒤 다시 시도하세요.',
  PAYLOAD_HASH_MISMATCH: '확인하는 사이 내용이 바뀌었습니다. 바뀐 내용을 다시 확인해 주세요.',
  FAILED_ENDORSEMENT: '터미널과 운송사 서버가 모두 켜져 있어야 처리할 수 있습니다. 잠시 뒤 다시 시도하세요.',
  UNASSIGNED_DRIVER: '배정된 기사 계정으로 다시 시도하세요.',
  CONTAINER_ALREADY_ACTIVE: '진행 중인 인계를 먼저 끝내거나 취소해야 합니다.',
  EVIDENCE_CORRUPTED_ON_DISK: '관제 담당자에게 알려 주세요.',
};

/** 쓰기 요청의 진행 상태. 결과를 모르면 모른다고 표시하고 실패나 완료로 보이지 않게 한다. */
export function WriteStatus({ write, done = '처리를 마쳤습니다.' }: { write: Write; done?: string }) {
  const { portal } = usePortal();
  const { state } = write;
  switch (state.phase) {
    case 'idle': return null;
    case 'sending': return <Notice tone="info" busy><strong>처리하고 있습니다.</strong> 양측 서버의 확인을 받는 중이니 잠시만 기다려 주세요.</Notice>;
    case 'committed': return <Notice tone="good"><strong>{done}</strong> 원장에 반영되었습니다. <small>거래 ID <Hash value={state.request.txId} /></small></Notice>;
    case 'failed': return <Notice tone="bad"><strong>처리되지 않았습니다.</strong> {state.message} {ADVICE[state.code]} <code>{state.code}</code></Notice>;
    case 'lost': return (
      <Notice tone="warn">
        <strong>서버의 응답을 받지 못해 처리 여부를 알 수 없습니다.</strong>{' '}
        아래 버튼으로 결과를 확인하세요. 이미 처리되었다면 그 결과를 보여주며, 두 번 처리되지 않습니다.
        <button type="button" onClick={write.resend}>결과 확인</button>
      </Notice>
    );
    case 'tracking': {
      const waiting = inProgress(state.request.status);
      return (
        <Notice tone="warn" busy={waiting}>
          <Badge label={REQUEST[state.request.status]} />{' '}
          {waiting
            ? '제출했지만 결과가 확정되지 않았습니다. 서버가 계속 확인하고 있으니 다시 제출하지 마세요.'
            : '제한 시간 안에 결과를 찾지 못했습니다. 실패로 단정할 수 없으니 다시 확인하세요.'}{' '}
          <Link to={`/${portal}/requests`}>처리 내역</Link>에서도 볼 수 있습니다. <small>거래 ID <Hash value={state.request.txId} /></small>
          {state.note && <p>{state.note}</p>}
          {!waiting && <button type="button" onClick={write.reconcile}>원장 재확인</button>}
        </Notice>
      );
    }
  }
}
