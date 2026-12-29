# PortTrust — 블록체인 기반 항만 화물 인수·인계 검증 시스템 (v2.4)

> **문서 용도:** 개발 포트폴리오 대표 프로젝트 기획서 및 AI 코딩 에이전트 구현 명세서 (v2.4 — v2.1→v2.2 교차 검토 24건 + v2.2 검수 피드백 `V1`~`V6`·`L1`~`L6` + v2.3 검수 보완 `W1`~`W4` + Stage 0 실측·합의 3건 반영)  
> **기준 버전:** v2.4 (2026-12-28)  
> **고정 기술 기준 (Stage 0 호환성 실측 대상):** Hyperledger Fabric **`2.5.17`** *(2026-12-17 릴리스, 보안 강화 포함)* · Fabric CA **`1.5.22`** *(DB 스키마 호환성 유지)* · CouchDB **`3.4.2`** · `@hyperledger/fabric-gateway` **`1.13.0`** · `fabric-contract-api` / `fabric-shim` / `fabric-nodeenv` **`2.5.8`** *(Peer `CORE_CHAINCODE_NODE_RUNTIME` 명시 고정)* · Node.js **`>=22.12.0`** · TypeScript  
> **데이터 고지:** 본 프로젝트의 모든 컨테이너 번호, 터미널·운송사 명칭, 봉인번호, 증빙 사진 및 담당자 계정은 **가상 시뮬레이션 데이터**이며 실제 선사·터미널·세관 시스템과 연동되지 않습니다.

---

## 1. 프로젝트 개요 및 포지셔닝

### 1.1 목적 및 배경
항만 게이트 및 야드에서의 컨테이너 인수·인계(Gate-Out / Handover)는 터미널 운영사(`TerminalOrg`)와 육상 운송사(`CarrierOrg`)라는 **서로 다른 이해관계자** 사이에서 책임 소재가 이전되는 핵심 접점입니다. 파손 여부, 봉인 훼손, 반출 시각, 중복 배차 등의 분쟁이 발생했을 때 어느 한 기관의 중앙 데이터베이스(DB)만 존재하면 DB 소유 기관의 수정·삭제 가능성을 완전히 배제하기 어렵습니다.

**PortTrust**는 터미널과 운송사가 **각자 독립된 노드·API 인스턴스·개인키 저장소·요청 추적 DB를 운영하며 동일한 원장을 검증·보관**하는 허가형 블록체인(Hyperledger Fabric) 기반 항만 화물 인수·인계 검증 시스템입니다. AI 챗봇이나 수요 예측 같은 부가 기능을 배제하고, **다기관 키 분리·보증과 업무 승인의 분리·승인 대상 데이터 동결·중복 배차 차단·커밋 미확인 상태 처리·장애 복구 및 위변조 탐지**라는 분산원장 본연의 엔지니어링 역량을 증명하는 데 100% 집중합니다.

### 1.2 문제 정의

| 구분 | 기존 중앙 DB 단일 기관 운영 | 다기관 분산원장(PortTrust) |
| :--- | :--- | :--- |
| **신뢰 모델** | DB 소유 기관(예: 터미널)을 전적으로 신뢰해야 함 | 터미널·운송사 양측 Peer가 모든 쓰기 결과를 보증(Endorse)해야 커밋 가능 |
| **키·권한 격리** | 단일 서버/관리자가 모든 상태와 계정을 통제 가능 | 조직별 API 인스턴스·개인키 볼륨 분리 + 조직별 로그인 인증·서버 고정 매핑 + X.509 `role`/`hf.EnrollmentID` 검증 |
| **중복 배차 차단** | 단일 기관 DB 상태 변경으로 이중 배차 은폐 가능 | 컨테이너별 활성 잠금 키(`activeHandover:{containerNo}`)로 동시·중복 진행 인계 MVCC 원자 차단 |
| **사후 수정 위험** | 관리자 권한으로 DB 레코드 UPDATE/DELETE 가능 | 원장은 Append-Only로 불변, 핵심 필드·승인 내역은 동결·보존하고 정정은 별도 제안·합의 기록으로만 추가 |
| **분쟁 시 증적** | 각사 내부 로그가 불일치할 경우 교차 검증 비용 발생 | 양측 Peer가 동일한 블록 높이·트랜잭션 ID·블록 헤더 해시 및 **블록 커밋 해시(`BlockMetadataIndex.COMMIT_HASH`)** 보유 |
| **증빙 파일 무결성** | 파일 서버 내 사진 교체 여부를 제3자가 판별하기 어려움 | 조직별 쓰기 격리 Content-Addressed 저장 + 온체인 SHA-256 해시 대조로 1바이트 변조 즉시 탐지 |

### 1.3 범위 및 비목표 (Out of Scope)
- **유지 범위 (Fixed Scope):** Hyperledger Fabric `2.5.17`, Fabric CA `1.5.22`, CouchDB `3.4.2`, TypeScript(공용 모듈·체인코드·API·프론트), 2개 조직(`TerminalOrg`, `CarrierOrg`), 3개 웹 화면(터미널 포털·운송사 포털·관제 대시보드).
- **제외 항목 (Strict Out of Scope):**
  - Kubernetes(K8s) 클러스터 오케스트레이션, 다중 Orderer HA 클러스터 구축 *(실운영 목표 차이로만 문서화)*
  - 증빙 고아 파일(orphan file) **자동 청소(GC) 데몬/배치** *(MVP 알려진 한계 및 수동 정리 대상으로 명시)*
  - OAuth2/OIDC 외부 IdP 연동, MFA, 브라우저 WebCrypto/HSM 기반 클라이언트 비수탁 직접 서명 *(MVP는 조직별 경량 로컬 로그인 + 기관 수준 부인방지로 한정)*
  - 커밋 이후 외부에서 CouchDB를 직접 수정한 행위의 실시간 자동 탐지 *(Fabric `COMMIT_HASH`는 커밋 시점 상태 변경 누적 해시이며 실시간 상태 머클 트리가 아님)*
  - AI 챗봇, LLM 기반 문서 요약, 물동량·도착시간 예측 모델
  - 암호화폐, 유틸리티 토큰, NFT 발행 및 지갑·결제 연동
  - 실제 선사·터미널·관세청 상용 API 연동, 모바일 네이티브 앱 빌드, GPS 실시간 관제
  - 퍼블릭 블록체인 배포 및 가스비 최적화

### 1.4 기존 중앙 DB 프로젝트와의 포지셔닝 비교
본 프로젝트는 기존 중앙 DB 기반 배차·물류 시스템(`waste-dispatch-demo`)과 **도메인은 연결되지만 기술 레이어와 해결하는 문제가 겹치지 않도록** 상호보완적으로 설계되었습니다.

| 비교 항목 | 중앙 DB 기반 물류 시스템 (`waste-dispatch-demo`) | 다기관 분산원장 검증 시스템 (`PortTrust`) |
| :--- | :--- | :--- |
| **핵심 문제** | 단일 운영 주체의 배차 효율·상태 관리 자동화 | 복수 독립 기관 간 책임 이전의 무결성·중복 배차 방지·기관 수준 부인방지 |
| **데이터 저장소** | 단일 관계형 DB (ACID 트랜잭션, CRUD) | Hyperledger Fabric 채널 원장 + CouchDB 3.4.2 월드스테이트 |
| **인증·키 구조** | 단일 서버 세션/JWT 기반 RBAC | **조직별 API·독립 개인키 볼륨 분리** + 조직별 로컬 로그인/고정 매핑 + Fabric CA X.509 `cid` 속성 검증 |
| **쓰기 검증** | API 서버 검증 후 즉시 DB 커밋 | `AND('TerminalOrgMSP.peer', 'CarrierOrgMSP.peer')` 양측 Peer 보증(기술 검증) + 양측 담당자 개별 업무 승인(비즈니스 합의) |
| **동시성 제어** | DB 행 잠금 / 유니크 제약조건 | Read/Write Set 버전 검증(`MVCC_READ_WRITE_CONFLICT`) + `activeHandover:{containerNo}` + `(ownerEnrollmentId, requestId)` 멱등·미확인 상태 추적 |
| **이력·정정** | 감사 로그 테이블 또는 컬럼 덮어쓰기 | 핵심 필드·승인 내역 불변 + `getHistoryForKey('handover:{id}')` + 별도 분쟁(`dispute:*`)·정정(`correction:*`) 키 |
| **증빙 검증** | 파일 업로드 경로 DB 저장 | 조직별 쓰기 격리 Content-Addressed 저장 + 온체인 SHA-256 해시 일치 검증 |

---

## 2. 실제 항만 업무 시나리오 및 상태 머신 설계

### 2.1 정상 업무 흐름 (6단계) — **Peer 보증과 업무 승인의 명확한 분리**

> **핵심 개념 분리 (반드시 구분):**  
> - **Fabric 보증(Endorsement):** `AND('TerminalOrgMSP.peer', 'CarrierOrgMSP.peer')` 정책에 따라 **양측 조직의 Peer가 체인코드 실행 결과(Read/Write Set)가 결정론적이고 유효함을 암호학적으로 검증·서명**하는 기술 계층입니다.  
> - **업무 승인(Business Approval):** 터미널 운영자(`terminal_operator`)와 배정된 운송사 기사(`carrier_driver`)가 **화물·봉인·외관 상태 스냅샷(`payloadHash`)을 확인하고 책임 이전에 동의**하는 비즈니스 계층입니다.  
> - 따라서 체인코드 기본 보증 정책이 `AND`이면 **최초 반출 등록(`RegisterHandover`)을 포함한 모든 쓰기 트랜잭션에 양측 Peer 보증이 필요**합니다.

1. **터미널 반출 등록 (`TerminalOrg` API → 양측 Peer 보증):** 터미널 운영자가 ISO 6346 규칙을 통과한 컨테이너 번호, 배정 운송사(`assignedCarrierMsp`) 및 기사 식별자(`assignedDriverId`), 봉인번호, 파손 체크리스트(`terminalCheck`), 현장 증빙(오프체인 SHA-256 Content-Addressed 저장 후 해시 산출, `stage: "TERMINAL"`)을 등록합니다.
   - **중복 배차 차단(`activeHandover:{containerNo}`):** 등록 거래에서 `activeHandover:{containerNo}` 키를 읽고, 키가 없거나 값이 `{ handoverId: null }`(해제됨)이면 `{ handoverId }`를 기록합니다. 이미 진행 중인 인계가 있으면 `409 CONTAINER_ALREADY_ACTIVE`로 거부하며, 동시 등록 및 `UNKNOWN_EXPIRED` 이후 늦은 커밋 중복도 MVCC로 원자 차단합니다. 해제할 때 키를 삭제하지 않으므로, 그사이 다른 인계가 등록·종료까지 끝났더라도 키 버전이 달라져 늦은 등록 거래가 무효화됩니다.
   - **합의 취소 건 재등록(`supersedesHandoverId`):** 지정 시 원본 `handover:{supersedesHandoverId}`가 `CANCELLED` 상태이고, **동일 `containerNo`**이며, 아직 다른 건으로 대체되지 않았음(`supersededByHandoverId === null`)을 검증한 뒤 동일 거래에서 원본의 `supersededByHandoverId = handoverId`를 기록합니다.
   - 양측 Peer 보증 및 커밋 완료 시 `REGISTERED`가 됩니다.
2. **운송사 현장 확인 기록 (`CarrierOrg` API → 양측 Peer 보증):** 배정된 운송사 기사(`assignedCarrierMsp` 및 `assignedDriverId` 일치 필수)가 현장에서 실제 확인한 봉인번호(`observedSealNo`)·봉인 상태(`sealIntact`)·외관/도어 상태(`carrierCheck`)와 필요 시 인수 증빙(`stage: "CARRIER"`)을 기록합니다.
   - **봉인 일치 체인코드 직접 계산 및 파손 입력 정합성 검증:** 클라이언트의 `sealMatched` 입력은 받지 않으며(또는 무시), 체인코드가 `normalize(observedSealNo) === normalize(sealNo)`로 직접 계산합니다. 또한 모순된 파손 입력(`additionalDamage === true && exteriorDamage === false`, 또는 `terminalCheck.exteriorDamage === false && carrierCheck.exteriorDamage === true && additionalDamage === false`)은 **`400 INVALID_CHECK_INPUT`**으로 즉시 거부합니다.
   - **정상 경로 (`REGISTERED` → `CARRIER_CHECKED`):** 입력 정합성 통과 후, 체인코드 계산 `sealMatched === true`이고, **봉인이 훼손되지 않았으며(`!terminalCheck.sealIntact || carrierCheck.sealIntact === true`)**, **터미널 신고 외 신규·추가 파손이 없고(`additionalDamage === false`)**, 터미널이 정상 신고한 도어 잠금에 이상이 없을 때(`!terminalCheck.doorLockOk || carrierCheck.doorLockOk === true`) 전이합니다. **터미널이 이미 기존 파손(`terminalCheck.exteriorDamage === true`)을 신고했고 운송사도 이를 확인하며 추가 파손이 없는 경우(`additionalDamage === false`)에는 정상 인계가 가능합니다.** 이상 항목이 하나라도 있으면 `409 CHECK_ABNORMAL_USE_DISPUTE`로 거부해 `RaiseDispute`로 유도합니다. 승인 전(`CARRIER_CHECKED`)에는 확인 내용 보완·재기록이 가능하며, 이 단계를 거치기 전에는 터미널도 첫 승인을 할 수 없어 동결 교착을 원천 차단합니다.
   - **이상 발견 직행 분기 (`REGISTERED` → `DISPUTED`):** 현장 확인 시 봉인 불일치·봉인 훼손·추가 파손·도어 이상 중 하나 이상을 발견하면 `CARRIER_CHECKED`를 거치지 않고 **`RaiseDispute`로 곧바로 `DISPUTED` 전이**합니다. 직행 시 `observedCheck`(봉인번호·체인코드 계산 `sealMatched`·`sealIntact`·`exteriorDamage`·`additionalDamage`·`doorLockOk`)와 사유·분쟁 증빙 해시가 필수이며, 체인코드가 입력 정합성 및 최소 1개 이상 조건 충족 여부를 검증한 뒤 별도 키 `dispute:{handoverId}:{seq}`에 저장합니다.
