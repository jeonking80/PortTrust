# Stage 0b 실행 방법과 결과

`TerminalOrgMSP`·`CarrierOrgMSP`·`porttrust-channel` 네트워크를 만들고, 점검용 체인코드로 계정·보증 정책·원장 정합성을 확인합니다.

## 준비
[Stage 0a](stage-0a.md)와 같고 `openssl`이 추가로 필요합니다. `scripts/install-pinned.sh`를 먼저 실행하세요.
비어 있어야 하는 포트: 5984, 7050, 7051, 7053, 7054, 7984, 8054, 9051, 9054. 모두 이 PC에서만 접속되도록 `127.0.0.1`에 엽니다.

## 명령

| 명령 | 하는 일 |
| :--- | :--- |
| `./scripts/gate-0b.sh` | 네트워크를 새로 만들어 전체 검증 후 정리(`--keep`: 유지). 이미 만든 네트워크가 있으면 중단 |
| `./scripts/network-up.sh` | 네트워크 생성. 이미 만들었으면 원장을 유지한 채 재시작 |
| `./scripts/deploy-cc.sh <폴더> <이름> <버전>` | 체인코드 설치·승인·커밋. 다시 실행하면 순번을 올려 갱신 |
| `./scripts/network-down.sh` | **원장·CA·인증서까지 모두 삭제** |

회사 프록시를 쓰면 `NPM_CAFILE=<CA PEM 경로>`를 앞에 붙입니다. 이 인증서는 체인코드 패키지에 들어가므로 패키지 ID가 달라집니다.

## 결과 (2026-12-28, Linux 클라우드 컨테이너)
전체 로그는 [evidence/gate-0b.log](evidence/gate-0b.log)에 있습니다. WSL2 + Docker Desktop에서 이 Gate를 따로 실행하지는 않았습니다. 같은 네트워크를 쓰는 Gate 3·4는 통과했습니다([기록](stage-5.md#wsl2--docker-desktop-확인)).

| 항목 | 결과 |
| :--- | :--- |
| 버전 | 모든 이미지가 정확한 패치 버전, 체인코드 런타임 `fabric-nodeenv:2.5.8`, `fabric-shim` 2.5.8 |
| 계정 5개 | 체인코드가 `hf.EnrollmentID`와 `role`을 인증서에서 읽음 |
| 쓰기 | 양쪽 조직에서 각각 커밋 `VALID`(0), 거래에 양측 보증 서명 존재 |
| 보증 정책 `AND` | 어느 쪽이든 한 조직만 보증하면 `ENDORSEMENT_POLICY_FAILURE`(10), 상태 미반영 |
| `auditor_01` | 원장·`qscc` 읽기 가능, 쓰기는 `PORTTRUST_ERR:403:UNAUTHORIZED_ROLE` |
| `COMMIT_HASH` | 양측 Peer의 64자 해시 일치 |
| 미출현 `txId` | 양측 모두 `no such transaction ID [<txId>] in index` |
| 재시작 | 컨테이너를 모두 멈췄다 다시 켜도 블록 높이와 해시 유지(수동 확인) |

## 설계 메모
- `test-network`를 치환하지 않고 `network/compose.yaml`과 `network/configtx/configtx.yaml`을 직접 작성했습니다. 치환 대상(조직명·도메인·부동 태그)이 많아 원본이 바뀌면 조용히 깨질 수 있기 때문입니다.
- 채널 기본 보증 정책도 `AND`입니다. 체인코드 배포 때 정책을 빠뜨려도 한 조직만으로 기록할 수 없습니다.
- `auditor` 쓰기 차단은 네트워크가 아니라 **체인코드의 `role` 검사**가 합니다. Stage 1의 모든 쓰기 함수에 이 검사가 필요합니다.
- CA·CouchDB 비밀번호는 처음 실행할 때 무작위로 만들어 `network/.env`에 저장합니다. 인증서·개인키와 함께 커밋되지 않습니다.
- `scripts/gate-0b/probe-chaincode`는 점검용이며 업무 체인코드가 아닙니다.
- 체인코드 설치가 `invalid UTF-8`로 실패하면 이미지 빌드(npm) 오류를 Peer가 전달하지 못한 것입니다. 원인은 `docker logs peer0.terminal`에서 확인합니다.
- 재시작 직후 1.6~6.9초 동안은 Orderer 관리 API가 응답해도 거래가 `no Raft leader`로 거부됩니다. `network-up.sh`는 블록 조회가 성공할 때까지 기다립니다. Stage 2 API는 이 확정 거부를 접수 여부를 모르는 타임아웃(`UNKNOWN`, 자동 재제출 금지)과 구분해야 합니다.

## Stage 1로 넘길 사항
- Peer는 `npm ci --omit=dev`만 실행하고 TypeScript를 컴파일하지 않습니다. 배포 전에 빌드하세요. `deploy-cc.sh`는 진입 파일이 없으면 중단하지만, 오래된 빌드 결과인지는 판별하지 못합니다.
- 체인코드 폴더만 Peer로 전송됩니다. `../shared/`를 실행 중에 참조할 수 없으므로 빌드 결과 안에 포함해야 합니다.
