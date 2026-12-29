# Stage 4: 필수 검증 시나리오 7종 자동화

기획서 4절의 시나리오를 실제 Fabric 네트워크, API 3기, 웹 화면에서 자동으로 확인합니다.

## 실행

처음 한 번은 화면 저장에 쓸 브라우저를 설치합니다. 이미 있는 Chromium을 쓰려면 `CHROMIUM_PATH`를 지정합니다.
```bash
(cd scripts/gate-3 && npm ci && npx playwright-core install chromium)
```
새 네트워크를 만들어 전체를 확인하고 정리합니다(약 5분).
```bash
./scripts/gate-4.sh
```
`--keep`을 붙이면 네트워크가 남아, 양측 원장 비교나 시나리오 하나만 다시 실행할 수 있습니다.
```bash
./scripts/verify-ledger-sync.sh
```
```bash
(cd backend && npx jest -c ../tests/jest.config.js mvcc-barrier)
```
`failure-recovery`는 컨테이너를 멈추므로 다른 시험과 함께 실행하지 않습니다. 또 API가 `TX_RECONCILE_TIMEOUT_SEC=10`, `SYNC_STALL_THRESHOLD_SEC=5`로 떠 있어야 합니다(`gate-4.sh`가 설정).

## 시나리오별 시험과 증적

증적은 [evidence/gate-4](evidence/gate-4)에 있고, 다시 실행한 결과는 `tests/results/`에 생깁니다.

| # | 시험 | 확인하는 것 | 증적 |
| :---: | :--- | :--- | :--- |
| 1 | `e2e/single-approval` | 터미널만 승인하면 `PARTIALLY_APPROVED`. 한쪽 Peer만 보증한 등록·승인은 코드 10, `422` | `1a`, `1b` |
| 2 | `e2e/access-and-state` | 거부 조합 54가지의 HTTP와 오류 코드. 거부된 뒤 원장이 그대로인지. 이상 발견 시 `DISPUTED` 직행, 기존 신고 파손의 정상 완료 | `2` |
| 3 | `e2e/mvcc-barrier` | 동시 승인 5회, 같은 컨테이너 동시 등록 5회 모두 200 1건·409(코드 11) 1건. 늦은 커밋도 코드 11 | `3a`~`3c` |
| 4 | `e2e/evidence-integrity` | `VERIFIED` → `MISMATCH` → 덮어쓰기 거부 → `MISSING` → `VERIFIED`, 재업로드 시 기존 파일 유지 | `4` |
| 5 | `e2e/failure-recovery` | Peer 중단 `503`, `UNKNOWN`·`PENDING` `202`, 재제출 차단, 만료 정지와 만료, 늦은 커밋 보정, `FAILED_INTERRUPTED`, 블록 높이 시계열 | `5-peer-outage`, `5c`, `5e` |
| 6 | `scripts/verify-ledger-sync.ts`, `unit/monitor-sync`, `e2e/failure-recovery` | 정상 `MATCHED`, 중단 시 `UNAVAILABLE`, 모의 `DIVERGED`·`SYNC_STALLED`, 관제 화면 | `6a`, `6b`, `5d` |
| 7 | `e2e/correction-approval` | 중복 제안·자기 승인·미배정 승인 차단, 철회·반려 후 재제안, 두 갈래 합의, 원본 불변, 재등록 1회 | `7a`, `7b` |

`SYNC_STALLED`는 모의 시험 외에 실제 네트워크에서도 재현합니다. 운송사 Peer가 멈춘 동안 블록 2개를 만들고, Orderer를 멈춘 채 Peer를 켜 따라잡지 못하게 합니다.

## 이 단계에서 찾아 고친 결함

**한쪽 Peer가 재시작되면 그때 진행 중이던 인계의 승인·정정이 계속 `503`으로 막혔습니다.**

- **원인:** 켜져 있던 Peer는 상태를 캐시에서 읽어 쓴 순서 그대로, 재시작한 Peer는 CouchDB에서 읽어 키가 정렬된 순서로 받습니다. 체인코드가 읽은 순서대로 다시 썼기 때문에 값은 같아도 바이트가 달라 양측 보증이 어긋났습니다(`ProposalResponsePayloads do not match`).
- **재현:** 고치기 전에는 승인, 완료 승인, 정정 합의를 각각 4초 간격으로 5번 보내 15번 모두 `503`이었습니다. 데이터가 잘못 커밋되지는 않았습니다.
- **수정:** 원장에 쓰는 값과 쓰기 함수의 응답을 `payloadHash`와 같은 정규화 JSON으로 만듭니다(`chaincode/src/ledger.ts`, `contract.ts`). 필드, 해시, API 형식은 바뀌지 않습니다.
- **기존 데이터:** 같은 네트워크에 체인코드만 갱신하자 막혀 있던 인계도 승인되었습니다. 옮기는 작업은 필요 없습니다.
- **재발 방지:** 단위 테스트의 가짜 원장이 모든 쓰기를 키 순서를 뒤집어 한 번 더 실행하고 결과를 비교합니다. 고치기 전 코드는 78건 중 29건이 실패합니다. 실제 네트워크에서는 `failure-recovery`의 Peer 재시작 시험이 확인합니다.