3. **승인 대상 스냅샷 고정 및 양측 개별 승인:**
   - **첫 승인부터** 양측 모두 화면에서 검토한 `expectedPayloadHash`를 인자로 제출하며, 체인코드가 현재 월드스테이트의 `ApprovalSnapshot`(`schemaVersion: 1`, `handoverId` 포함) 정규화 JSON SHA-256(`currentPayloadHash`)과 일치하는지 검증합니다(불일치 시 `409 PAYLOAD_HASH_MISMATCH`).
   - **첫 번째 업무 승인**이 `CARRIER_CHECKED` 상태에서 커밋되는 순간 **승인 대상 핵심 데이터(`containerNo`, `sealNo`, `assignedCarrierMsp`, `assignedDriverId`, `terminalCheck`, `carrierCheck`, `evidences`)는 `frozenPayloadHash`로 동결(freeze)**됩니다.
   - 한쪽만 승인한 상태는 `PARTIALLY_APPROVED`이며 완료가 아닙니다. 이미 승인한 기관의 중복 승인은 `409 ALREADY_APPROVED_BY_ORG`로 차단합니다.
   - **단순화된 취소·수정 정책:** 터미널의 단독 취소(`CANCELLED`)는 **`REGISTERED` 상태(운송사 확인 전)에서만 허용**되며, 동일 거래에서 `activeHandover:{containerNo}`의 값이 현재 `handoverId`일 때 `{ handoverId: null }`로 기록해 컨테이너 잠금을 해제합니다. `CARRIER_CHECKED` 및 첫 승인(`PARTIALLY_APPROVED`) 이후에는 일방 취소를 차단(`409 CANCEL_NOT_ALLOWED_AFTER_CHECK`)하며, 수정·해제가 필요하면 이의 제기(`DISPUTED`) → 양측 합의 정정(`CORRECTION_PROPOSED` → `CORRECTION_ACCEPTED`/`CORRECTION_REJECTED`/`CORRECTION_WITHDRAWN`) 절차로만 처리합니다.
4. **양측 업무 승인 충족 및 원장 커밋:** 두 번째 담당자가 동일한 `expectedPayloadHash === stored.frozenPayloadHash`에 대해 업무 승인을 제출하고 양측 Peer 보증 + Orderer 커밋이 성공하면 `HANDED_OVER`로 전이되며, 동일 거래에서 `activeHandover:{containerNo}`(값이 현재 `handoverId`일 때) 잠금을 해제합니다.
5. **양측 동일 원장 조회 (`api-monitor` 읽기 전용):** 관제 대시보드에서 양측 Peer 각각에 고정된 독립 Gateway 연결로 `qscc`를 직접 호출해 **Peer 헬스(`UP`/`DOWN`)**와 **원장 정합성(`MATCHED`/`SYNCING`/`SYNC_STALLED`/`DIVERGED`/`UNAVAILABLE`)**, `txId`, `Endorsing MSPs`, `COMMIT_HASH`, 업무 승인 스냅샷 해시, 증빙 파일 SHA-256 검증 결과를 교차 확인합니다.
6. **이의 제기 및 2갈래 합의 기반 정정·해소(제안자 철회 포함):**
   - 사후 파손·봉인 이상·오입력 발견 시 `RaiseDispute`로 **별도 분쟁 키(`dispute:{handoverId}:{seq}`)**에 사유·분쟁 증빙(`stage: "DISPUTE"`)·`observedCheck`·제기자 정보를 기록하고, `handover:{handoverId}`는 직전 상태(`disputedFromStatus`)를 남기며 `DISPUTED`로 전이합니다. **원본 `handover:{handoverId}`의 핵심 업무 필드와 승인 내역(`approvals`, `frozenPayloadHash`)은 절대 수정·삭제하지 않습니다.** *(완료 전 `REGISTERED`/`CARRIER_CHECKED`/`PARTIALLY_APPROVED`에서의 분쟁은 `activeHandover:{containerNo}`를 유지하며, 이미 `HANDED_OVER` 완료 후 제기된 사후 분쟁은 잠금을 재획득하지 않습니다.)*
   - 정정 제안(`ProposeCorrection`)은 별도 키(`correction:{handoverId}:{seq}`)로 생성하며, 중복 재시도 충돌을 막기 위해 **진행 중(`CORRECTION_PROPOSED`) 정정은 인계당 1건(`handover.activeCorrectionId`)으로 제한**합니다.
   - 제안 기관이 잘못된 제안을 수정하거나 상대 무응답 시 교착을 풀 수 있도록 제안 기관 전용 **`WithdrawCorrection` (`CORRECTION_WITHDRAWN`)**을 제공합니다(철회 사유·서명 보존, `activeCorrectionId = null` 해제, `handover.status`는 `DISPUTED` 유지).
   - 상대 기관이 `ApproveCorrection`을 호출하면 **단일 트랜잭션 내에서** `correction`을 `CORRECTION_ACCEPTED`로 확정하고 `handover.status`를 아래 **2갈래 해소 규칙**에 따라 원자적으로 전이합니다(`activeCorrectionId = null`, `resolvedCorrectionId` 기록):
     1. **`CONFIRM_HANDOVER` (완료 유지·복귀):** `disputedFromStatus === "HANDED_OVER"`인 경우에만 허용. `handover.status`를 `HANDED_OVER`로 복귀하고 **`disputedFromStatus = null`로 초기화**(이력은 `DisputeRecord.raisedFromStatus` 및 `getHistoryForKey`에 보존). 조회 API·UI는 원본 핵심 필드와 `CORRECTION_ACCEPTED.proposedChanges.adjustedFields`를 나란히 오버레이 표기합니다.
     2. **`CANCEL_BY_AGREEMENT` (합의 취소 종결):** 완료 전 분쟁(`REGISTERED`, `CARRIER_CHECKED`, `PARTIALLY_APPROVED`) 및 무효화에 합의한 `HANDED_OVER` 건에 허용. `handover.status`를 `CANCELLED`로 종결하고 `cancelReason = "CANCEL_BY_AGREEMENT: " + correction.reason`을 기록하며, **`activeHandover:{containerNo}`의 현재 저장 값이 `=== handoverId`일 때만 `{ handoverId: null }`로 해제**합니다(사후 분쟁 취소 시 신규 인계의 잠금 오해제 방지). 재인계가 필요하면 새 `handoverId`로 `RegisterHandover(..., supersedesHandoverId)` 재등록합니다.

### 2.2 상태 머신 (State Transition Table)

> **원본 불변 범위 명확화:**  
> `handover:{handoverId}`의 **핵심 업무 필드(`containerNo`, `sealNo`, `assignedCarrierMsp`, `assignedDriverId`, `terminalCheck`, `carrierCheck`, `evidences`)와 `approvals`, `frozenPayloadHash`**는 첫 승인 동결 및 분쟁·정정 이후에도 절대 수정·삭제하지 않습니다. 단, 상태·연결 메타 필드(`status`, `disputedFromStatus`, `activeCorrectionId`, `resolvedCorrectionId`, `supersededByHandoverId`, `cancelReason`, `disputeSeq`, `correctionSeq`, `updatedTxProposalTime`)만 분쟁·정정·대체 트랜잭션에서 원자적으로 갱신됩니다.

#### A. 인계 원장 상태 (`handover:{handoverId}`)
| 현재 상태 | 허용 이벤트 (체인코드 함수) | 호출 가능 주체 (MSP + `role` + 배정 검증) | 다음 상태 | 핵심 검증 및 동결·잠금 규칙 |
| :--- | :--- | :--- | :--- | :--- |
| *(없음)* | `RegisterHandover` | `TerminalOrgMSP` + `terminal_operator` | `REGISTERED` | ISO 6346 체크디지트 검증, `handoverId` 중복 거부, **`activeHandover:{containerNo}` 부재 또는 해제(`null`) 상태 검증 및 기록(`409 CONTAINER_ALREADY_ACTIVE`)**. `supersedesHandoverId` 지정 시 원본 `CANCELLED`·동일 `containerNo`·`supersededByHandoverId === null` 검증 후 원본에 기록 |
| `REGISTERED` / `CARRIER_CHECKED` | `RecordCarrierCheck` | `CarrierOrgMSP` + `carrier_driver` (**배정 기사 일치**) | `CARRIER_CHECKED` | **파손 정합성 검증(`400 INVALID_CHECK_INPUT`) + 체인코드 `sealMatched` 계산.** `sealMatched === true`, `(!terminal.sealIntact \|\| carrier.sealIntact)`, `additionalDamage === false`, `(!terminal.doorLockOk \|\| carrier.doorLockOk)` 모두 충족 시 전이(기존 터미널 신고 파손 허용). 이상 시 `409 CHECK_ABNORMAL_USE_DISPUTE` 거부 |
| `REGISTERED` | `RaiseDispute` *(현장 이상 직행)* | `CarrierOrgMSP` + `carrier_driver` (**배정 기사 일치**) | `DISPUTED` | **`observedCheck` 필수**(정합성 `400 INVALID_CHECK_INPUT` + 최소 1개 이상 조건 충족 필수, 미충족 시 `400 NO_ABNORMALITY_FOR_DIRECT_DISPUTE`), 사유·분쟁 증빙 해시 필수. **`dispute:{handoverId}:{seq}`에 저장**, `disputedFromStatus = "REGISTERED"`, `activeHandover:{containerNo}` 유지 |
| `REGISTERED` | `ApproveByTerminal` / `ApproveByCarrier` | 모든 주체 | *(거부)* | **교착 방지 (`409 CARRIER_CHECK_REQUIRED`)**. 운송사 확인 완료 전 첫 승인 전면 차단 |
| `REGISTERED` | `CancelHandover` | `TerminalOrgMSP` + `terminal_operator` | `CANCELLED` | 취소 사유 필수. **운송사 현장 확인 전(`REGISTERED`)에만 단독 취소 허용.** `activeHandover:{containerNo}`의 값이 현재 `handoverId`이면 `null` 기록으로 해제 |
| `CARRIER_CHECKED` / `PARTIALLY_APPROVED` | `CancelHandover` | 모든 주체 | *(거부)* | **일방 취소 차단 (`409 CANCEL_NOT_ALLOWED_AFTER_CHECK`)**. `DISPUTED` → `CANCEL_BY_AGREEMENT` 합의로만 처리 |
| `CARRIER_CHECKED` | `ApproveByTerminal` | `TerminalOrgMSP` + `terminal_operator` | `PARTIALLY_APPROVED` | **`expectedPayloadHash === currentPayloadHash` 검증 필수** → `frozenPayloadHash` **동결(`payloadFrozen=true`)** 및 터미널 승인 기록 |
| `CARRIER_CHECKED` | `ApproveByCarrier` | `CarrierOrgMSP` + `carrier_driver` (**배정 기사 일치**) | `PARTIALLY_APPROVED` | **`expectedPayloadHash === currentPayloadHash` 검증 필수** → `frozenPayloadHash` **동결(`payloadFrozen=true`)** 및 운송사 승인 기록 |
| `PARTIALLY_APPROVED` | `RecordCarrierCheck` / 핵심 데이터 변경 | 모든 주체 | *(거부)* | **동결 위반 (`409 PAYLOAD_FROZEN`)**. 승인 대상 데이터 직접 수정 전면 차단 |
| `PARTIALLY_APPROVED` | 기승인 기관의 `ApproveBy*` 재호출 | 이미 승인한 조직 | *(거부)* | **중복 승인 차단 (`409 ALREADY_APPROVED_BY_ORG`)** |
| `PARTIALLY_APPROVED` | `ApproveByCarrier` *(터미널 기승인 시)* | `CarrierOrgMSP` + `carrier_driver` (**배정 기사 일치**) | `HANDED_OVER` | `expectedPayloadHash === stored.frozenPayloadHash` 완전 일치 필수. 동일 거래에서 `activeHandover:{containerNo}`(값이 현재 `handoverId`일 때) `null` 기록으로 해제 |
| `PARTIALLY_APPROVED` | `ApproveByTerminal` *(운송사 기승인 시)* | `TerminalOrgMSP` + `terminal_operator` | `HANDED_OVER` | `expectedPayloadHash === stored.frozenPayloadHash` 완전 일치 필수. 동일 거래에서 `activeHandover:{containerNo}`(값이 현재 `handoverId`일 때) `null` 기록으로 해제 |
| `CARRIER_CHECKED` / `PARTIALLY_APPROVED` / `HANDED_OVER` | `RaiseDispute` | `TerminalOrgMSP`(`terminal_operator`) 또는 `CarrierOrgMSP`(`carrier_driver` **배정 기사 일치**) | `DISPUTED` | 사유·증빙 해시 필수(`observedCheck` 선택). **`dispute:{handoverId}:{seq}`에 저장**, `disputedFromStatus` 기록. **핵심 필드·승인 기록·`frozenPayloadHash` 불변 유지** |
| `DISPUTED` | `RaiseDispute` | 모든 주체 | *(거부)* | **중복 분쟁 차단 (`409 ALREADY_DISPUTED`)** |
| `DISPUTED` | `ApproveCorrection` (`CONFIRM_HANDOVER`) | 제안 기관의 반대 MSP (`CarrierOrgMSP`는 **배정 기사 일치**) | `HANDED_OVER` | **`disputedFromStatus === "HANDED_OVER"`일 때만 허용.** 단일 거래에서 `correction` 확정 + `handover.status = HANDED_OVER` + `disputedFromStatus = null` + `activeCorrectionId = null` + `resolvedCorrectionId` 기록 |
| `DISPUTED` | `ApproveCorrection` (`CANCEL_BY_AGREEMENT`) | 제안 기관의 반대 MSP (`CarrierOrgMSP`는 **배정 기사 일치**) | `CANCELLED` | 모든 `disputedFromStatus`에서 허용. 단일 거래에서 `correction` 확정 + `handover.status = CANCELLED` + `cancelReason = "CANCEL_BY_AGREEMENT: " + correction.reason` + `activeCorrectionId = null` + `resolvedCorrectionId` 기록 + **`activeHandover:{containerNo}`의 값이 `handoverId`일 때만 `null` 기록으로 해제** |
| `CANCELLED` | *(모든 쓰기 호출)* | 모든 주체 | *(거부)* | 종결 상태. 신규 `handoverId`(`supersedesHandoverId` 참조)로 재등록만 가능 *(단, `RegisterHandover`가 원본의 `supersededByHandoverId`를 1회 설정하는 내부 갱신만 예외)* |
| *(모든 상태)* | `auditor`의 쓰기 호출 | `role=auditor` | *(거부)* | 읽기 전용 계정. `403 UNAUTHORIZED_ROLE` 반환 |
| *(인계 없음)* | `RegisterHandover` 외 모든 쓰기 호출 | 모든 주체 | *(거부)* | **존재하지 않는 `handoverId`/`correctionId`는 `404 NOT_FOUND`**. `RegisterHandover`의 `supersedesHandoverId`가 존재하지 않는 경우도 동일 |
| *(표에 미명시된 모든 조합)* | *(허용 외 이벤트 호출)* | 모든 주체 | *(거부)* | **기본 거부 규칙: `409 INVALID_STATE_TRANSITION`** (예: `DISPUTED`/`HANDED_OVER`에서의 `RecordCarrierCheck`·`ApproveBy*`·`CancelHandover` 등) |

