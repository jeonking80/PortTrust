# Stage 2: 분리 API 3기

같은 코드(`backend/`)를 세 컨테이너로 나눠 실행합니다. 요청·응답 형식은 [`backend/openapi.yaml`](../backend/openapi.yaml)에 있습니다.

| 컨테이너 | 주소 | 로그인 계정 → Fabric 계정 | 가진 키 | 증빙 볼륨 |
| :--- | :--- | :--- | :--- | :--- |
| `api-terminal` | `localhost:4001` | `operator01` → `term_op_01` | 터미널 1개 | 터미널 쓰기, 운송사 읽기 |
| `api-carrier` | `localhost:4002` | `driver01` → `carrier_drv_01`, `driver02` → `carrier_drv_02` | 운송사 2개 | 운송사 쓰기, 터미널 읽기 |
| `api-monitor` | `localhost:4003` | `auditor01` → 양 조직 `auditor_01` | 감사자 2개 | 모두 읽기 |

## 실행

```bash
./scripts/network-up.sh
```
```bash
./scripts/build-cc.sh
```
```bash
./scripts/deploy-cc.sh chaincode porttrust 1.0
```
```bash
./scripts/api-up.sh
```
로그인 비밀번호는 처음 한 번 무작위로 만들어 `network/demo-accounts.txt`에 저장합니다(커밋하지 않음). 컨테이너에는 해시만 전달합니다. `./scripts/network-down.sh`는 원장과 함께 요청 기록·증빙·비밀번호도 지웁니다.

전체 확인:
```bash
./scripts/gate-2.sh
```

## 쓰기 요청의 결과

| HTTP | `status` | 뜻 | 다시 시도 |
| :---: | :--- | :--- | :--- |
| 200 | `COMMITTED` | 원장에 반영됨 | 필요 없음 |
| 202 | `INIT` `SUBMITTING` `PENDING` `UNKNOWN` | **아직 모름.** 서버가 원장을 계속 확인 | 하지 않음. `GET /api/requests/{번호}`로 확인 |
| 202 | `UNKNOWN_EXPIRED` | 제한 시간 안에 찾지 못함. 실패로 단정할 수 없음 | 재확인(`reconcile`) 후 판단 |
| 409 | `INVALID_MVCC` | 다른 거래가 먼저 처리됨 | 내용을 다시 확인하고 새 번호로 |
| 422 | `INVALID_ENDORSEMENT_POLICY` `INVALID_OTHER` | 커밋 검증에서 무효 | 원인 확인 |
| 400·403·404·409·500 | `FAILED_ENDORSEMENT` | 체인코드가 거부하거나 오류. 미반영 | 원인을 고치고 새 번호로 |
| 503 | `FAILED_ENDORSEMENT` `FAILED_SUBMIT` `FAILED_INTERRUPTED` | Peer 연결 불가, Orderer 접수 거부, 제출 전 중단. 미반영 | 새 번호로 |

### Orderer 거부와 결과 미확인의 구분
Fabric `2.5.17` Gateway는 Orderer가 `SERVICE_UNAVAILABLE`로 거부해도 그 상태값을 전달하지 않습니다. 두 경우 모두 `UNAVAILABLE: no orderers could successfully process transaction`이고, 차이는 `details`뿐입니다(`internal/pkg/gateway/submit.go`와 실제 네트워크에서 확인).

| 상황 | `details` | 처리 |
| :--- | :--- | :--- |
| Orderer가 응답으로 거부(예: `no Raft leader`) | 비어 있음 | `503 FAILED_SUBMIT` |
| Orderer와 통신 실패 | 원인이 들어 있음 | `202 UNKNOWN` |

Orderer가 1대라는 전제이며, 여러 대로 늘리면 `backend/src/errors.ts`의 판단을 다시 검토해야 합니다.

