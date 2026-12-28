# Stage 0a 실행 방법과 결과

표준 `fabric-samples/test-network`(Org1/Org2)를 고정 버전으로 띄우고, 첫 거래가 보증 → 커밋 → 양측 Peer 조회까지 되는지 확인합니다.

## 준비
- Linux x86_64 또는 WSL2. 저장소는 `/mnt/c`가 아닌 WSL2 홈 아래에 둡니다.
- Docker와 Compose v2(8GB 이상 권장), Node.js 22.12.0 이상, `git`, `curl`, `jq`
- 비어 있어야 하는 포트: 5984, 7050, 7051, 7053, 7054, 7984, 8054, 9051, 9054, 9443, 9444, 9445, 17054, 18054, 19054

## 실행
```bash
./scripts/install-pinned.sh
```
```bash
./scripts/gate-0a.sh
```
마지막 줄에 `[통과] Gate 0a`가 나오면 성공입니다. 네트워크는 자동으로 정리되며, 계속 쓰려면 `--keep`을 붙입니다.
다른 `test-network`가 떠 있으면 이 스크립트가 내리므로 먼저 확인하세요.

회사 프록시 때문에 체인코드 설치 중 인증서 오류가 나면 `NPM_CAFILE=<CA PEM 경로>`를 앞에 붙여 실행합니다. PC의 npm과 체인코드 컨테이너의 npm에 모두 적용됩니다.

## 결과 (2026-12-28, Linux 클라우드 컨테이너)
전체 로그는 [evidence/gate-0a.log](evidence/gate-0a.log)에 있습니다. **WSL2 + Docker Desktop에서는 아직 실행하지 않았습니다**([작업지시서](work-orders/stage-0a-wsl2.md)).

| 항목 | 결과 |
| :--- | :--- |
| 첫 쓰기 거래 | 커밋 `VALID`(0), 양측 Peer 조회 결과 일치 |
| 보증 정책 `AND` | 한쪽 조직만 보증한 거래는 `ENDORSEMENT_POLICY_FAILURE`(10)로 거부 |
| `COMMIT_HASH` | 양측 블록 메타데이터 인덱스 4의 값 일치(`common.Metadata`를 풀어 얻은 64자 해시) |
| 네트워크 메모리 사용량 | 컨테이너 10개 합계 약 490MB(유휴 상태) |

## 확정한 버전
`node:22.24.0-alpine`, `@hyperledger/fabric-protos` 0.3.8, `@grpc/grpc-js` 1.14.7. 나머지는 `scripts/versions.env`를 참고하세요.

## Stage 0b로 넘길 사항
- 샘플 체인코드는 `fabric-shim` 2.5.6을 고정하고 있습니다. 우리 체인코드는 2.5.8을 정확히 지정해야 합니다.
- Peer는 체인코드를 배포할 때마다 중간 컨테이너와 이미지를 남깁니다. `gate-0a.sh`처럼 정리 단계가 필요합니다.
- `qscc` 미출현 문구는 `no such transaction ID [<txId>] in index`이고, 체인코드 오류 앞에는 `chaincode response 500, `이 붙습니다. 둘 다 실제 응답으로 확인했습니다.
- 관문은 PC에서 설치한 `node_modules`를 Alpine 컨테이너에 마운트하므로 네이티브 모듈을 제외합니다. Stage 2 API 이미지는 Dockerfile 안에서 `npm ci`를 실행합니다.
- 보증 단계의 체인코드 거부는 gRPC `ABORTED`(10), 조회 단계의 체인코드 오류는 `UNKNOWN`(2)으로 옵니다.