#### B. 불변 정정 제안·합의·철회 상태 (별도 키 `correction:{handoverId}:{seq}`)
| 현재 상태 | 허용 이벤트 (체인코드 함수) | 호출 가능 주체 | 다음 상태 | 효력 및 원본 관계 |
| :--- | :--- | :--- | :--- | :--- |
| *(없음)* | `ProposeCorrection` | `TerminalOrgMSP`(`terminal_operator`) 또는 `CarrierOrgMSP`(`carrier_driver` **배정 기사 일치**) *(대상 상태: `DISPUTED`, `activeCorrectionId === null`)* | `CORRECTION_PROPOSED` | 단독 제안만으로는 정정 효력 없음. `resolutionType` 필수(`CONFIRM_HANDOVER`는 `disputedFromStatus === "HANDED_OVER"`일 때만 허용), `proposedChanges` 구조 필수. 단일 거래에서 `handover.correctionSeq += 1` 및 `handover.activeCorrectionId` 설정(진행 중 정정 1건 제한; 이미 존재 시 `409 ACTIVE_CORRECTION_EXISTS`) |
| `CORRECTION_PROPOSED` | `ApproveCorrection` | 제안 기관의 **반대 MSP** 담당자 (`CarrierOrgMSP`는 **배정 기사 일치**) | `CORRECTION_ACCEPTED` | 제안 기관 자기 수락은 **`403 SELF_APPROVAL_FORBIDDEN`** 차단. 양측 승인 완료 시 **단일 거래에서** 정정 확정 + `handover.status` 전이(`HANDED_OVER` 또는 `CANCELLED`) + `resolvedCorrectionId` 기록 + `activeCorrectionId = null`. 핵심 필드·승인 내역 불변 유지 |
| `CORRECTION_PROPOSED` | `RejectCorrection` | 제안 기관의 **반대 MSP** 담당자 (`CarrierOrgMSP`는 **배정 기사 일치**) | `CORRECTION_REJECTED` | 반려 사유·서명 보존, 단일 거래에서 `handover.activeCorrectionId = null` 해제(`handover.status`는 `DISPUTED` 유지, 이후 새 `seq`로 재제안 가능) |
| `CORRECTION_PROPOSED` | `WithdrawCorrection` | 제안 기관의 **동일 MSP** 담당자 (`CarrierOrgMSP`는 **배정 기사 일치**) | `CORRECTION_WITHDRAWN` | 반대 MSP 호출은 **`403`** 차단. 철회 사유·서명 보존(기록 삭제 금지), 단일 거래에서 `handover.activeCorrectionId = null` 해제(`handover.status`는 `DISPUTED` 유지, 이후 새 `seq`로 재제안 가능) |

### 2.3 핵심 데이터 필드 명세

#### A. 인계 자산 (`HandoverAsset`, key: `handover:{handoverId}`) 및 컨테이너 잠금 키 (`activeHandover:{containerNo}`)
- **컨테이너 활성 잠금 키 (`activeHandover:{containerNo}`):** 값은 JSON `{ handoverId: string | null }`이며, `null`은 해제된 상태입니다. `RegisterHandover` 시 `handoverId`가 `null`이 아니면 `409 CONTAINER_ALREADY_ACTIVE`로 거부하고, `HANDED_OVER` 또는 `CANCELLED` 전이 시 **현재 값이 자기 `handoverId`와 일치할 때만** `putState`로 `{ handoverId: null }`을 기록해 해제합니다.
  - **`deleteState` 사용 금지:** 키를 삭제하면 버전이 "없음"으로 돌아가, 키가 없던 시점에 보증받은 늦은 등록 거래가 MVCC 검증을 통과할 수 있습니다. `null`을 기록하면 버전이 계속 바뀌어 차단됩니다.

| 필드명 | 타입 | 구분 | 필수 | 검증 규칙 및 설명 |
| :--- | :--- | :---: | :---: | :--- |
| `docType` | string | 메타 | O | `"handover"` 고정 (CouchDB 리치 쿼리용) |
| `handoverId` | string | 핵심 | O | 예: `HDV-20261228-0001` |
| `supersedesHandoverId` | string \| null | 메타 | O | 합의 취소된 이전 분쟁 건 재등록 시 원본 ID 참조 (신규 건은 `null`) |
| `supersededByHandoverId` | string \| null | 상태메타 | O | 이 `CANCELLED` 건을 대체해 재등록된 신규 `handoverId` (1회 대체 잠금용, 미대체 시 `null`) |
| `containerNo` | string | **핵심(동결)** | O | **ISO 6346** 정규식(`^[A-Z]{3}[UJZ]\d{7}$`) 및 체크디지트 계산 통과 필수 |
| `sealNo` | string | **핵심(동결)** | O | 터미널 반출 봉인번호 (정규화 `trim().toUpperCase()`, 영숫자 6–20자, 예: `SL2026BUS001`) |
| `assignedCarrierMsp` | string | **핵심(동결)** | O | 인수 권한 운송사 MSP (예: `"CarrierOrgMSP"`) |
| `assignedDriverId` | string | **핵심(동결)** | O | 인수 권한 CA `hf.EnrollmentID` (예: `"carrier_drv_01"`, 타 기사 접근 차단) |
| `status` | enum | 상태메타 | O | `REGISTERED` \| `CARRIER_CHECKED` \| `PARTIALLY_APPROVED` \| `HANDED_OVER` \| `DISPUTED` \| `CANCELLED` |
| `disputedFromStatus` | enum \| null | 상태메타 | O | `RaiseDispute` 직전의 `status` 기록 (`CONFIRM_HANDOVER`로 `HANDED_OVER` 복귀 시 `null` 초기화, 미분쟁 시 `null`) |
| `activeCorrectionId` | string \| null | 상태메타 | O | 진행 중(`CORRECTION_PROPOSED`) 정정 ID (인계당 1건 MVCC 원자 제한용, 없으면 `null`) |
| `resolvedCorrectionId` | string \| null | 상태메타 | O | 최종 수락(`CORRECTION_ACCEPTED`)된 정정 ID (없으면 `null`) |
| `disputeSeq` | number | 상태메타 | O | 분쟁 순번 카운터 (초기값 `0`, `RaiseDispute` 시 동일 거래에서 +1 증가) |
| `correctionSeq` | number | 상태메타 | O | 정정 순번 카운터 (초기값 `0`, `ProposeCorrection` 시 동일 거래에서 +1 증가) |
| `payloadFrozen` | boolean | **동결메타** | O | 첫 업무 승인 시 `true` 전환 (이후 핵심 필드 수정 전면 차단) |
| `frozenPayloadHash` | string \| null | **동결메타** | O | 동결 시점 `ApprovalSnapshot` 정규화 JSON의 SHA-256 해시 (소문자 64-hex) |
| `cancelReason` | string \| null | 상태메타 | O | `CANCELLED` 전이 시 필수 기록 (`CancelHandover` 사유 또는 `"CANCEL_BY_AGREEMENT: " + correction.reason`, 미취소 시 `null`) |
| `terminalCheck` | object | **핵심(동결)** | O | `{ exteriorDamage: boolean, doorLockOk: boolean, sealIntact: boolean, floorClean: boolean, notes: string, reportedAt: string \| null }` |
| `carrierCheck` | object \| null | **핵심(동결)** | O | `{ observedSealNo: string, sealMatched: boolean (체인코드 계산), sealIntact: boolean, exteriorDamage: boolean, additionalDamage: boolean, doorLockOk: boolean, notes: string, checkedByDriverId: string, reportedAt: string \| null }` |
| `evidences` | array | **핵심(동결)** | O | 인계 증빙 메타 목록 (`stage: "TERMINAL" \| "CARRIER"`만 허용, 기존 항목 덮어쓰기 금지) |
| `approvals` | object | **불변승인** | O | `{ terminal: ApprovalRecord \| null, carrier: ApprovalRecord \| null }` |
| `txProposalTime` | string | 메타 | O | **`ctx.stub.getTxTimestamp()` 기반 거래 제안 시각** *(ISO-8601 UTC)* |
| `updatedTxProposalTime` | string | 상태메타 | O | 마지막 상태 변경의 거래 제안 시각 *(ISO-8601 UTC)* |

> **`getTxTimestamp()` 의미 명확화:**  
> `ctx.stub.getTxTimestamp()`는 양측 Peer가 동일한 결과를 산출(결정론적 실행)하도록 쓰이는 **거래 제안(Proposal) 시각**이지, 항만 게이트 현장의 물리적 인계 시각을 독립적으로 보증하는 신뢰 시계가 아닙니다. 실제 현장 시각은 별도의 **현장 신고 시각(`reportedAt`, 클라이언트 입력·참고용, 미입력 시 `null`)**과 구분해 저장하고 UI에도 나란히 표기합니다.

#### B. 승인 기록(`ApprovalRecord`), 증빙 메타(`EvidenceMeta`), 분쟁 기록(`DisputeRecord`), 정정 기록(`CorrectionRecord`)
- **`ApprovalRecord`:** `{ orgMsp, enrollmentId, certSubject, role, approvedPayloadHash, txId, txProposalTime }`
- **`EvidenceMeta`:** `{ evidenceId, stage: "TERMINAL" | "CARRIER" | "DISPUTE", fileName, mimeType, sizeBytes, sha256Hash (소문자 64-hex), contentAddressedKey ("{orgSlug}/{sha256[0:2]}/{sha256}"), uploadedByMsp, txProposalTime }`
  - `HandoverAsset.evidences`에는 `TERMINAL | CARRIER`만, `DisputeRecord.evidences`에는 `DISPUTE`만 저장합니다.
- **`ObservedCheck`:** `{ observedSealNo: string, sealMatched: boolean (체인코드 계산), sealIntact: boolean, exteriorDamage: boolean, additionalDamage: boolean, doorLockOk: boolean, reportedAt: string | null }`
- **`DisputeRecord` (key: `dispute:{handoverId}:{seq}`):** `{ docType: "dispute", disputeId, refHandoverId, seq, raisedFromStatus, reason, observedCheck: ObservedCheck | null (REGISTERED 직행 시 필수), evidences: EvidenceMeta[], raisedBy: { orgMsp, enrollmentId, certSubject, role, txId, txProposalTime } }`
- **`CorrectionRecord` (key: `correction:{handoverId}:{seq}`):** `{ docType: "correction", correctionId, refHandoverId, seq, resolutionType: "CONFIRM_HANDOVER" | "CANCEL_BY_AGREEMENT", status: "CORRECTION_PROPOSED" | "CORRECTION_ACCEPTED" | "CORRECTION_REJECTED" | "CORRECTION_WITHDRAWN", reason, proposedChanges: { summary: string, adjustedFields: Record<string, unknown> }, evidenceHash: string | null, proposedBy: { orgMsp, enrollmentId, certSubject, txId, txProposalTime }, counterPartyDecision: { orgMsp, enrollmentId, certSubject, decision, reason, txId, txProposalTime } | null, withdrawnBy: { orgMsp, enrollmentId, certSubject, reason, txId, txProposalTime } | null }`
  - **정정 반영값 표시 규칙:** 원본 `HandoverAsset` 핵심 필드는 불변으로 유지하고, `resolvedCorrectionId !== null`인 인계 건 조회 시 API·UI는 **원본 값(Original)과 최종 합의 정정(`CORRECTION_ACCEPTED.proposedChanges.adjustedFields`)을 나란히 오버레이(Original + Agreed Correction Overlay)**해 표시합니다.

#### C. `payloadHash` 정규화(Canonicalization) 규약
승인 시 제출하는 `expectedPayloadHash`가 체인코드·API·프론트·테스트 전 계층에서 100% 일치하도록 아래 규칙을 고정하고 `shared/src/payloadHash.ts` 공용 모듈과 골든 테스트 벡터를 공유합니다.
1. **해시 대상 스냅샷(`ApprovalSnapshot`):**
   - 포함 필드: **`schemaVersion: 1`**, **`handoverId`**, `containerNo`, `sealNo`, `assignedCarrierMsp`, `assignedDriverId`, `terminalCheck`, `carrierCheck`(`sealIntact` 포함), `evidences`.
   - `handoverId`와 `schemaVersion`을 포함해 동일 내용 재등록 인계 간의 교차 해시 충돌 및 향후 규약 버전 혼동을 원천 차단합니다.
   - `evidences` 각 항목은 `txProposalTime`을 제외한 순수 무결성·식별 필드(`evidenceId`, `stage`, `fileName`, `mimeType`, `sizeBytes`, `sha256Hash`, `contentAddressedKey`, `uploadedByMsp`)만 포함하고, **`evidenceId` 오름차순(UTF-16 코드 유닛 기준)**으로 정렬합니다.
2. **키 정렬 및 `null` 정규화:**
   - 모든 중첩 객체의 키를 UTF-16 코드 유닛 사전순(`Array.prototype.sort()`)으로 재귀 정렬합니다(RFC 8785 JCS 호환).
   - 옵셔널 필드(`reportedAt` 등)는 `undefined` 생략을 금지하고 미입력 시 항상 명시적 `null`로 직렬화합니다.
3. **직렬화 및 해시:** 공백 없는 `JSON.stringify` UTF-8 바이트열에 `SHA-256`을 적용해 **소문자 64-hex 문자열**을 산출합니다. 조회 응답(`GetHandover`)에도 체인코드가 산출한 `currentPayloadHash`를 함께 반환하되, 클라이언트는 화면 표시 스냅샷을 공용 함수로 독립 재계산해 대조합니다.

---

## 3. Hyperledger Fabric 네트워크 및 기술 아키텍처

### 3.1 다기관 개인키·DB·증빙 격리 및 관제 연결 아키텍처
**단일 백엔드가 두 조직의 개인키를 모두 보유하는 구조는 폐기합니다.** 동일한 백엔드 코드베이스를 Docker Compose에서 조직별 2개 인스턴스(`api-terminal`, `api-carrier`)와 읽기 전용 관제 인스턴스(`api-monitor`) 3기로 분리 실행합니다.

