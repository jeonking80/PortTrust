# Stage 1: 공용 모듈과 체인코드

| 위치 | 내용 |
| :--- | :--- |
| `shared/` | 원장 타입, `payloadHash` 규약, ISO 6346·봉인·증빙 형식 규칙. 체인코드·API·프론트가 함께 사용 |
| `shared/test-vectors/payload-hash.json` | 해시 골든 벡터. 구현과 별개로 Python으로 계산한 기준값 |
| `chaincode/` | TypeScript 체인코드와 CouchDB 인덱스 5종 |

## 실행

```bash
./scripts/build-cc.sh
```
테스트를 통과해야 `chaincode/dist/index.js`를 새로 만듭니다. `shared/`는 이 파일 안에 포함되므로 체인코드 폴더만으로 배포됩니다.

```bash
./scripts/gate-1.sh
```
빌드 → 새 네트워크 → 배포 → 실제 거래 확인까지 하고 정리합니다(`--keep`: 유지). 준비 사항은 [Stage 0b](stage-0b.md)와 같습니다.

## 체인코드 함수
인자는 모두 문자열이고 **개수를 정확히 맞춰야 합니다.** 선택 인자를 쓰지 않을 때는 빈 문자열을 보냅니다. 개수가 틀리면 Fabric이 먼저 거부하며, 이 오류는 `PORTTRUST_ERR:` 형식이 아닙니다.

| 쓰기 함수 | 인자 |
| :--- | :--- |
| `RegisterHandover` | `handoverId`, JSON `{ containerNo, sealNo, assignedCarrierMsp, assignedDriverId, terminalCheck, evidences, supersedesHandoverId? }` |
| `RecordCarrierCheck` | `handoverId`, JSON `{ carrierCheck, evidences? }` |
| `ApproveByTerminal` / `ApproveByCarrier` | `handoverId`, `expectedPayloadHash` |
| `CancelHandover` | `handoverId`, 사유 |
| `RaiseDispute` | `handoverId`, JSON `{ reason, evidences, observedCheck? }` |
| `ProposeCorrection` | `handoverId`, JSON `{ resolutionType, reason, proposedChanges: { summary, adjustedFields }, evidenceHash? }` |
| `ApproveCorrection` | `correctionId`, 의견(선택) |
| `RejectCorrection` / `WithdrawCorrection` | `correctionId`, 사유 |

| 읽기 함수 | 인자 |
| :--- | :--- |
| `GetHandover` | `handoverId`. 원장 값에 `currentPayloadHash`를 더해 반환 |
| `GetHistory` / `GetDisputesByHandover` / `GetCorrectionsByHandover` | `handoverId` |
| `ListHandovers` | 상태(선택), 쪽당 건수(선택, 기본 50·최대 100), 다음 쪽 `bookmark`(선택) |
| `FindByContainer` | `containerNo` |

증빙 입력은 `{ evidenceId, fileName, mimeType, sizeBytes, sha256Hash, contentAddressedKey }`입니다. 단계·업로드 기관·시각은 체인코드가 정합니다.

## 명세에 없어 구현하며 정한 규칙
- `disputeId`·`correctionId`는 `{handoverId}:{seq}`입니다. 구분자와 섞이지 않도록 `handoverId`에는 `:`를 쓸 수 없습니다.
- 반출 등록과 이의 제기에는 증빙이 1건 이상 필요하고, 운송사 확인에서는 선택입니다.
- 배정 운송사는 `CarrierOrgMSP`만 허용합니다. 다른 값이면 아무도 인수할 수 없는 인계가 됩니다. 기사 ID가 실제 CA 계정인지는 체인코드가 확인할 수 없습니다.
- 운송사가 관찰한 봉인번호는 비어 있어도 됩니다. 봉인이 없거나 읽을 수 없는 상황을 기록해야 하기 때문이며, 불일치로 처리됩니다.
- 알 수 없는 입력 필드는 오타를 놓치지 않도록 `400`으로 거부합니다. `sealMatched`만 명세대로 무시합니다.
- 확인을 다시 기록하면 운송사 증빙은 추가만 되고, 이미 있는 `evidenceId`는 거부합니다.
- 읽기 함수에는 역할 제한이 없습니다. 채널 구성원은 원장 전체를 이미 갖고 있으며, 화면에 보여줄 범위는 Stage 2 API가 정합니다([Stage 2](stage-2.md)).

## 결과 (2026-12-28, Linux 클라우드 컨테이너)
- 단위테스트 101건 통과(`shared` 23, `chaincode` 78). 핵심 규칙 15개를 일부러 망가뜨렸을 때 모두 테스트가 실패하는 것도 확인했습니다.
- Gate 1 통과([로그](evidence/gate-1.log)): 정상 인계, 동시 승인 1건만 커밋, 늦은 등록 거래 무효(MVCC 11), 이의 제기 → 합의 취소 → 재등록, 조회 6종 양측 일치.
- WSL2 + Docker Desktop에서 이 단계의 Gate를 따로 실행하지는 않았습니다. 같은 체인코드와 API를 쓰는 Gate 3·4는 통과했습니다([기록](stage-5.md#wsl2--docker-desktop-확인)).