## 구현하며 정한 것
- **운영 코드를 그대로 연결합니다.** 보증과 제출 사이를 멈추는 일은 배포된 API로는 때를 맞출 수 없습니다. 그래서 시나리오 3과 1(b), 5(b)는 `backend/src`의 거래 처리기와 원장 연결을 시험 안에서 실제 네트워크에 붙이고 그 사이만 바꿉니다. 운영 코드에 시험용 통로를 만들지 않았습니다.
- 단일 Peer 보증은 `peer` CLI 대신 Gateway의 `endorsingOrganizations`로 합니다(기획서가 허용한 두 방법 중 하나). 보증한 조직과 코드 10은 양측 Peer의 `qscc`로 다시 확인합니다.
- 감사자의 쓰기는 API에서 먼저 막히므로(`READ_ONLY_INSTANCE`), 감사자 인증서로 직접 호출해 체인코드의 `UNAUTHORIZED_ROLE`도 확인합니다.
- `verify-ledger-sync`는 `api-monitor`를 거치지 않습니다. 판정 뒤에 0번부터 모든 블록을 대조하며, `MATCHED`가 아니면 종료 코드 1입니다.
- `tests/`에는 별도 패키지를 두지 않고 `backend`와 `scripts/gate-3`에 고정한 버전을 씁니다.

## Stage 3 검수 의견 반영
- `S3-R1`: 화면을 떠난 뒤 도착한 결과가 화면을 옮기지 않으며, 다시 그려지기 전의 중복 제출도 막습니다.
- `S3-S1`: 이력의 "원장 조회"는 펼친 거래만 원장에 묻습니다.
- `S3-S2`: 기억한 비밀번호로 계정을 전환하지 못하면 이유를 보여줍니다.
- 원장 배지 5종을 모두 화면 테스트로 확인합니다(Stage 3에서 빠졌던 부분).

## 알려진 한계
- `DIVERGED`는 정상적인 네트워크에서 만들 수 없어 모의 응답으로만 확인합니다.
- 제출 응답 유실은 Orderer가 접수한 뒤 응답을 버리는 방식으로 흉내 냅니다. Orderer를 실제로 멈춘 경우는 5(c)가 확인합니다.
- 만료와 정체 기준은 시험 시간을 줄이려고 10초와 5초로 낮춥니다. 기본값(180초, 30초)으로는 실제 시간을 기다려 보지 않았습니다.
- Peer가 다시 켜진 직후에는 관제가 `MATCHED`여도 쓰기가 잠깐 `503`일 수 있습니다. Peer가 상대를 다시 찾기 전이며(`no combination of peers …`), 4번 재시작해 보니 1번 나타났고 재시작 후 4초 안에 풀렸습니다. 위의 키 순서 결함과는 다른 현상이고, 새 요청 번호로 다시 보내면 됩니다.
- WSL2 + Docker Desktop에서는 Stage 4 커밋으로 통과했습니다([기록](stage-5.md#wsl2--docker-desktop-확인)).

## 결과 (2026-12-29, Linux 클라우드 컨테이너)
- Gate 4 통과([로그](evidence/gate-4.log), 4분 27초). 시나리오 시험 80건(단위 6건 포함), 공용 23건, 체인코드 78건, API 91건, 화면 42건.
- 끝난 뒤 양측 원장의 블록 52개가 모두 일치했습니다.
- 첫 최종 실행에서는 Peer 재시작 시험이 바로 위의 일시 `503` 때문에 1건 실패했습니다. 시험이 터미널 쪽만 복구를 기다린 탓이라 양쪽 모두 기다리게 고쳤고, 이후 Gate 4 전체 1번과 해당 시험 3번을 이어서 통과했습니다.
- 체인코드와 화면이 바뀌어 Gate 3, 2, 1, 0b도 다시 실행해 통과했습니다.
- 배리어를 빼거나, 정규화를 되돌리거나, Stage 3 의견 반영분을 되돌린 변이 8건은 모두 시험이 실패했습니다.