```text
[터미널 포털 (React/TS)]    [운송사 포털 (React/TS)]    [관제 대시보드 (React/TS)]
     (로컬 로그인 세션)            (로컬 로그인 세션)            (로컬 로그인 세션)
            |                           |                           |
            v                           v                           v
+-----------------------+   +-----------------------+   +-----------------------------+
|  api-terminal         |   |  api-carrier          |   |  api-monitor (Read-Only)    |
|  ORG=TerminalOrgMSP   |   |  ORG=CarrierOrgMSP    |   |  auditor 인증서 + 양측 TLS CA|
|  vol: /keys/term:ro   |   |  vol: /keys/carr:ro   |   |  (쓰기 라우트 비활성)        |
|  db: terminal-tx.db   |   |  db: carrier-tx.db    |   |  독립 Gateway 클라이언트 2기 |
|  ev: term:rw, carr:ro |   |  ev: carr:rw, term:ro |   |  ev: term:ro, carr:ro       |
|  GET /internal/req <==|===|===(내부 읽기 전용)====|===|=> 요청 상태 집계 (비공유 DB) |
+-----------+-----------+   +-----------+-----------+   +------+---------------+------+
            | gRPC + TLS                | gRPC + TLS           | GW-Terminal   | GW-Carrier
            +-------------+-------------+                      | (endorsingOrg | (endorsingOrg
                          v                                    v  고정)        v  고정)
            +--------------------------------------------------------------------+
            |                   Channel: porttrust-channel                       |
            |                                                                    |
            |     [TerminalOrgMSP]                    [CarrierOrgMSP]            |
            |     - peer0.terminal                    - peer0.carrier            |
            |     - couchdb0.terminal (3.4.2)         - couchdb0.carrier (3.4.2) |
            |     - ca.terminal (1.5.22)              - ca.carrier (1.5.22)      |
            |                          \          /                              |
            |                     [OrdererOrg (Raft)]                            |
            |                     - orderer.porttrust                            |
            +--------------------------------------------------------------------+
```

- **키·DB 격리 효과:** `api-terminal`이 침해되더라도 `CarrierOrgMSP` 개인키가 컨테이너 파일시스템에 물리적으로 존재하지 않으므로 운송사 권한으로 위조 서명할 수 없습니다. 요청 추적 SQLite(`terminal-tx.db`, `carrier-tx.db`)도 조직 간 볼륨 공유를 금지합니다.
- **관제 요청 집계 경로:** `api-monitor`는 SQLite 볼륨을 공유하지 않고, 내부 Docker 네트워크에서 각 조직 API의 읽기 전용 엔드포인트(`GET /internal/requests`, `GET /internal/requests/:orgRequestKey`, 내부 서비스 토큰 인증, 개인키·서명 원문 제외 `(orgMsp, ownerEnrollmentId, requestId, txId, status, ...)` 메타데이터만 반환)를 호출해 요청 상태를 집계합니다. 어느 한 조직 API가 다운되어도 다른 조직 API 결과 및 온체인 Peer 관제는 독립 동작(graceful degradation)합니다.

### 3.2 조직 구성 및 로컬 테스트 네트워크 vs 실운영 HA 차이
- **로컬 검증 구성 (`network/`에 직접 정의, `fabric-samples/test-network` 커밋 `5789681`의 구성을 참고):**
  - Peer 조직 2개: `TerminalOrgMSP` (`peer0.terminal`), `CarrierOrgMSP` (`peer0.carrier`)
  - Ordering 조직 1개: `OrdererOrgMSP` (단일 노드 Raft Orderer)
  - 인증기관: Fabric CA **`1.5.22`** (조직별 루트 CA로 X.509 인증서·`:ecert` 속성 발급)
  - 상태 DB: CouchDB **`3.4.2`** (JSON 리치 쿼리 및 분리 인덱스 지원)
- **로컬 환경 한계 vs 실운영 HA 비교:**

| 항목 | 로컬 포트폴리오 환경 (`network/`) | 실운영(Production) 목표 구조 |
| :--- | :--- | :--- |
| **Orderer 합의** | 단일 노드 Raft (SPOF 존재) | 3–5노드 다중 Raft 또는 Fabric v3.x BFT Ordering |
| **조직별 Peer 수** | 각 조직 1 Peer (`peer0`) | 조직당 최소 2 Peer (Endorser/Committer 이중화) |
| **TLS CA 분리** | 루트 CA가 TLS 인증서 겸용 발급 | 조직별 Enrollment CA와 TLS CA 분리 운영 |
| **개인키·서명 관리** | 조직 API 컨테이너별 격리 볼륨(`:ro`) 수탁 서명 | HSM / HashiCorp Vault / KMS + 클라이언트 직접 서명 |
| **오프체인 저장소** | 조직별 쓰기 격리 로컬 볼륨 Content-Addressed 디렉터리 | Object Storage (S3/MinIO) + Object Lock (WORM) |

### 3.3 Endorsement Policy, 가용성 트레이드오프 및 SBE 확장 계획
- **MVP 채택 정책 (체인코드/채널 전역):**  
  `AND('TerminalOrgMSP.peer', 'CarrierOrgMSP.peer')`
  - **정확한 의미:** `RegisterHandover`, `RecordCarrierCheck`, `ApproveByTerminal`, `ApproveByCarrier`, `CancelHandover`, `RaiseDispute`, `ProposeCorrection`, `ApproveCorrection`, `RejectCorrection`, `WithdrawCorrection` 등 **모든 쓰기 트랜잭션의 실행 결과를 양측 Peer가 각각 시뮬레이션해 검증·서명**해야 블록에 유효 커밋됩니다.
  - **가용성 트레이드오프 (명시):** 전역 `AND` 정책을 적용하므로, **운송사 Peer(`peer0.carrier`)가 중단되면 터미널의 신규 반출 등록(`RegisterHandover`)도 보증 단계에서 확정 실패(`503`)하는 가용성 트레이드오프**가 발생합니다.
  - **실운영 확장 설계:** 실운영 전환 시에는 신규 등록(`RegisterHandover`)을 단일 조직(`TerminalOrgMSP.peer`) 보증으로 허용해 게이트 반출 가용성을 확보하고, 인계 확정 및 상태 변경 구간만 State-Based Endorsement(SBE, `ctx.stub.setStateValidationParameter()`)로 `AND` 보증을 분리 적용합니다.
  - **UI·테스트 분리 표기:**
    - 기술 검증 배지: `Endorsing Peers: TerminalOrgMSP ✅ · CarrierOrgMSP ✅`
    - 업무 승인 배지: `Business Approvals: Terminal ✅ · Carrier ⏳` (별도 영역 렌더링)

### 3.4 Fabric CA & MSP 신원·권한 체계 (RBAC) 및 웹 사용자 인증

#### A. Fabric CA X.509 속성 및 체인코드 신원 추출 규약
- **`:ecert` 속성 내장 필수:** Fabric CA 등록 시 반드시 `--id.attrs "role=<value>:ecert"`를 지정해 `role` 속성이 X.509 등록 인증서 확장 필드에 포함되도록 합니다.
- **체인코드 신원 추출 기준:**
  - `enrollmentId`: `ctx.clientIdentity.getID()`가 아니라 **`ctx.clientIdentity.getAttributeValue('hf.EnrollmentID')`**로 추출해 `assignedDriverId`와 비교합니다.
  - `certSubject`: **`ctx.clientIdentity.getID()`** (`x509::{subject DN}::{issuer DN}`)를 감사 필드로 구분 저장합니다.
  - `role`: **`ctx.clientIdentity.getAttributeValue('role')`**로 검증하며 누락·불일치 시 `403` 거부합니다.

| 조직 (MSP) | CA 등록 계정 (`hf.EnrollmentID`) | 인증서 속성 `role:ecert` | 허용 API 인스턴스 | 허용 행위 |
| :--- | :--- | :--- | :--- | :--- |
| `TerminalOrgMSP` | `term_op_01` | `terminal_operator` | `api-terminal` | 반출 등록, 터미널 승인, `REGISTERED` 단독 취소, 이의 제기, 정정 제안·철회·상대방 제안 승인/반려 |
| `CarrierOrgMSP` | `carrier_drv_01` | `carrier_driver` | `api-carrier` | **배정 건 한정** 확인 기록·운송사 승인·이의 제기·정정 제안·철회·상대방 제안 승인/반려 |
| `CarrierOrgMSP` | `carrier_drv_02` | `carrier_driver` | `api-carrier` | 미배정 건(`assignedDriverId` 불일치) 확인·승인·분쟁·정정 차단 검증용 계정 |
| `TerminalOrgMSP` / `CarrierOrgMSP` | `auditor_01` | `auditor` | `api-monitor` | 모든 원장·히스토리·분쟁·정정·증빙 해시 조회 및 `qscc` 읽기 전용 조회 (쓰기 전면 차단 `403`) |

#### B. 웹 사용자 인증 및 수탁 서명(Custodial Signing) 경계
- **경량 로컬 로그인 구현:** 각 API 인스턴스(`api-terminal`, `api-carrier`, `api-monitor`)는 `/api/auth/login`, `/api/auth/logout`, `/api/auth/me`를 제공합니다. 시드된 데모 계정(해시 패스워드, `.env`·초기화 스크립트 주입)을 검증해 `HttpOnly` 세션 쿠키 또는 서명 JWT를 발급합니다.
- **서버 측 고정 매핑:** API는 인증된 세션의 사용자 ID로부터 **서버 내부 고정 테이블(`authUserId -> fabricEnrollmentId`)**로만 Fabric 서명 인증서·개인키를 선택합니다. 클라이언트가 요청 헤더나 바디로 보낸 임의의 `role`·`enrollmentId`는 전면 무시하거나 `400`/`403`으로 거부합니다. 미인증 쓰기 요청은 `401 Unauthorized`를 반환합니다.
- **부인방지 보증 범위 명시:** MVP는 조직 API 컨테이너가 소속 계정의 개인키를 보관해 대리 서명하는 수탁 구조이므로, **암호학적 부인방지 보증은 기관(MSP) 수준으로 한정**합니다. 개인 단위 행위 책임은 조직 API 로그인 인증과 X.509 `hf.EnrollmentID` 감사 기록으로 통제합니다.

### 3.5 오프체인 증빙 저장 (조직별 쓰기 격리 Content-Addressed Write-Once)
- **조직별 경로 및 볼륨 마운트 격리:**
  - 저장 경로: `storage/evidence/{orgSlug}/{sha256[0:2]}/{sha256}` (`orgSlug`: `TerminalOrgMSP` → `terminal`, `CarrierOrgMSP` → `carrier`).
  - 컨테이너 마운트: `api-terminal`은 `terminal:rw, carrier:ro`, `api-carrier`는 `carrier:rw, terminal:ro`, `api-monitor`는 `terminal:ro, carrier:ro`로 마운트해 타 조직 API나 관제 컨테이너가 증빙 파일을 수정·삭제할 수 없도록 격리합니다.
- **업로드 검증 및 키 파생:**
  - 허용 MIME 타입 화이트리스트(`image/jpeg`, `image/png`, `image/webp`, `application/pdf`), 파일 크기 상한 **`10MB`**, `fileName` 경로 순회 문자 제거(sanitize).
  - `contentAddressedKey`는 `{orgSlug}/{sha256[0:2]}/{sha256}`로 결정론적 파생하며 체인코드에서도 `uploadedByMsp`·`sha256Hash`와의 일치를 검증합니다.
- **Write-Once 및 변조 파일 보호:**
  - 동일 해시 경로에 파일이 이미 존재하면 **기존 파일의 SHA-256을 먼저 재계산**합니다.
  - 기존 파일 해시가 경로 해시와 **일치하면** 중복 저장을 생략하고 기존 파일을 유지합니다.
  - 기존 파일 해시가 **불일치하면(디스크 변조 상태)** 원본으로 조용히 덮어쓰지 않고(변조 흔적 은폐 방지) **`500 EVIDENCE_CORRUPTED_ON_DISK`** 경보 오류를 반환합니다.
- **검증 결과 3상태 세분화:**
  - `VERIFIED`: 파일 존재 + 재계산 SHA-256 === 온체인 `sha256Hash`
  - `MISMATCH`: 파일 존재 + 재계산 SHA-256 !== 온체인 `sha256Hash` (1바이트 이상 변조 의심)
  - `MISSING` / `UNREADABLE`: 파일이 삭제·유실되었거나 읽기 권한 오류 발생 (**변조와 명확히 구분**)
- **MVP 알려진 한계 (고아 파일 정리):** 업로드 직후 온체인 트랜잭션 실패로 남는 고아 파일의 자동 GC 데몬은 MVP 범위에서 제외하며 수동 정리 대상으로 관리합니다.

### 3.6 커밋 타임아웃·사용자별 멱등 처리·재시작 복구 (`@hyperledger/fabric-gateway` `1.13.0`)
**응답 타임아웃이나 연결 유실은 거래 실패를 의미하지 않습니다.** 보증 단계 확정 실패, `submit()` 미확인(`UNKNOWN`), `getStatus()` 대기(`PENDING`)를 1:1로 명확히 분리하고, 결과 미확인 상태에서 절대 자동 재제출하지 않습니다.

- **SQLite 요청 추적 테이블 (`terminal-tx.db`, `carrier-tx.db`) — 사용자별 멱등 공간 분리:**
  - 컬럼: `ownerEnrollmentId TEXT NOT NULL` (서버 세션 매핑 `fabricEnrollmentId`), `requestId TEXT NOT NULL`, `requestFingerprint TEXT NOT NULL` (`SHA-256(ownerEnrollmentId + method + path + canonicalBody)`), `txId TEXT`, `status TEXT NOT NULL`, `validationCode INTEGER`, `resultJson TEXT`, `errorCode TEXT`, `reconcileState TEXT NOT NULL DEFAULT 'IDLE'`, `reconcileElapsedValidSec INTEGER NOT NULL DEFAULT 0`, `lastReconcileCheckedAt TEXT`, `createdAt TEXT`, `updatedAt TEXT`, **`PRIMARY KEY (ownerEnrollmentId, requestId)`**.
  - **동시 도착 및 타 사용자 우회 차단:** `BEGIN IMMEDIATE` + `INSERT OR IGNORE`로 `(ownerEnrollmentId, requestId)`를 원자적 선점합니다. 같은 조직의 타 사용자(`carrier_drv_02`)가 `carrier_drv_01`과 동일한 `requestId`/바디로 요청해도 별도 키로 처리되어 정상적으로 체인코드 권한 검사(`403 UNASSIGNED_DRIVER`)를 거칩니다. 동일 사용자가 같은 `requestId`에 다른 바디를 보내면 **`409 IDEMPOTENCY_KEY_CONFLICT`**를 반환합니다.
  - **요청 조회 소유자 검증:** 조직 API의 `GET /api/requests` 및 `GET /api/requests/:requestId`는 로그인 세션의 `ownerEnrollmentId`와 일치하는 본인 요청만 반환합니다(타 사용자 요청 접근 차단 `404`/`403`). 상태를 바꾸는 수동 재확인 `POST /api/requests/:requestId/reconcile`에도 같은 소유자 검증을 적용합니다.