## 명세에 없어 구현하며 정한 규칙
- **요청 상태 `FAILED_SUBMIT`(오류 코드 `ORDERER_REJECTED`)** 을 추가했습니다. 보증은 성공했으므로 `FAILED_ENDORSEMENT`와 구분합니다.
- 요청 번호는 `Idempotency-Key` 헤더로 받습니다. 실패한 요청도 같은 번호에는 저장된 결과를 돌려주므로 재시도에는 새 번호가 필요합니다.
- 등록·확인·이의 제기 전에 API가 증빙 파일이 실제로 저장되어 있는지 확인합니다. 없으면 `400 EVIDENCE_NOT_UPLOADED`이며 요청 번호를 쓰지 않습니다. 이 검사는 체인코드의 권한 검사보다 먼저입니다.
- 두 조직 API의 쓰기 경로는 같습니다. 소속·역할·배정 여부는 체인코드가 판단하고 API는 그 결과를 전달합니다.
- 운송사 목록은 로그인한 기사에게 배정된 건만 보여줍니다. 원장은 조직이 공유하므로 이것은 비밀 보호가 아니라 업무 목록이며, 번호를 알면 단건 조회는 됩니다.
- 관제의 인계 조회는 터미널 Peer가 멈추면 운송사 Peer로 읽고, 응답한 Peer를 `X-Ledger-Peer` 헤더로 밝힙니다. 원장 비교(`/api/monitor/status`)는 절대 우회하지 않습니다.
- 로그인 세션은 메모리에만 둡니다. 로그아웃하면 즉시 무효가 되고 API를 재시작하면 다시 로그인해야 합니다. 로그인에 성공하면 같은 브라우저의 이전 세션은 끝납니다(Stage 3에서 추가).

## 이번에 함께 고친 것
- `scripts/deploy-cc.sh`: 배포 직후 첫 거래가 간헐적으로 `no peer combination can satisfy the endorsement policy`로 실패했습니다. 상대 Peer의 체인코드 정보가 전파될 때까지 기다리도록 고쳤습니다.
- `backend/.npmrc`: `better-sqlite3`는 컴파일된 파일을 포함하지만 `npm ci`가 소스 컴파일을 시도해 Python이 없는 환경에서 실패했습니다. 설치 스크립트를 껐습니다.

## 알려진 한계
- Peer를 재시작하면 원장이 `MATCHED`가 된 뒤에도 Peer끼리 서로를 다시 찾을 때까지 몇 초간 쓰기가 `503 FAILED_ENDORSEMENT`로 실패할 수 있습니다. 미반영이 확실하므로 새 번호로 다시 시도하면 됩니다.
- 로그인 시도 횟수 제한과 HTTPS가 없습니다. 포트는 이 PC(`127.0.0.1`)에만 엽니다.
- 증빙 파일의 형식은 요청의 `Content-Type`으로만 확인하고 내용은 검사하지 않습니다.
- 원장에 등록되지 않은 채 남은 증빙 파일은 자동으로 지우지 않습니다(기획서 1.3).
- 목록 응답은 최근 100건의 요청까지만 보여줍니다.
- WSL2 + Docker Desktop에서 이 단계의 Gate를 따로 실행하지는 않았습니다. 같은 체인코드와 API를 쓰는 Gate 3·4는 통과했습니다([기록](stage-5.md#wsl2--docker-desktop-확인)).

## 결과 (2026-12-29, Linux 클라우드 컨테이너)
- 단위테스트 89건 통과(Stage 3에서 2건 추가해 91건). 핵심 규칙 22개를 일부러 망가뜨렸을 때 모두 테스트가 실패하는 것도 확인했습니다.
- Gate 2 통과([로그](evidence/gate-2.log)). 배포·공용 스크립트를 고쳤으므로 Gate 1과 0b도 다시 실행했습니다.
- API가 계산한 블록 해시가 `peer channel getinfo`의 `currentBlockHash`와 일치했습니다.
