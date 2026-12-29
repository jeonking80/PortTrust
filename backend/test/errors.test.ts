import { isRejectedByOrderer, isTransactionNotFound, mapChaincodeError } from '../src/errors';
import { business, fabricError, orderer5xx, ordererLost, peerDown } from './fakes';

test.each<[string, unknown, number, string]>([
  ['업무 거부 409', business('PORTTRUST_ERR:409:CONTAINER_ALREADY_ACTIVE:진행 중'), 409, 'CONTAINER_ALREADY_ACTIVE'],
  ['권한 403', business('PORTTRUST_ERR:403:UNASSIGNED_DRIVER:x'), 403, 'UNASSIGNED_DRIVER'],
  ['없음 404', business('PORTTRUST_ERR:404:NOT_FOUND:x'), 404, 'NOT_FOUND'],
  ['입력 400, 여러 줄 메시지', business('PORTTRUST_ERR:400:INVALID_INPUT:첫 줄\n둘째 줄'), 400, 'INVALID_INPUT'],
  ['접두 문구 없는 정형 오류', fabricError(2, 'UNKNOWN', ['PORTTRUST_ERR:404:NOT_FOUND:x']), 404, 'NOT_FOUND'],
  ['허용하지 않은 상태 코드', business('PORTTRUST_ERR:200:FAKE:x'), 500, 'CHAINCODE_ERROR'],
  ['비정형 체인코드 예외', business('TypeError: x is undefined'), 500, 'CHAINCODE_ERROR'],
  ['메시지 중간에 섞인 문자열', business('잘못된 값 "PORTTRUST_ERR:403:FAKE:x"'), 500, 'CHAINCODE_ERROR'],
  ['Peer 연결 불가', peerDown(), 503, 'FAILED_ENDORSEMENT'],
  ['보증 수집 실패', fabricError(9, 'FAILED_PRECONDITION: no combination of peers can be derived'), 503, 'FAILED_ENDORSEMENT'],
  ['Fabric 오류가 아닌 예외', new Error('ENOENT'), 503, 'FAILED_ENDORSEMENT'],
  ['값이 없는 예외', undefined, 503, 'FAILED_ENDORSEMENT'],
])('체인코드 오류 분류: %s', (_name, error, httpStatus, code) => {
  expect(mapChaincodeError(error)).toMatchObject({ httpStatus, code });
});

test('비정형 체인코드 예외의 원문은 응답에 넣지 않는다', () => {
  expect(mapChaincodeError(business('secret at /usr/local/src')).message).not.toContain('secret');
});

test.each<[string, unknown, boolean]>([
  ['5xx 거부(no Raft leader)', orderer5xx(), true],
  ['4xx 거부', fabricError(10, 'ABORTED: received unsuccessful response from orderer: status=FORBIDDEN, info=x'), true],
  ['Orderer와 통신 실패', ordererLost(), false],
  ['Peer 연결 유실', peerDown(), false],
  ['시간 초과', fabricError(4, 'DEADLINE_EXCEEDED: submit timeout expired while broadcasting to ordering service'), false],
  ['Fabric 오류가 아닌 예외', new Error('no orderers could successfully process transaction'), false],
  ['값이 없는 예외', undefined, false],
])('Orderer 확정 거부 판단: %s', (_name, error, expected) => {
  expect(isRejectedByOrderer(error)).toBe(expected);
});

test('미출현 문구는 같은 txId일 때만 인정한다', () => {
  const error = fabricError(2, 'UNKNOWN', ['chaincode response 500, Failed to get transaction with id aa, error no such transaction ID [aa] in index']);
  expect(isTransactionNotFound(error, 'aa')).toBe(true);
  expect(isTransactionNotFound(error, 'bb')).toBe(false);
  expect(isTransactionNotFound(peerDown(), 'aa')).toBe(false);
});