```text
[인증된 요청 (ownerEnrollmentId) + requestId (Idempotency Key)]
        |
        v
0. SQLite BEGIN IMMEDIATE + (ownerEnrollmentId, requestId) 조회/선점:
   -> 동일 사용자 기존 requestId 존재 & fingerprint 불일치 -> HTTP 409 IDEMPOTENCY_KEY_CONFLICT
   -> 동일 사용자 기존 requestId 존재 & fingerprint 일치   -> 새 거래 미제출, 기존 상태/결과 즉시 반환
   -> 신규 -> { ownerEnrollmentId, requestId, requestFingerprint, status: "INIT", txId: null } 선저장
        |
        v
1. proposal = contract.newProposal(fn, { arguments })
   txId = proposal.getTransactionId()   // 제출 전 txId 즉시 확보
   -> endorsedTx = await proposal.endorse()
        |--- [실패] 보증 단계 확정 실패:
        |           -> GatewayError.details[].message에서 "PORTTRUST_ERR:<HTTP>:<CODE>:<msg>" 파싱
        |           -> (1) 매칭 + 허용 코드(400/403/404/409): 체인코드 거부, 해당 코드로 응답
        |           -> (2) 매칭 + 허용 외 코드, 또는 정형 접두사 없는 "chaincode response 500, ": 체인코드 예외, 500
        |           -> (3) 그 외(Peer 연결 불가·보증 수집 실패): 503
        |           -> { status: "FAILED_ENDORSEMENT", txId, errorCode } 저장 후 안전하게 에러 응답
        v
2. submit() 호출 직전 영구 저장 (CRITICAL):
   -> { status: "SUBMITTING", txId } 갱신  // 크래시/타임아웃 시에도 txId 보존
        |
        v
3. submitted = await endorsedTx.submit()
        |--- [Orderer의 확정 거부: 미접수]                          -> "FAILED_SUBMIT" (HTTP 503)
        |--- [submit 자체 타임아웃/연결 유실: Orderer 도달 여부 불명]
        |           -> 절대 자동 재제출 금지!
        |           -> { status: "UNKNOWN" } 저장 -> 운영 중 리콘실러 큐 등록 -> HTTP 202
        v
4. commitStatus = await submitted.getStatus()
        |--- [성공: code === 0 (VALID)]                            -> "COMMITTED" (HTTP 200)
        |--- [검증 실패: code === 11 (MVCC_READ_WRITE_CONFLICT)]   -> "INVALID_MVCC" (HTTP 409)
        |--- [검증 실패: code === 10 (ENDORSEMENT_POLICY_FAILURE)] -> "INVALID_ENDORSEMENT_POLICY" (HTTP 422)
        |--- [기타 커밋 검증 실패]                                  -> "INVALID_OTHER" (HTTP 422)
        |--- [getStatus 타임아웃/연결 유실: Orderer 수락 완료·커밋 대기]
                    -> 절대 자동 재제출 금지!
                    -> { status: "PENDING" } 저장 -> 운영 중 리콘실러 큐 등록 -> HTTP 202
```

- **상시·재시작 리콘실러 및 Peer 장애 분리 만료 규칙:**
  - **동작 시점:** 리콘실러는 **(1) 컨테이너 기동 시 복구 스캔**과 **(2) 운영 중 `PENDING`/`UNKNOWN` 진입 즉시 백그라운드 폴링** 모두 수행합니다.
  - **기동 시 복구:** SQLite의 `INIT`, `SUBMITTING`, `PENDING`, `UNKNOWN` 4상태를 모두 조회합니다.
    - **`INIT` (`txId === null`):** `submit()` 호출 전 중단이 확정적이므로 즉시 **`FAILED_INTERRUPTED`**로 종결합니다.
    - **`SUBMITTING` / `PENDING` / `UNKNOWN` (`txId !== null`):** 절대 자동 재제출하지 않고 리콘실러가 2s→5s→10s 백오프로 `qscc.GetTransactionByID(channel, txId)`를 폴링합니다.
  - **만료 조건(`UNKNOWN_EXPIRED`)과 Peer 장애 분리:**
    - `qscc.GetTransactionByID`가 **자사 Peer 연결 불가·타임아웃 등 인프라 오류**를 반환하면 만료 타이머를 정지(`reconcileState = "PAUSED_PEER_UNAVAILABLE"`)합니다.
    - **자사 Peer가 "트랜잭션 미출현"을 반환한 유효 확인 누적 시간(`reconcileElapsedValidSec`)**만 `TX_RECONCILE_TIMEOUT_SEC`(기본 180초)에 산입하며, 이를 초과할 때만 **`UNKNOWN_EXPIRED`**로 종결합니다.
    - **미출현 판별 규칙:** 미출현도 정상 결과가 아니라 `GatewayError`로 전달됩니다. Fabric `2.5.17`의 `qscc` 원문은 `Failed to get transaction with id <txId>, error no such transaction ID [<txId>] in index`이므로, 오류 메시지 또는 `details[].message`에 **`no such transaction ID [<txId>] in index`**가 포함될 때만 미출현으로 판정합니다. 그 외 오류는 모두 확인 실패로 보고 만료 타이머를 정지합니다. 이 문구는 Fabric 버전에 의존하므로 Gate 0b에서 실측하고 테스트로 고정합니다.
    - 원장에서 발견되면 `validationCode`에 따라 `COMMITTED` / `INVALID_MVCC` / `INVALID_ENDORSEMENT_POLICY` / `INVALID_OTHER`로 최종 확정합니다.
    - **만료 후 늦은 커밋 보정:** 요청 소유자가 조직 포털에서 수동 재확인(`POST /api/requests/:requestId/reconcile`)을 실행해 해당 `txId`가 늦게 발견되면 `UNKNOWN_EXPIRED`를 실제 원장 결과(`COMMITTED` / `INVALID_*`)로 바로잡습니다. 미출현이거나 Peer에 연결할 수 없으면 기존 상태를 유지하며, 거래를 재제출하지 않습니다.
    - **재시도 중복 방지:** 컨테이너 중복 등록은 `activeHandover:{containerNo}`, 정정 중복 제안은 `handover.activeCorrectionId`로 체인코드 수준에서 MVCC 원자 차단합니다.

- **보증 단계 오류 파싱 규약 및 HTTP 에러 코드 매핑:**
  - **체인코드 정형 오류 포맷:** Fabric Gateway `Endorse`는 체인코드 비즈니스 오류와 Peer 연결 불가 모두 gRPC `codes.Aborted`로 반환할 수 있으므로(`GatewayError.details: ErrorDetail[]`), 체인코드는 모든 입력·권한·상태·도메인 오류를 **`PORTTRUST_ERR:<HTTP_STATUS>:<ERROR_CODE>:<message>`** 형식으로 throw합니다. Gateway가 메시지 앞에 `chaincode response 500, `을 붙이므로 API 에러 매퍼는 다음 순서로 판정합니다.
    1. `err.details[].message` 중 하나라도 **`/(?:^|chaincode response 500,\s*)PORTTRUST_ERR:(\d{3}):([A-Z0-9_]+):([\s\S]*)/`**에 일치하고 상태 코드가 **`400`/`403`/`404`/`409`** 중 하나이면 그 코드와 `errorCode`로 매핑합니다. 접두 경계를 두어 메시지 중간에 우연히 포함된 문자열은 매칭하지 않습니다.
    2. 일치하지만 허용 외 상태 코드이거나, 정형 접두사 없이 `chaincode response 500, `으로 시작하는 메시지가 있으면 체인코드의 예기치 못한 예외로 보고 **`500 CHAINCODE_ERROR`**로 매핑합니다. 원문은 서버 로그에만 남기고 클라이언트에는 보내지 않습니다.
    3. 둘 다 아니고 Peer 연결 불가·보증 수집 실패에 해당하는 경우에만 `503 FAILED_ENDORSEMENT`로 매핑합니다.
  - **적용 범위:** 업무 체인코드의 보증(`endorse`)과 조회(`evaluate`) 오류에 똑같이 적용합니다. 보증 거부는 gRPC `ABORTED`(10), 조회 오류는 `UNKNOWN`(2)로 오므로 gRPC 코드로 구분하지 않습니다. `qscc` 오류에도 `chaincode response 500, `이 붙으므로 이 매핑을 쓰지 않고 위의 **미출현 판별 규칙**만 적용합니다.
  - **체인코드 검사 순서:** 여러 오류가 겹칠 때 결과가 달라지지 않도록 모든 쓰기 함수는 ① MSP·역할(`403`) → ② 입력 형식(`400`) → ③ 대상 존재(`404`) → ④ 배정 기사·자기 승인(`403`) → ⑤ 상태·도메인 규칙(`400`/`409`) 순서로 검사합니다.
  - 입력 검증 오류 (`INVALID_CHECK_INPUT`, `NO_ABNORMALITY_FOR_DIRECT_DISPUTE`, ISO 6346/형식 오류 `INVALID_INPUT`) → **HTTP `400 Bad Request`**
  - 미인증 요청 → **HTTP `401 Unauthorized`**
  - 체인코드 권한 거부 (`WRONG_MSP`, `UNAUTHORIZED_ROLE`, `UNASSIGNED_DRIVER`, `SELF_APPROVAL_FORBIDDEN`) → **HTTP `403 Forbidden`**
  - 존재하지 않는 인계·정정 (`NOT_FOUND`) → **HTTP `404 Not Found`**
  - `MVCC_READ_WRITE_CONFLICT` (Code `11`) → **HTTP `409 Conflict`** (`status: "INVALID_MVCC"`)
  - 도메인·동결·잠금·멱등 충돌 (`HANDOVER_ALREADY_EXISTS`, `SUPERSEDE_NOT_ALLOWED`, `EVIDENCE_ID_CONFLICT`, `CONTAINER_ALREADY_ACTIVE`, `PAYLOAD_FROZEN`, `CARRIER_CHECK_REQUIRED`, `PAYLOAD_HASH_MISMATCH`, `CANCEL_NOT_ALLOWED_AFTER_CHECK`, `ALREADY_APPROVED_BY_ORG`, `ALREADY_DISPUTED`, `ACTIVE_CORRECTION_EXISTS`, `CHECK_ABNORMAL_USE_DISPUTE`, `INVALID_STATE_TRANSITION`, `IDEMPOTENCY_KEY_CONFLICT`) → **HTTP `409 Conflict`**
  - 커밋 검증 단계 `ENDORSEMENT_POLICY_FAILURE` (Code `10`) 및 기타 커밋 검증 실패 → **HTTP `422 Unprocessable Entity`** (`status: "INVALID_ENDORSEMENT_POLICY"` / `"INVALID_OTHER"`)
  - 보증 단계 Peer 연결 불가·보증 수집 실패 (`FAILED_ENDORSEMENT`, 원장 미커밋) → **HTTP `503 Service Unavailable`**
  - Orderer의 확정 거부 (`ORDERER_REJECTED`, `status: "FAILED_SUBMIT"`, 원장 미커밋) → **HTTP `503 Service Unavailable`**
  - 체인코드의 예기치 못한 예외 (`CHAINCODE_ERROR`, 원장 미커밋) → **HTTP `500 Internal Server Error`** (보증 단계에서 발생하면 요청 상태는 `FAILED_ENDORSEMENT`로 저장)
  - Submit 미확인(`UNKNOWN`) / Commit 대기(`PENDING`) → **HTTP `202 Accepted`** (`requestId`, `txId`, `status` 반환)
  - 증빙 디스크 변조 감지 → **HTTP `500`** (`EVIDENCE_CORRUPTED_ON_DISK`); 검증 API의 `VERIFIED` / `MISMATCH` / `MISSING`은 각각 별도 상태 코드 필드로 응답

### 3.7 CouchDB 리치 쿼리·분리 인덱스 및 실제 키 기반 히스토리 조회
- **인덱스 경로 (`chaincode/META-INF/statedb/couchdb/indexes/`) — CouchDB 3.4.2 Mango 정렬 제약 준수:**
  - `indexHandoverUpdated.json`: `["docType", "updatedTxProposalTime"]` (전체 인계 최신순 조회)
  - `indexHandoverStatusUpdated.json`: `["docType", "status", "updatedTxProposalTime"]` (상태별 최신순 조회)
  - `indexHandoverContainer.json`: `["docType", "containerNo"]` (컨테이너 번호 검색)
  - `indexDisputeRef.json`: `["docType", "refHandoverId", "seq"]` (인계별 분쟁 이력 조회)
  - `indexCorrectionRef.json`: `["docType", "refHandoverId", "seq"]` (인계별 정정 이력 조회)
- **월드스테이트 히스토리 조회 및 병합:**
  - 인계 자산의 상태 전이 이력은 실제 저장 키인 **`ctx.stub.getHistoryForKey('handover:' + handoverId)`**로 조회합니다.
  - 별도 키로 저장되는 분쟁(`dispute:{handoverId}:{seq}`)과 정정(`correction:{handoverId}:{seq}`)은 각각 `GetDisputesByHandover`, `GetCorrectionsByHandover` 리치 쿼리로 조회해 UI 타임라인에서 `refHandoverId` 기준으로 병합 표시합니다.
  - **미존재 인계 조회:** `GetHandover`뿐 아니라 `GetHistory`·`GetDisputesByHandover`·`GetCorrectionsByHandover`도 먼저 `handover:{handoverId}` 존재를 확인하고, 없으면 빈 배열이 아니라 `404 NOT_FOUND`로 거부합니다. 인계는 있으나 분쟁·정정이 없으면 빈 배열을 반환합니다. 컨테이너 번호·상태별 목록 검색의 결과 없음은 오류가 아니며 빈 배열입니다. 단건 분쟁 조회를 추가하면 존재하지 않는 `disputeId`에도 같은 규칙을 적용합니다.
