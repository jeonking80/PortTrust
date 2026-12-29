// 오류 분류 (기획서 3.6). Fabric 오류 문구에 의존하는 판단은 모두 이 파일에 둔다.
export class ApiError extends Error {
  constructor(readonly httpStatus: number, readonly code: string, message: string) {
    super(message);
  }
}

interface FabricError { message?: unknown; code?: unknown; details?: unknown }

function detailMessages(error: unknown): string[] {
  const details = (error as FabricError | null)?.details;
  return Array.isArray(details) ? details.map((d) => String((d as { message?: unknown })?.message ?? '')) : [];
}

/** 서버 로그용 원문 */
export function describe(error: unknown): string {
  return [String((error as FabricError | null)?.message ?? error), ...detailMessages(error)].join(' | ');
}

const FORMATTED = /(?:^|chaincode response 500,\s*)PORTTRUST_ERR:(\d{3}):([A-Z0-9_]+):([\s\S]*)/;
const BUSINESS_STATUS = ['400', '403', '404', '409'];

/** 업무 체인코드의 보증·조회 오류를 HTTP 오류로 바꾼다. qscc 오류에는 쓰지 않는다. */
export function mapChaincodeError(error: unknown): ApiError {
  const messages = detailMessages(error);
  const matches = messages.map((m) => FORMATTED.exec(m)).filter((m) => m !== null);
  const business = matches.find((m) => BUSINESS_STATUS.includes(m[1]));
  if (business) return new ApiError(Number(business[1]), business[2], business[3]);
  if (matches.length || messages.some((m) => m.startsWith('chaincode response 500, '))) {
    return new ApiError(500, 'CHAINCODE_ERROR', '체인코드에서 예기치 못한 오류가 발생했습니다.');
  }
  return new ApiError(503, 'FAILED_ENDORSEMENT', 'Peer에 연결할 수 없거나 필요한 보증을 받지 못했습니다. 원장에 반영되지 않았습니다.');
}

const GRPC_ABORTED = 10;
const GRPC_UNAVAILABLE = 14;

/**
 * Orderer가 접수를 확실히 거부했는가. 아니면 도달 여부를 모르는 것이므로 UNKNOWN으로 다뤄야 한다.
 *
 * Fabric 2.5.17 Gateway의 Submit은 다음과 같이 응답한다(internal/pkg/gateway/submit.go).
 * - Orderer가 4xx로 거부: ABORTED "received unsuccessful response from orderer: ..."
 * - 모든 Orderer가 5xx(SERVICE_UNAVAILABLE 등)로 거부: UNAVAILABLE "no orderers could ...", details 없음
 * - Orderer와의 통신 자체가 실패: 위와 같은 문구이지만 details에 원인이 들어 있다 → 도달 여부 불명
 * Orderer가 1대라는 전제다. 여러 대면 앞선 Orderer의 통신 실패가 ABORTED 응답에 가려질 수 있다.
 */
export function isRejectedByOrderer(error: unknown): boolean {
  const { code, message } = (error ?? {}) as FabricError;
  const text = String(message ?? '');
  if (code === GRPC_ABORTED) return text.includes('received unsuccessful response from orderer: ');
  return code === GRPC_UNAVAILABLE && text.includes('no orderers could successfully process transaction')
    && Array.isArray((error as FabricError).details) && detailMessages(error).length === 0;
}

/** qscc가 "그런 거래가 없다"고 정상적으로 답했는가. 그 밖의 오류는 확인 실패다. */
export function isTransactionNotFound(error: unknown, txId: string): boolean {
  return describe(error).includes(`no such transaction ID [${txId}] in index`);
}