- **동시성 및 결정론적 주의사항:**
  - Fabric은 CouchDB 리치 쿼리에서 반환된 키는 ReadSet에 넣지만 신규 삽입(phantom)을 감지하지 못하므로, **리치 쿼리 결과 건수로 `seq`를 계산하거나 진행 중 인계/정정 존재 여부를 검사하는 것을 금지**합니다. `activeHandover:{containerNo}`, `disputeSeq`, `correctionSeq`, `activeCorrectionId`, `supersededByHandoverId`는 모두 직접 `getState`/`putState`로 읽고 갱신하여 MVCC로 원자적 충돌을 감지합니다.
  - 체인코드 내 `new Date()`, `Math.random()`, 외부 HTTP 호출 **전면 금지**.
  - 원장에 쓰는 값과 쓰기 함수의 응답은 키를 정렬한 정규화 JSON이어야 합니다. 같은 상태도 Peer마다(캐시와 CouchDB) 키 순서가 다르게 읽히므로, 읽은 순서로 다시 쓰면 양측 보증이 어긋납니다.

### 3.7.1 `api-monitor`의 독립 Gateway `qscc` 직접 호출 및 `COMMIT_HASH` 교차 비교
- **독립 Gateway 2기 및 타 조직 우회(Failover) 차단:**
  - Fabric Gateway `Evaluate`는 `targetOrganizations`가 비어 있으면 채널의 모든 조직 Peer를 단일 후보 그룹에 넣어 Peer 연결 불가·내부 오류 시 타 조직 Peer로 자동 우회(Failover)합니다. 이를 방치하면 한쪽 Peer 장애 시 반대쪽 Peer 응답을 두 번 비교해 거짓 `MATCHED`가 발생할 수 있습니다.
  - 따라서 `api-monitor`는 양 조직 TLS CA 루트 인증서를 마운트해 `peer0.terminal`용·`peer0.carrier`용 **독립 gRPC/Gateway 클라이언트 2개**를 유지하고, 모든 `qscc` 호출에 **`endorsingOrganizations: ['TerminalOrgMSP']` / `['CarrierOrgMSP']`를 강제 지정**합니다.
- **조회 대상 및 `COMMIT_HASH` 비교:**
  - `qscc.GetChainInfo(channelName)` → 양측 Peer의 `height`, `currentBlockHash`(`BlockHeaderHash`: `Number` + `PreviousHash` + `DataHash`), `previousBlockHash` 조회.
  - `qscc.GetBlockByNumber(channelName, blockNumber)` → 동일 높이 블록의 헤더·데이터 해시뿐만 아니라, 트랜잭션 검증 필터(`TRANSACTIONS_FILTER`)와 상태 변경분(`updateBatchBytes`)이 누적된 **`block.metadata.metadata[COMMIT_HASH]`(인덱스 4, 블록 번호 1 이상)**까지 교차 비교합니다.
  - **정확한 한계 명시:** `COMMIT_HASH`는 커밋 시점에 계산되어 블록 메타데이터에 저장되는 값이므로 커밋 이후 CouchDB를 외부에서 직접 변조한 경우까지 실시간 탐지하는 것은 아닙니다.
- **`auditor` 인증서 권한:** 채널 `Readers` 정책에 속하는 `auditor` X.509 인증서는 `qscc` 읽기 전용 함수(`GetChainInfo`, `GetBlockByNumber`, `GetTransactionByID`) 호출이 허용되며, 애플리케이션 체인코드 쓰기 함수는 `role=auditor` 검증으로 `403` 차단됩니다.
- **2축 상태 판정 로직:**
  1. **개별 Peer 헬스:** 각 Peer별 `UP` | `DOWN` (연결 불가·타임아웃 시 우회 없이 즉시 `DOWN`).
  2. **원장 정합성:**
     - 어느 한쪽이라도 `DOWN` → **`UNAVAILABLE`**
     - 양측 모두 `UP`, `h1 === h2` → 최신 블록(`h1 - 1`)의 `BlockHeaderHash` + `COMMIT_HASH` 일치 시 **`MATCHED`**, 불일치 시 **`DIVERGED`**
     - 양측 모두 `UP`, `h1 !== h2` → 공통 최소 높이 **`commonBlock = min(h1, h2) - 1`**의 `BlockHeaderHash` + `COMMIT_HASH`를 먼저 비교:
       - 공통 구간에서 이미 불일치 → 높이가 달라도 즉시 **`DIVERGED`**
       - 공통 구간 일치 & 차이 지속 시간 < `SYNC_STALL_THRESHOLD_SEC`(기본 30초) → **`SYNCING`**
       - 공통 구간 일치 & 차이 지속 시간 >= `SYNC_STALL_THRESHOLD_SEC` → **`SYNC_STALLED`**

### 3.8 Chaincode 언어 선택: TypeScript vs Go
| 평가 기준 | TypeScript (`fabric-contract-api` `2.5.8`) | Go (`fabric-contract-api-go`) |
| :--- | :--- | :--- |
| **스택 통일성** | `shared/`·React·API·Chaincode 전 계층 TS 단일 언어 | 별도 언어 학습 및 DTO/정규화 로직 중복 관리 |
| **개발 속도** | ISO 6346·`payloadHash` 정규화 로직 공유로 빠름 | 보통 (보일러플레이트 많음) |
| **런타임 메모리** | 상대적으로 큼 (Node.js 22 컨테이너) | 매우 가볍고 빠름 (단일 바이너리) |

- **선택:** **TypeScript (`fabric-contract-api` `2.5.8`)** — `shared/` 공용 정규화·검증 로직 공유 및 AI 에이전트 협업 효율 극대화, WSL2 메모리 `8GB` 할당.

### 3.9 3개 화면 구성 및 기술 트레이스 요소
1. **터미널 포털 (`/terminal` → `api-terminal`):** 로컬 로그인, 반출 등록(ISO 6346 체크디지트·합의 취소 건 재등록 `supersedesHandoverId`), 증빙 업로드, 터미널 업무 승인, `REGISTERED` 취소(`CANCELLED`), 이의 제기, 정정 제안·철회(`WithdrawCorrection`)·상대방 제안 승인/반려, 본인 요청 추적·수동 원장 재확인.
2. **운송사 포털 (`/carrier` → `api-carrier`):** 로컬 로그인(시연용 실제 로그인 API 호출 계정 전환기 포함: `carrier_drv_01` ↔ `carrier_drv_02` `403` 차단 시연), 배정 건 조회, `carrierCheck`(`observedSealNo`, `sealIntact`, `additionalDamage` 등) 입력 및 증빙 추가, 이상 발견 시 `observedCheck` 포함 `DISPUTED` 직행, 운송사 업무 승인, 이의 제기, 정정 제안·철회(`WithdrawCorrection`)·상대방 제안 승인/반려, 본인 요청 추적·수동 원장 재확인.
3. **관제·감사 대시보드 (`/monitor` → `api-monitor`, 읽기 전용):**
   - **2축 관제 배지:** Peer 헬스(`peer0.terminal: UP/DOWN`, `peer0.carrier: UP/DOWN`) + 원장 정합성(`MATCHED` / `SYNCING` / `SYNC_STALLED` / `DIVERGED` / `UNAVAILABLE`)
   - **이중 계층 표시:** 기술 검증(`Endorsing MSPs`, `Tx ID`, `Block Number`, `Validation Code`, `COMMIT_HASH`)과 업무 승인(`Terminal` / `Carrier` 서명·`approvedPayloadHash`) 분리 표시
   - **시각 분리 표기:** `txProposalTime` (거래 제안 시각) vs `reportedAt` (현장 신고 시각)
   - **원본 + 합의 정정 오버레이 & 타임라인 병합:** `getHistoryForKey` + `GetDisputesByHandover` + `GetCorrectionsByHandover` 병합 표시 및 `CORRECTION_ACCEPTED` 정정값 오버레이 표기
   - **증빙 무결성 검증 버튼:** `VERIFIED` / `MISMATCH` / `MISSING` 3상태 구분 표시 *(세 포털 공통. 사진 조회도 원장의 해시와 일치하는 파일만 제공)*
   - **통합 요청 추적 패널:** 양 조직 API의 `/internal/requests` 집계 표시(`ownerEnrollmentId`, `requestId`, `txId`, `status`, `reconcileState`, `reconcileElapsedValidSec`) + **원장 조회 버튼**(`GET /api/ledger/transactions/:txId`: 양측 Peer의 `qscc.GetTransactionByID` 결과만 표시하고 요청 상태는 변경하지 않음; 상태를 바꾸는 재확인은 각 조직 포털에서만 가능). 단일 API 장애 시 graceful degradation

---

## 4. 필수 검증 시나리오 7종 (결정론적 재현 및 증명)

| # | 검증 시나리오 | 구현·재현 방식 | 기대 결과 | 자동화 증명 산출물 |
| :---: | :--- | :--- | :--- | :--- |
| **1** | **단일 기관 승인 시 인계 완료 불가 + Peer 보증 분리** | (a) 터미널만 업무 승인 후 상태 확인 (b) 단일 Peer만으로 `RegisterHandover` 강제 제출 (`peer chaincode invoke --peerAddresses peer0.terminal:7051` 또는 Gateway `endorsingOrganizations: ['TerminalOrgMSP']`) | (a) `PARTIALLY_APPROVED` 유지 (b) Orderer 제출 후 커밋 검증 단계 **`ENDORSEMENT_POLICY_FAILURE`(Validation Code 10)**로 커밋 거부 (`HTTP 422`) | Jest 통합 테스트 + 단일 Peer `--peerAddresses` / Gateway `ENDORSEMENT_POLICY_FAILURE` 로그 캡처 |
| **2** | **인증·권한·중복 배차·파손/봉인 정합성·동결·교착·기존 파손 허용·일방 취소 차단 및 이상 직행 분기** | 미인증(`401`), `auditor` 쓰기, 동일 `containerNo` 중복 등록(`409 CONTAINER_ALREADY_ACTIVE`), 미배정 기사(`carrier_drv_02`) 확인/승인/분쟁/정정 및 `carrier_drv_01`의 `requestId` 재사용 시 우회 차단(`403`), 모순 파손 입력(`T=F, C=T, add=F` → `400 INVALID_CHECK_INPUT`), 봉인 훼손(`sealIntact=false`)·`sealMatched` 위조 차단(`409 CHECK_ABNORMAL_USE_DISPUTE`), 기존 신고 파손(`T=T, C=T, add=F`) 정상 전이, `carrierCheck` 전 첫 승인, 불일치 `expectedPayloadHash`, 기승인 중복 승인, 일방 취소 차단, 이상 시 `observedCheck` 포함 `REGISTERED`→`DISPUTED` 직행(`dispute:*` 저장), `DISPUTED` 중복 제기·미명시 전이(`409 INVALID_STATE_TRANSITION`), 존재하지 않는 `handoverId`/`correctionId` 쓰기·조회(`404 NOT_FOUND`), 비정형 체인코드 예외(`500 CHAINCODE_ERROR`) | `400` / `401` / `403` / `404` / `409` / `500` 각각 `PORTTRUST_ERR:` 파싱으로 정확 매핑(`503` 오분류 없음), 기존 파손 정상 인계 성공 및 이상 직행 시 `dispute:*`(`observedCheck` 포함) 생성 + `DISPUTED` 전이 | 16+ 인증/권한/중복배차/정합성/상태 조합 API 통합 테스트 통과 로그 |
| **3** | **결정론적 MVCC 충돌 재현** | 단순 `Promise.all` 대신 **`newProposal()` → `endorse()`를 양쪽 거래 모두 완료한 뒤 배리어(barrier) 대기 후 거의 동시에 `submit()`** 실행 (동일 `handoverId` 승인 경합 및 동일 `containerNo` 동시 등록 각각 검증). **늦은 커밋:** 등록 거래 A를 보증만 받고 보류 → 같은 컨테이너의 거래 B를 등록·취소까지 완료 → A를 `submit()` | 두 거래가 동일 월드스테이트 버전을 읽고 보증 완료된 상태에서 제출되어 **1건 `COMMITTED`(200), 1건 `MVCC_READ_WRITE_CONFLICT`(Code 11, 409)** 결정론적 재현. 늦은 커밋 A도 Code 11로 거부 | `tests/e2e/mvcc-barrier.test.ts` 실행 결과 JSON + 원장 히스토리 1회 전이 확인 |
| **4** | **증빙 무결성 3상태 검증 및 변조 파일 덮어쓰기 차단** | (a) 원본 검증 (b) 1바이트 추가 후 재검증 (c) 변조 상태 파일에 동일 원본 재업로드 시도 (d) 파일 삭제/이동 후 재검증 (e) 정상 동일 파일 재업로드 시 Write-Once 확인 | (a) `VERIFIED` (b) `MISMATCH` (c) 덮어쓰기 차단 + **`EVIDENCE_CORRUPTED_ON_DISK`** 경보 (d) `MISSING` (e) 기존 파일 유지 | 증빙 무결성 자동화 테스트 로그 |
| **5** | **Peer 중단 오표시 방지·타임아웃 분리·재시작/운영 리콘실러·동기화** | (a) `docker stop peer0.carrier` 후 신규 등록/승인 요청 (b) `submit()` 타임아웃(`UNKNOWN`) 및 `getStatus()` 타임아웃(`PENDING`) 모의 + 동일/상이 fingerprint 및 타 사용자 동일 `requestId` 재요청 (c) 자사 Peer 중단 중 만료 타이머 정지(`PAUSED_PEER_UNAVAILABLE`) vs 정상 미출현 누적 후 `UNKNOWN_EXPIRED`(실제 `qscc` 미출현 문구로 판정) 및 소유자 수동 재확인(`POST .../reconcile`)으로 늦은 커밋 보정 + 컨테이너 재시작(`INIT`→`FAILED_INTERRUPTED`) (d) `docker start peer0.carrier` 후 복구 | (a) 보증 단계 확정 실패 **`503`** (`FAILED_ENDORSEMENT`, 완료 오표시 금지) + 관제 `peer0.carrier: DOWN`, 원장 `UNAVAILABLE` (b) `202` 반환, 동일 사용자 동일 fingerprint 재제출 차단·상이 fingerprint `409 IDEMPOTENCY_KEY_CONFLICT`·타 사용자는 별도 멱등 공간 평가 (c) Peer 장애 중 조기 만료 없음, 자동 재제출 없이 복구·만료·보정 확인 (d) `SYNCING` → `MATCHED` | 장애 주입·리콘실러 복구 스크립트 로그 + 블록 높이 시계열 |
| **6** | **양측 Peer 독립 Gateway `qscc` + `COMMIT_HASH` 비교 및 `DIVERGED`/`SYNC_STALLED` 판정** | (a) 실제 네트워크에서 `api-monitor`가 2개 독립 Gateway(`endorsingOrganizations` 고정)로 양측 `qscc.GetChainInfo`·`GetBlockByNumber`(`COMMIT_HASH` 포함) 호출 (b) `peer0.carrier` 중지 시 우회 없이 `DOWN`/`UNAVAILABLE` 확인 (c) `qscc` 모의 응답 단위 테스트로 `DIVERGED`(동일 높이 및 공통 최소 높이 불일치)와 `SYNC_STALLED` 검증 | (a) 정상 시 `MATCHED` (b) 거짓 `MATCHED` 없이 `DOWN`/`UNAVAILABLE` (c) 모의 테스트에서 `DIVERGED`·`SYNC_STALLED` 정확 판정 | `scripts/verify-ledger-sync.ts` 출력 + `tests/unit/monitor-sync.test.ts` 통과 로그 + 대시보드 스냅샷 |
| **7** | **정정 제안 단독 효력 차단·1건 제한·제안자 철회·2갈래 합의 해소 및 핵심 필드 불변 검증** | `DISPUTED` 건에 대해 `TerminalOrg`가 `ProposeCorrection` 호출 후 (a) 중복 `ProposeCorrection` 시도 (b) `TerminalOrg` 자기 수락 및 `carrier_drv_02` 미배정 승인 시도 (c) `WithdrawCorrection` 철회 후 새 `seq` 재제안 (d) 배정 기사 `carrier_drv_01`이 `ApproveCorrection` 호출(`CONFIRM_HANDOVER` 시 `disputedFromStatus = null`·오버레이 표시, `CANCEL_BY_AGREEMENT` 시 `cancelReason` 기록·조건부 `activeHandover` 해제·`supersedesHandoverId` 1회 재등록 및 2차 재등록 거부 각각 검증) | (a) `409 ACTIVE_CORRECTION_EXISTS` 차단 (b) `403` 차단 (c) `CORRECTION_WITHDRAWN` 보존 및 `activeCorrectionId = null` 해제 (d) 단일 거래로 `CORRECTION_ACCEPTED` + `handover.status` 전이, 원본 핵심 필드·`approvals`·`frozenPayloadHash` 100% 불변 유지 | `tests/e2e/correction-approval.test.ts` 통과 로그 + 원본/분쟁/정정 키 조회 비교 |

---

## 5. 로컬 환경 위험 요소 및 Stage 0 버전 고정 체크리스트

### 5.1 Windows WSL2 + Docker Desktop 기준
- **메모리 할당:** 16GB PC 기준 `%UserProfile%\.wslconfig`에 **`memory=8GB`** 권장 (Node.js 22 체인코드 + CouchDB 2기 + CA 2기 + 분리 API 컨테이너 3기 구동 여유 확보).
  ```ini
  [wsl2]
  memory=8GB
  processors=4
  swap=2GB
  ```
- **저장 경로 및 줄바꿈:** Windows 경로(`/mnt/c/...`)가 아닌 **WSL2 네이티브 홈(`~/projects/porttrust`)** 사용, `git config --global core.autocrlf false` 설정.
- **포트 점검:** `7050`(Orderer), `7051`/`9051`(Peers), `5984`/`7984`(CouchDB), `7054`/`8054`/`9054`(CA), `4001`/`4002`/`4003`(분리 API 3기), `4000`(웹 화면).

### 5.2 정확한 버전 고정표 (**커스텀 Compose·스크립트·`core.yaml` 내 `:latest` / `:2.5` 부동 태그 사용 전면 금지**)

| 컴포넌트 | 고정 버전 (와일드카드·`:latest` 금지) | Stage 0 검증 및 고정 근거 |
| :--- | :--- | :--- |
| **Hyperledger Fabric 바이너리 & Docker 이미지** | **`2.5.17`** (`fabric-peer:2.5.17`, `fabric-orderer:2.5.17`) | `scripts/install-pinned.sh`로 설치; Docker Engine 29+ 수정 포함(`v2.5.15+`), Ubuntu 24.04 기반. 커스텀 네트워크는 `network/compose.yaml`이 `scripts/versions.env`의 값만 사용 |
| **Hyperledger Fabric CA 이미지/바이너리** | **`1.5.22`** (`fabric-ca:1.5.22`) | 샘플 설치 스크립트의 기본값은 `1.5.15`이므로 `scripts/install-pinned.sh`로 설치. `1.5.23+`는 DB 스키마 레벨 2 업그레이드(롤백 불가)·ML-DSA 변경으로 본 프로젝트 불필요. |
| **`fabric-samples`** | **커밋 SHA `5789681b4f4d24e58fa40f19a69f5496892374b6`** | `fabric-samples` 최신 태그가 `v2.4.9`뿐이므로 커밋 SHA 고정 필수. Gate 0a와 Fabric 바이너리·기본 설정에만 사용하고, 커스텀 네트워크는 `network/`의 자체 정의를 사용 |
| **CouchDB Docker 이미지** | **`couchdb:3.4.2`** | Fabric `2.5.17` 릴리스 노트 공식 테스트 버전 및 `compose-couch.yaml` 기준 |
| **`fabric-contract-api` / `fabric-shim` / `fabric-nodeenv`** | **`2.5.8`** (`fabric-nodeenv:2.5.8`, `node:22-alpine`) | `sampleconfig/core.yaml` L595 기본값이 `fabric-nodeenv:$(TWO_DIGIT_VERSION)`(`:2.5`)이므로, **Peer 환경변수 `CORE_CHAINCODE_NODE_RUNTIME=hyperledger/fabric-nodeenv:2.5.8`로 명시 고정 필수**(`network/compose.yaml`). 샘플 체인코드의 `npm-shrinkwrap.json`은 `fabric-shim` `2.5.6`을 고정하므로 체인코드 의존성도 `--save-exact`로 `2.5.8`을 지정해야 함(Stage 0a 실측) |
| **`@hyperledger/fabric-gateway`** | **`1.13.0`** (`--save-exact`) | `package-lock.json` 커밋 |
| **Node.js 런타임 & API 베이스 이미지** | **`node:22.24.0-alpine`** *(Stage 0a 실측 확정, 2026-12-28)* | `@hyperledger/fabric-gateway` `1.13.0`의 `engines.node: ">=22.12.0"` 충족; 이 이미지 안에서 Gateway 거래 커밋 확인. 체인코드 런타임은 별도로 `fabric-nodeenv:2.5.8`에 내장된 Node `22.12.0`을 사용 |
| **`@hyperledger/fabric-protos`** | **`0.3.8`** *(Stage 0a 실측 확정, `--save-exact`)* | `qscc` 응답 디코딩용. `fabric-gateway` `1.13.0`의 `^0.3.0` 범위 충족, `COMMIT_HASH`(인덱스 4)·`ProcessedTransaction` 디코딩 확인. `@grpc/grpc-js`는 `1.14.7`로 고정 |
| **SQLite 드라이버 `better-sqlite3`** | **`13.2.0`** *(Stage 2 실측 확정, `--save-exact`)* | `BEGIN IMMEDIATE` 지원, `node:22.24.0-alpine` 이미지에서 동작 확인. 컴파일된 파일을 포함하므로 `backend/.npmrc`로 설치 스크립트를 끔 |
| **웹 화면** | **`react` `19.3.1`, `react-router` `8.5.5`, `vite` `8.4.6`, `nginx:1.30.9-alpine`, 글꼴 `@fontsource-variable/pretendard` `5.2.2`, 아이콘 `lucide-react` `1.90.0`** *(Stage 3 확정, `--save-exact`)* | 화면 파일 제공과 API 전달을 nginx 컨테이너 하나가 담당. 이미지는 `scripts/versions.env`의 값만 사용 |

> **Stage 0 최우선 관문 (Gate 0a → Gate 0b 2단계 분할):**  
> - **Gate 0a (환경·호환성 검증):** 표준 `fabric-samples/test-network` (`5789681`, `Org1MSP`/`Org2MSP`) + 고정 이미지(`2.5.17`/`1.5.22`/`3.4.2`/`fabric-nodeenv:2.5.8`)로 네트워크 기동 후 **최소 체인코드 쓰기 거래 1건 보증 → 커밋 → 양측 Peer 조회 성공** 확인. 이 시점에 Node.js·`@hyperledger/fabric-protos` 정확한 패치 버전을 실측·잠금합니다.  
> - **Gate 0b (커스텀 네트워크 전환):** `TerminalOrgMSP`/`CarrierOrgMSP`/`porttrust-channel` 커스텀 네트워크(`network/compose.yaml`·`network/configtx/configtx.yaml` 직접 정의 + `CORE_CHAINCODE_NODE_RUNTIME=hyperledger/fabric-nodeenv:2.5.8` + 부동 태그 0건 + Fabric CA `:ecert` 속성 계정 등록 + CouchDB 3.4.2) 전환 후 동일 관문 및 `qscc` `COMMIT_HASH` 조회 성공 확인. 존재하지 않는 `txId`로 `qscc.GetTransactionByID`를 호출해 미출현 오류 문구도 실측·기록합니다.

### 5.3 보안·비식별화 및 `.gitignore` 규칙
```gitignore
# Fabric Crypto & CA Materials (절대 커밋 금지)
network/organizations/peerOrganizations/
network/organizations/ordererOrganizations/
network/system-genesis-block/
network/channel-artifacts/
keys/
wallet/
**/*.key
**/*_sk
**/*.pem
!scripts/fixtures/*.pem.example

# Local Environment, Evidence & Secrets
.env
.env.*
!.env.example
storage/evidence/*
!storage/evidence/.gitkeep
**/*.db
**/*.db-journal
**/*.db-wal

# Dependencies & Build
node_modules/
dist/
coverage/
```
- 모든 설정 파일에서 개인 절대경로(`C:\Users\...`, `/home/<user>/...`)를 제거하고 환경변수(`.env.example`) 기반으로 작성합니다.

---

## 6. 단계별 개발 일정(AI 코딩 에이전트 활용) 및 완료 기준

### 6.1 단계별 일정 (총 38–49시간 / 약 9–11일)
| 단계 | 작업 내용 | 예상 소요 | 핵심 산출물 |
| :---: | :--- | :---: | :--- |
| **Stage 0a** | WSL2·Docker 메모리, 고정 버전(`2.5.17`/`1.5.22`/`3.4.2`/`1.13.0`/`2.5.8`)·`fabric-samples` SHA `5789681` 실측, Node/`fabric-protos` 정확한 패치 잠금, 표준 `test-network` 첫 거래 1건 관문 통과 | 2–3시간 | `scripts/install-pinned.sh`, Gate 0a 성공 로그 |
| **Stage 0b** | `TerminalOrgMSP`/`CarrierOrgMSP`/`porttrust-channel` 커스텀 네트워크(`network/` 직접 정의, `CORE_CHAINCODE_NODE_RUNTIME=hyperledger/fabric-nodeenv:2.5.8`, 부동 태그 0건), CA `:ecert` 계정 등록, 첫 거래 + `qscc` `COMMIT_HASH` 관문 재통과 | 3–4시간 | `network/`, `scripts/network-up.sh`, `scripts/deploy-cc.sh`, `scripts/gate-0b.sh`, Gate 0b 성공 로그 |
| **Stage 1** | `shared/`(`payloadHash` 정규화·`schemaVersion`/`handoverId`·ISO 6346·골든 벡터), 체인코드(TS) `activeHandover:{containerNo}`·파손/봉인 정합성(`sealIntact`)·`dispute:*`(`observedCheck`)·2갈래 정정 합의/`WithdrawCorrection`·`PORTTRUST_ERR:` 포맷·분리 CouchDB 인덱스 5종, 단위테스트 | 7–9시간 | `shared/`, `chaincode/`, Jest 단위테스트 30+ 케이스 |
| **Stage 2** | 조직별 분리 API(`api-terminal`, `api-carrier`, `api-monitor`), 경량 로컬 로그인·서버 고정 매핑, 사용자별 SQLite 추적기(`PRIMARY KEY (ownerEnrollmentId, requestId)`·상시/재시작 리콘실러·Peer 장애 만료 정지·`PORTTRUST_ERR:` 파서), 조직별 쓰기 격리 증빙 저장(`EVIDENCE_CORRUPTED_ON_DISK`), 독립 Gateway 2기 `qscc` + `COMMIT_HASH` 비교 | 8–10시간 | `backend/`, Docker Compose 3-API 분리 구성, OpenAPI 명세 |
| **Stage 3** | 3개 웹 화면 + 로컬 로그인/데모 계정 전환기 + 정정 철회·오버레이 표시 + 이중 계층 배지 + 2축 관제(`UP/DOWN` · `MATCHED/SYNCING/SYNC_STALLED/DIVERGED/UNAVAILABLE`) + 증빙 3상태 UI + 요청 집계 패널 | 8–10시간 | `frontend/` React(TS) 앱 |
| **Stage 4** | 필수 검증 시나리오 7종 자동화 (중복 배차·배리어 MVCC, `ENDORSEMENT_POLICY_FAILURE` 코드 10, 타임아웃·Peer 장애 중 만료 정지·재시작 복구, `EVIDENCE_CORRUPTED_ON_DISK`, 모의 `DIVERGED`/`SYNC_STALLED` 단위테스트 포함) | 6–8시간 | `tests/e2e/`, `tests/unit/monitor-sync.test.ts`, 검증 증적 |
| **Stage 5** | README·아키텍처 다이어그램·2–3분 시연 영상·`.gitignore` 보안 감사 | 4–5시간 | 공개 README, 시연 GIF/영상 |

### 6.2 완료 기준 (Definition of Done)
- Stage 0a·0b 고정 버전(`2.5.17`/`1.5.22`/`3.4.2`/`1.13.0`/`2.5.8`/`Node >=22.12.0`, 커스텀 Compose·스크립트·`core.yaml` 내 `:latest`·`:2.5` 부동 태그 0건)으로 클린 클론 후 README 명령어만으로 커스텀 네트워크와 분리 API 3기 기동 완료.
- `api-terminal` 컨테이너에서 `CarrierOrgMSP` 개인키 및 `evidence/carrier` 쓰기 권한이 물리적으로 차단됨을 확인.
- 조직별 로그인 인증·서버 측 `enrollmentId` 고정 매핑 및 `(ownerEnrollmentId, requestId)` 사용자별 멱등 공간 분리·요청 조회 소유자 검증 확인.
- 필수 검증 시나리오 7종(중복 배차 차단, 결정론적 배리어 MVCC, `ENDORSEMENT_POLICY_FAILURE` 코드 10, `PORTTRUST_ERR:` 오류 매핑, 증빙 3상태 + `EVIDENCE_CORRUPTED_ON_DISK`, 2축 관제 + 모의 `DIVERGED`/`SYNC_STALLED`, 상시/재시작 리콘실러 + Peer 장애 시 만료 정지, 2갈래 정정 합의·철회 및 핵심 필드 불변 포함) 자동화 테스트 통과.
- 체인코드 내 비결정적 코드(`new Date()`, `Math.random()`, 외부 HTTP) 및 리치 쿼리 기반 `seq`/중복 검사 **0건**.
- `.gitignore` 점검 결과 개인키(`*_sk`, `.pem`), 절대경로, `.env`, `*.db` 커밋 이력 **0건**.
- MVP 알려진 한계(전역 `AND` 가용성 트레이드오프, 기관 수준 부인방지 범위, 고아 파일 자동 GC 미구현, 커밋 이후 CouchDB 직접 변조 미탐지)를 README에 명확히 기술.

---

## 7. GitHub 저장소 정보 및 디스크립션

- **저장소:** `jeonking80/PortTrust` (`https://github.com/jeonking80/PortTrust`, 기본 브랜치 `main`)
- **국문 디스크립션 (1줄):**  
  Hyperledger Fabric 2.5.17 기반 다기관 항만 화물 인수·인계 검증 시스템 — 조직별 API·개인키·증빙 격리, 중복 배차 MVCC 차단, 보증/업무승인 분리, 동결 스냅샷(`payloadHash`), 커밋 미확인(`PENDING`/`UNKNOWN_EXPIRED`) 복구 및 `COMMIT_HASH`·SHA-256 검증
- **영문 디스크립션 (1줄):**  
  Multi-org port cargo handover verification system on Hyperledger Fabric 2.5.17 with isolated per-org API/key/evidence containers, MVCC duplicate-dispatch prevention, separated endorsement vs. business approval, canonical frozen snapshot hashing, idempotent commit recovery, and `COMMIT_HASH` / off-chain SHA-256 verification.

---

## 8. 기획서 변경 이력 요약 (Claude · Gemini 교차 검수 합의)

### 8.1 v2.1 → v2.2 반영 (합의 24건 + 설계 선택 3건)
| 구분 | 항목 | v2.2 반영 내용 |
| :--- | :--- | :--- |
| **높음 (4건)** | `H1`, `H3`, `H4`, `N1` | `DISPUTED` 2갈래 해소(`CONFIRM_HANDOVER`/`CANCEL_BY_AGREEMENT` + `disputedFromStatus` + `supersedesHandoverId`, 핵심 필드 불변 범위 명시), `dispute:{handoverId}:{seq}` 분리, 조직별 경량 로컬 로그인 + 서버 고정 `enrollmentId` 매핑 + 기관 수준 부인방지 한정, `api-monitor` 독립 Gateway 2기 + `endorsingOrganizations` 강제 |
| **중간 (14건)** | `H2`, `R3`, `M1`~`M8`, `N2`~`N5` | 기존 신고 파손 정상 인계(`additionalDamage`), `payloadHash` 정규화 규약·`shared/` 공용화, `sealMatched` 체인코드 계산, 모든 운송사 쓰기 배정 기사 검증, `/internal/requests` 집계(graceful degradation), `INIT`/`PENDING`/`UNKNOWN_EXPIRED` 복구·늦은 커밋 보정·진행 중 정정 1건(`activeCorrectionId`), `ENDORSEMENT_POLICY_FAILURE`(Code 10, `422`) 분리, `COMMIT_HASH` 비교 및 한계 명시, 조직별 증빙 볼륨 격리 + `EVIDENCE_CORRUPTED_ON_DISK`, 모의 `DIVERGED` 단위 테스트, `hf.EnrollmentID`/`:ecert`, 시나리오 1-(b) Code 10 명시, 2축 관제 상태 + `PENDING`/`UNKNOWN` 1:1 고정, CouchDB 분리 인덱스 5종 + `ALREADY_APPROVED_BY_ORG`/`ALREADY_DISPUTED` |
| **잠재적 위험·개선 (6건)** | `R1`, `R2`, `R4`, `R5`, `N6`, `S1` | 버전 고정표(`5789681`, `couchdb:3.4.2`, `Node >=22.12.0`, `2.5.8`, `:latest` 금지, CA `1.5.22` 유지), Stage 0a/0b 분할, `requestFingerprint` 충돌 감지·카운터 기반 MVCC `seq` 발급, 공통 높이 비교 + `SYNC_STALLED`, 증빙 MIME/10MB/`contentAddressedKey` 파생 검증, 저장소명 `PortTrust` 통일 |

### 8.2 v2.2 → v2.3 반영 (v2.2 검수 피드백 `V1`~`V6`, `L1`~`L6`)
| 구분 | 항목 | v2.3 반영 내용 |
| :--- | :--- | :--- |
| **실제 결함 — 높음 (1건)** | `V1` | `activeHandover:{containerNo}` 키로 동일 컨테이너 중복 배차·늦은 커밋 MVCC 차단(`409 CONTAINER_ALREADY_ACTIVE`), 종료 시 `현재값 === handoverId` 조건부 해제(사후 분쟁 취소 시 신규 잠금 오삭제 방지), `supersedesHandoverId` 동일 컨테이너·`supersededByHandoverId === null` 1회 대체 검증 |
| **실제 결함 — 중간 (5건)** | `V2`, `V3`, `V4`, `V5`, `V6` | 모순 파손 입력 차단(`400 INVALID_CHECK_INPUT`, `V2`), `carrierCheck.sealIntact` 및 `DisputeRecord.observedCheck` 구조화·직행 이상 검증(`V3`), 제안 기관 전용 `WithdrawCorrection`·`CORRECTION_WITHDRAWN`(`V4`), 기동+운영 중 상시 리콘실러 및 Peer 정상 응답 "미출현" 누적 시간만 만료 산입(`PAUSED_PEER_UNAVAILABLE`, `V5`), `PRIMARY KEY (ownerEnrollmentId, requestId)` 사용자별 멱등 분리·`requestFingerprint`에 `ownerEnrollmentId` 포함·조회 API 소유자 검증(`V6`) |
| **낮은 항목 (6건)** | `L1`~`L6` | `ApprovalSnapshot`에 `schemaVersion: 1`+`handoverId`(`L1`), 상태표 기본 `409 INVALID_STATE_TRANSITION` 및 `409 CHECK_ABNORMAL_USE_DISPUTE`(`L2`), `CORE_CHAINCODE_NODE_RUNTIME=hyperledger/fabric-nodeenv:2.5.8` 및 `network.sh` L76/L122 `:latest` 치환 명시·Node/`fabric-protos`/SQLite 패치 버전은 Stage 0a/2 실측 시 잠금(`L3`), 일정 합계 `38–49시간` 정정(`L4`), 해소 후 `disputedFromStatus = null`·`cancelReason`·`proposedChanges` 구조화 및 오버레이 표기(`L5`), 체인코드 `PORTTRUST_ERR:<HTTP>:<CODE>:<msg>` 접두사 + `GatewayError.details[].message` 파싱으로 `400`/`403`/`409`와 `503` 구분(`L6`) |

### 8.3 v2.3 → v2.4 반영 (v2.3 검수 보완 `W1`~`W4`)
| 구분 | 항목 | v2.4 반영 내용 |
| :--- | :--- | :--- |
| **중간 (1건)** | `W2` | `qscc` 미출현 판별 문구를 실제 원문(`no such transaction ID [<txId>] in index`)으로 정정, 그 외 오류는 만료 타이머 정지, Gate 0b 실측 항목 추가 |
| **낮음 (3건)** | `W1`, `W3`, `W4` | `activeHandover` 해제를 `deleteState`에서 `{ handoverId: null }` 기록으로 변경하고 늦은 커밋 시나리오 추가(`W1`), `PORTTRUST_ERR:`를 메시지 문자열 안에서 검색하도록 명시(`W3`), 수동 재확인을 조직 포털의 소유자 전용 `POST /api/requests/:requestId/reconcile`로 옮기고 관제는 조회 전용 버튼으로 한정(`W4`) |

### 8.4 Stage 0a 실측 반영 (v2.4 유지, 2026-12-28)
- Gate 0a 통과(`scripts/gate-0a.sh`, 증적 `docs/evidence/gate-0a.log`). Node 이미지 `22.24.0-alpine`, `@hyperledger/fabric-protos` `0.3.8`, `@grpc/grpc-js` `1.14.7`을 확정했습니다.
- `W2` 미출현 문구와 `W3` 메시지 접두 문구를 실제 네트워크 응답으로 확인했습니다.

### 8.5 Stage 0b 실측 반영 (v2.4 유지, 2026-12-28)
- Gate 0b 통과(`scripts/gate-0b.sh`, 증적 `docs/evidence/gate-0b.log`). `test-network`를 치환하지 않고 같은 구성의 Compose·`configtx.yaml`을 `network/`에 직접 두어 `network.sh`의 `:latest` 경로를 쓰지 않습니다.
- 채널 기본 보증 정책도 `AND('TerminalOrgMSP.peer','CarrierOrgMSP.peer')`로 두고, 체인코드 정의 변경은 두 조직 모두의 승인을 요구합니다.
- 미출현 `txId` 문구가 양측 Peer에서 `no such transaction ID [<txId>] in index`로 같음을 확인했습니다.

### 8.6 Stage 1 착수 전 합의 반영 (v2.4 유지, 2026-12-28)
| 항목 | 반영 내용 |
| :--- | :--- |
| `N0-1` | `404 NOT_FOUND` 추가. 존재하지 않는 `handoverId`/`correctionId`의 쓰기·조회와 `supersedesHandoverId`에 적용(2.2 A, 3.6, 3.7, 시나리오 2) |
| `V24-S1` | `PORTTRUST_ERR:` 접두 경계와 허용 코드(`400`/`403`/`404`/`409`) 제한, 허용 외·비정형 체인코드 예외는 `503`이 아닌 `500 CHAINCODE_ERROR`. `qscc` 오류는 적용 제외, 체인코드 검사 순서 명시(3.6) |
| `S0B-S2` | `network.sh` 치환 전제의 표현을 `network/` 직접 정의에 맞게 정리(3.2, 5.2, 6.1) |

- **Stage 2 이월:** Orderer의 동기 거부(`SERVICE_UNAVAILABLE`, 예: `no Raft leader`)는 미접수가 확정된 오류이고, 타임아웃·연결 유실은 `UNKNOWN`입니다. 두 경우를 구분해 처리하며 `UNKNOWN` 자동 재제출 금지 원칙은 유지합니다.

### 8.7 Stage 1 구현 반영 (v2.4 유지, 2026-12-28)
- 명세에 이름이 없던 오류 코드 4개를 확정했습니다: `INVALID_INPUT`(400), `HANDOVER_ALREADY_EXISTS`·`SUPERSEDE_NOT_ALLOWED`·`EVIDENCE_ID_CONFLICT`(409).
- 체인코드 함수의 인자 형식과 구현 중 정한 규칙은 `docs/stage-1.md`에 정리했습니다.

### 8.8 Stage 2 구현 반영 (v2.4 유지, 2026-12-29)
- SQLite 드라이버를 `better-sqlite3` `13.2.0`으로 확정했습니다(5.2).
- Orderer의 확정 거부를 요청 상태 `FAILED_SUBMIT`(`503 ORDERER_REJECTED`)로 추가했습니다(3.6). Fabric Gateway는 `SERVICE_UNAVAILABLE` 문자열을 전달하지 않으므로 오류 `details`의 유무로 구분합니다.
- API 사용법과 구현 중 정한 규칙은 `docs/stage-2.md`, 요청·응답 형식은 `backend/openapi.yaml`에 정리했습니다.

### 8.9 Stage 3 구현 반영 (v2.4 유지, 2026-12-29)
- 웹 화면 버전과 포트 `4000`을 확정했습니다(5.1, 5.2).
- 세 화면은 같은 출처(`localhost:4000`)에서 제공하고 `/{포털}/api/`만 해당 조직 API로 전달합니다. 세션 쿠키의 경로를 포털별로 좁혀 조직 간에 섞이지 않게 했습니다.
- 현장 이상 판정 함수를 `shared/`로 옮겨 체인코드와 화면이 함께 씁니다. 판정 규칙은 그대로입니다.
- 화면 규칙과 한계는 `docs/stage-3.md`에 정리했습니다.

### 8.10 Stage 4 구현 반영 (v2.4 유지, 2026-12-29)
- 원장에 쓰는 값과 쓰기 함수의 응답을 정규화 JSON으로 고정했습니다(3.7). 한쪽 Peer만 재시작되면 진행 중이던 인계의 보증이 계속 어긋나는 결함을 시나리오 5에서 찾아 고쳤습니다.
- `scripts/verify-ledger-sync.ts`는 `scripts/verify-ledger-sync.sh`로 실행합니다.
- 시나리오별 시험, 증적, 한계는 `docs/stage-4.md`에 정리했습니다.

### 8.11 Stage 5 구현 반영 (v2.4 유지, 2026-12-29)
- 공개 `README.md`, 시연 영상(`docs/demo/`), 공개 전 점검(`scripts/audit.sh`)을 추가했습니다.
- 체인코드 단위 테스트가 모든 쓰기 거래에서 리치 쿼리를 부르지 않는지 확인합니다(3.7).
- 완료 기준(6.2) 대조표는 `docs/stage-5.md`에 있습니다. WSL2 + Docker Desktop은 Stage 4 커밋(`96b6c55`)으로 Gate 0a·3·4를 통과했고, 화면 개편 뒤의 버전은 미확인입니다.

### 8.12 화면 개편 (v2.4 유지, 2026-12-29)
- 세 화면의 구성과 디자인을 "지금 할 일" 중심으로 다시 만들었습니다. 3.9의 기능과 표시 요구사항은 바뀌지 않았습니다.
- 승인자가 상대의 사진을 볼 수 있게 `GET /api/handovers/:handoverId/evidences/:sha256Hash`를 추가했습니다. 원장에 기록된 해시만 받고, 파일이 없으면 `404 EVIDENCE_MISSING`, 해시가 다르면 `500 EVIDENCE_CORRUPTED_ON_DISK`입니다.
- 화면 구성과 정한 규칙은 `docs/stage-3.md`에 정리했습니다.
