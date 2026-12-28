# PortTrust — 블록체인 기반 항만 화물 인수·인계 검증 시스템 (v2.2)

> **문서 용도:** 개발 포트폴리오 대표 프로젝트 기획서 및 AI 코딩 에이전트 구현 명세서 (v2.2 — Claude·Gemini 교차 검토 합의 24건 및 설계 선택 3건 전면 반영)  
> **기준 버전:** v2.2 (2026-12-28)  
> **고정 기술 기준 (Stage 0 호환성 실측 대상):** Hyperledger Fabric **`2.5.17`** *(2026-12-17 릴리스, 보안 강화 포함)* · Fabric CA **`1.5.22`** *(DB 스키마 호환성 유지)* · CouchDB **`3.4.2`** · `@hyperledger/fabric-gateway` **`1.13.0`** · `fabric-contract-api` / `fabric-shim` / `fabric-nodeenv` **`2.5.8`** · Node.js **`>=22.12.0`** · TypeScript  
> **데이터 고지:** 본 프로젝트의 모든 컨테이너 번호, 터미널·운송사 명칭, 봉인번호, 증빙 사진 및 담당자 계정은 **가상 시뮬레이션 데이터**이며 실제 선사·터미널·세관 시스템과 연동되지 않습니다.

---

## 1. 프로젝트 개요 및 포지셔닝

### 1.1 목적 및 배경
항만 게이트 및 야드에서의 컨테이너 인수·인계(Gate-Out / Handover)는 터미널 운영사(`TerminalOrg`)와 육상 운송사(`CarrierOrg`)라는 **서로 다른 이해관계자** 사이에서 책임 소재가 이전되는 핵심 접점입니다. 파손 여부, 봉인 훼손, 반출 시각, 중복 배차 등의 분쟁이 발생했을 때 어느 한 기관의 중앙 데이터베이스(DB)만 존재하면 DB 소유 기관의 수정·삭제 가능성을 완전히 배제하기 어렵습니다.

**PortTrust**는 터미널과 운송사가 **각자 독립된 노드·API 인스턴스·개인키 저장소·요청 추적 DB를 운영하며 동일한 원장을 검증·보관**하는 허가형 블록체인(Hyperledger Fabric) 기반 항만 화물 인수·인계 검증 시스템입니다. AI 챗봇이나 수요 예측 같은 부가 기능을 배제하고, **다기관 키 분리·보증과 업무 승인의 분리·승인 대상 데이터 동결·커밋 미확인 상태 처리·장애 복구 및 위변조 탐지**라는 분산원장 본연의 엔지니어링 역량을 증명하는 데 100% 집중합니다.

### 1.2 문제 정의

| 구분 | 기존 중앙 DB 단일 기관 운영 | 다기관 분산원장(PortTrust) |
| :--- | :--- | :--- |
| **신뢰 모델** | DB 소유 기관(예: 터미널)을 전적으로 신뢰해야 함 | 터미널·운송사 양측 Peer가 모든 쓰기 결과를 보증(Endorse)해야 커밋 가능 |
| **키·권한 격리** | 단일 서버/관리자가 모든 상태와 계정을 통제 가능 | 조직별 API 인스턴스·개인키 볼륨 분리 + 조직별 로그인 인증·서버 고정 매핑 + X.509 `role`/`hf.EnrollmentID` 검증 |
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
| **핵심 문제** | 단일 운영 주체의 배차 효율·상태 관리 자동화 | 복수 독립 기관 간 책임 이전의 무결성·기관 수준 부인방지 |
| **데이터 저장소** | 단일 관계형 DB (ACID 트랜잭션, CRUD) | Hyperledger Fabric 채널 원장 + CouchDB 3.4.2 월드스테이트 |
| **인증·키 구조** | 단일 서버 세션/JWT 기반 RBAC | **조직별 API·독립 개인키 볼륨 분리** + 조직별 로컬 로그인/고정 매핑 + Fabric CA X.509 `cid` 속성 검증 |
| **쓰기 검증** | API 서버 검증 후 즉시 DB 커밋 | `AND('TerminalOrgMSP.peer', 'CarrierOrgMSP.peer')` 양측 Peer 보증(기술 검증) + 양측 담당자 개별 업무 승인(비즈니스 합의) |
| **동시성 제어** | DB 행 잠금 / 유니크 제약조건 | Read/Write Set 버전 검증(`MVCC_READ_WRITE_CONFLICT`) + `requestId`/`requestFingerprint`/`txId` 멱등·미확인 상태 추적 |
| **이력·정정** | 감사 로그 테이블 또는 컬럼 덮어쓰기 | 핵심 필드·승인 내역 불변 + `getHistoryForKey('handover:{id}')` + 별도 분쟁(`dispute:*`)·정정(`correction:*`) 키 |
| **증빙 검증** | 파일 업로드 경로 DB 저장 | 조직별 쓰기 격리 Content-Addressed 저장 + 온체인 SHA-256 해시 일치 검증 |

---

## 2. 실제 항만 업무 시나리오 및 상태 머신 설계

### 2.1 정상 업무 흐름 (6단계) — **Peer 보증과 업무 승인의 명확한 분리**

> **핵심 개념 분리 (반드시 구분):**  
> - **Fabric 보증(Endorsement):** `AND('TerminalOrgMSP.peer', 'CarrierOrgMSP.peer')` 정책에 따라 **양측 조직의 Peer가 체인코드 실행 결과(Read/Write Set)가 결정론적이고 유효함을 암호학적으로 검증·서명**하는 기술 계층입니다.  
> - **업무 승인(Business Approval):** 터미널 운영자(`terminal_operator`)와 배정된 운송사 기사(`carrier_driver`)가 **화물·봉인·외관 상태 스냅샷(`payloadHash`)을 확인하고 책임 이전에 동의**하는 비즈니스 계층입니다.  
> - 따라서 체인코드 기본 보증 정책이 `AND`이면 **최초 반출 등록(`RegisterHandover`)을 포함한 모든 쓰기 트랜잭션에 양측 Peer 보증이 필요**합니다.

1. **터미널 반출 등록 (`TerminalOrg` API → 양측 Peer 보증):** 터미널 운영자가 ISO 6346 규칙을 통과한 컨테이너 번호, 배정 운송사(`assignedCarrierMsp`) 및 기사 식별자(`assignedDriverId`), 봉인번호, 파손 체크리스트(`terminalCheck`), 현장 증빙(오프체인 SHA-256 Content-Addressed 저장 후 해시 산출, `stage: "TERMINAL"`)을 등록합니다. 합의 취소된 이전 분쟁 건의 재등록인 경우 `supersedesHandoverId`를 연결합니다. 양측 Peer 보증 및 커밋 완료 시 `REGISTERED`가 됩니다.
2. **운송사 현장 확인 기록 (`CarrierOrg` API → 양측 Peer 보증):** 배정된 운송사 기사(`assignedCarrierMsp` 및 `assignedDriverId` 일치 필수)가 현장에서 실제 확인한 봉인번호(`observedSealNo`)·외관/도어 상태(`carrierCheck`)와 필요 시 인수 증빙(`stage: "CARRIER"`)을 기록합니다.
   - **봉인 일치 체인코드 직접 계산:** 클라이언트의 `sealMatched` 입력을 신뢰하지 않고, 체인코드가 `normalize(observedSealNo) === normalize(sealNo)`로 `sealMatched`를 직접 계산·저장합니다.
   - **정상 경로 (`REGISTERED` → `CARRIER_CHECKED`):** 체인코드 계산 `sealMatched === true`이고 **터미널 신고 외 신규·추가 파손이 없으며(`additionalDamage === false`)**, 터미널이 정상(`doorLockOk === true`)으로 신고한 도어 잠금에 이상이 없을 때(`terminalCheck.doorLockOk ? carrierCheck.doorLockOk === true : true`) 전이합니다. **터미널이 이미 기존 파손(`terminalCheck.exteriorDamage === true`)을 정직하게 신고했고 운송사도 이를 확인하며 추가 파손이 없는 경우(`additionalDamage === false`)에는 정상 인계가 가능합니다.** 승인 전(`CARRIER_CHECKED`)에는 확인 내용 보완·재기록이 가능하며, 이 단계를 거치기 전에는 터미널도 첫 승인을 할 수 없어 동결 교착을 원천 차단합니다.
   - **이상 발견 직행 분기 (`REGISTERED` → `DISPUTED`):** 현장 확인 시 **봉인 불일치(`normalize(observedSealNo) !== normalize(sealNo)`) 또는 미신고/추가 파손(`additionalDamage === true`) 또는 터미널 정상 신고 도어의 실제 불량(`terminalCheck.doorLockOk && !doorLockOk`)**을 발견하면 `CARRIER_CHECKED`를 거치지 않고 **`RaiseDispute`로 곧바로 `DISPUTED` 전이**(사유·증빙 해시·관찰 봉인번호를 별도 키 `dispute:{handoverId}:{seq}`에 저장)합니다.
3. **승인 대상 스냅샷 고정 및 양측 개별 승인:**
   - **첫 승인부터** 양측 모두 화면에서 검토한 `expectedPayloadHash`를 인자로 제출하며, 체인코드가 현재 월드스테이트의 `ApprovalSnapshot` 정규화 JSON SHA-256(`currentPayloadHash`)과 일치하는지 검증합니다(불일치 시 `409 PAYLOAD_HASH_MISMATCH`).
   - **첫 번째 업무 승인**이 `CARRIER_CHECKED` 상태에서 커밋되는 순간 **승인 대상 핵심 데이터(`containerNo`, `sealNo`, `assignedCarrierMsp`, `assignedDriverId`, `terminalCheck`, `carrierCheck`, `evidences`)는 `frozenPayloadHash`로 동결(freeze)**됩니다.
   - 한쪽만 승인한 상태는 `PARTIALLY_APPROVED`이며 완료가 아닙니다. 이미 승인한 기관의 중복 승인은 `409 ALREADY_APPROVED_BY_ORG`로 차단합니다.
   - **단순화된 취소·수정 정책:** 터미널의 단독 취소(`CANCELLED`)는 **`REGISTERED` 상태(운송사 확인 전)에서만 허용**됩니다. `CARRIER_CHECKED` 및 첫 승인(`PARTIALLY_APPROVED`) 이후에는 일방 취소를 차단(`409 CANCEL_NOT_ALLOWED_AFTER_CHECK`)하며, 수정·해제가 필요하면 이의 제기(`DISPUTED`) → 양측 합의 정정(`CORRECTION_PROPOSED` → `CORRECTION_ACCEPTED`/`CORRECTION_REJECTED`) 절차로만 처리합니다.
4. **양측 업무 승인 충족 및 원장 커밋:** 두 번째 담당자가 동일한 `expectedPayloadHash === stored.frozenPayloadHash`에 대해 업무 승인을 제출하고 양측 Peer 보증 + Orderer 커밋이 성공하면 `HANDED_OVER`로 전이됩니다.
5. **양측 동일 원장 조회 (`api-monitor` 읽기 전용):** 관제 대시보드에서 양측 Peer 각각에 고정된 독립 Gateway 연결로 `qscc`를 직접 호출해 **Peer 헬스(`UP`/`DOWN`)**와 **원장 정합성(`MATCHED`/`SYNCING`/`SYNC_STALLED`/`DIVERGED`/`UNAVAILABLE`)**, `txId`, `Endorsing MSPs`, `COMMIT_HASH`, 업무 승인 스냅샷 해시, 증빙 파일 SHA-256 검증 결과를 교차 확인합니다.
6. **이의 제기 및 2갈래 합의 기반 정정·해소:**
   - 사후 파손·봉인 이상·오입력 발견 시 `RaiseDispute`로 **별도 분쟁 키(`dispute:{handoverId}:{seq}`)**에 사유·분쟁 증빙(`stage: "DISPUTE"`)·관찰 봉인번호·제기자 정보를 기록하고, `handover:{handoverId}`는 직전 상태(`disputedFromStatus`)를 남기며 `DISPUTED`로 전이합니다. **원본 `handover:{handoverId}`의 핵심 업무 필드와 승인 내역(`approvals`, `frozenPayloadHash`)은 절대 수정·삭제하지 않습니다.**
   - 정정 제안(`ProposeCorrection`)은 별도 키(`correction:{handoverId}:{seq}`)로 생성하며, 중복 재시도 충돌을 막기 위해 **진행 중(`CORRECTION_PROPOSED`) 정정은 인계당 1건(`handover.activeCorrectionId`)으로 제한**합니다.
   - 상대 기관이 `ApproveCorrection`을 호출하면 **단일 트랜잭션 내에서** `correction`을 `CORRECTION_ACCEPTED`로 확정하고 `handover.status`를 아래 **2갈래 해소 규칙**에 따라 원자적으로 전이합니다(`activeCorrectionId = null`, `resolvedCorrectionId` 기록):
     1. **`CONFIRM_HANDOVER` (완료 유지·복귀):** `disputedFromStatus === "HANDED_OVER"`인 경우에만 허용. 합의 정정 기록을 첨부하며 `handover.status`를 `HANDED_OVER`로 복귀합니다.
     2. **`CANCEL_BY_AGREEMENT` (합의 취소 종결):** 완료 전 분쟁(`REGISTERED`, `CARRIER_CHECKED`, `PARTIALLY_APPROVED`) 및 무효화에 합의한 `HANDED_OVER` 건에 허용. `handover.status`를 `CANCELLED`로 종결하며, 재인계가 필요하면 새 `handoverId`로 `RegisterHandover(..., supersedesHandoverId)` 재등록합니다.

### 2.2 상태 머신 (State Transition Table)

> **원본 불변 범위 명확화:**  
> `handover:{handoverId}`의 **핵심 업무 필드(`containerNo`, `sealNo`, `assignedCarrierMsp`, `assignedDriverId`, `terminalCheck`, `carrierCheck`, `evidences`)와 `approvals`, `frozenPayloadHash`**는 첫 승인 동결 및 분쟁·정정 이후에도 절대 수정·삭제하지 않습니다. 단, 상태·연결 메타 필드(`status`, `disputedFromStatus`, `activeCorrectionId`, `resolvedCorrectionId`, `disputeSeq`, `correctionSeq`, `updatedTxProposalTime`)만 분쟁·정정 트랜잭션에서 원자적으로 갱신됩니다.

#### A. 인계 원장 상태 (`handover:{handoverId}`)
| 현재 상태 | 허용 이벤트 (체인코드 함수) | 호출 가능 주체 (MSP + `role` + 배정 검증) | 다음 상태 | 핵심 검증 및 동결 규칙 |
| :--- | :--- | :--- | :--- | :--- |
| *(없음)* | `RegisterHandover` | `TerminalOrgMSP` + `terminal_operator` | `REGISTERED` | ISO 6346 체크디지트 검증, `assignedCarrierMsp`/`assignedDriverId` 필수, 중복 키 거부. 선택적 `supersedesHandoverId`(기존 `CANCELLED` 건) 참조 허용 |
| `REGISTERED` / `CARRIER_CHECKED` | `RecordCarrierCheck` | `CarrierOrgMSP` + `carrier_driver` (**배정 기사 일치**) | `CARRIER_CHECKED` | **체인코드가 `sealMatched` 직접 계산.** `sealMatched === true`, `additionalDamage === false`, 터미널 정상 신고 도어 이상 없음 시 전이(기존 터미널 신고 파손 허용). 첫 승인 전 보완·재기록 허용. 불일치/이상 시 `409` 거부(`RaiseDispute` 유도) |
| `REGISTERED` | `RaiseDispute` *(현장 이상 직행)* | `CarrierOrgMSP` + `carrier_driver` (**배정 기사 일치**) | `DISPUTED` | 봉인 불일치·추가 파손·도어 이상 발견 시 직행. 사유·분쟁 증빙 해시 필수. **`dispute:{handoverId}:{seq}`에 저장**, `disputedFromStatus = "REGISTERED"` 기록 |
| `REGISTERED` | `ApproveByTerminal` / `ApproveByCarrier` | 모든 주체 | *(거부)* | **교착 방지 (`409 CARRIER_CHECK_REQUIRED`)**. 운송사 확인 완료 전 첫 승인 전면 차단 |
| `REGISTERED` | `CancelHandover` | `TerminalOrgMSP` + `terminal_operator` | `CANCELLED` | 취소 사유 필수. **운송사 현장 확인 전(`REGISTERED`)에만 단독 취소 허용** |
| `CARRIER_CHECKED` / `PARTIALLY_APPROVED` | `CancelHandover` | 모든 주체 | *(거부)* | **일방 취소 차단 (`409 CANCEL_NOT_ALLOWED_AFTER_CHECK`)**. `DISPUTED` → `CANCEL_BY_AGREEMENT` 합의로만 처리 |
| `CARRIER_CHECKED` | `ApproveByTerminal` | `TerminalOrgMSP` + `terminal_operator` | `PARTIALLY_APPROVED` | **`expectedPayloadHash === currentPayloadHash` 검증 필수** → `frozenPayloadHash` **동결(`payloadFrozen=true`)** 및 터미널 승인 기록 |
| `CARRIER_CHECKED` | `ApproveByCarrier` | `CarrierOrgMSP` + `carrier_driver` (**배정 기사 일치**) | `PARTIALLY_APPROVED` | **`expectedPayloadHash === currentPayloadHash` 검증 필수** → `frozenPayloadHash` **동결(`payloadFrozen=true`)** 및 운송사 승인 기록 |
| `PARTIALLY_APPROVED` | `RecordCarrierCheck` / 핵심 데이터 변경 | 모든 주체 | *(거부)* | **동결 위반 (`409 PAYLOAD_FROZEN`)**. 승인 대상 데이터 직접 수정 전면 차단 |
| `PARTIALLY_APPROVED` | 기승인 기관의 `ApproveBy*` 재호출 | 이미 승인한 조직 | *(거부)* | **중복 승인 차단 (`409 ALREADY_APPROVED_BY_ORG`)** |
| `PARTIALLY_APPROVED` | `ApproveByCarrier` *(터미널 기승인 시)* | `CarrierOrgMSP` + `carrier_driver` (**배정 기사 일치**) | `HANDED_OVER` | 제출된 `expectedPayloadHash === stored.frozenPayloadHash` 완전 일치 필수 |
| `PARTIALLY_APPROVED` | `ApproveByTerminal` *(운송사 기승인 시)* | `TerminalOrgMSP` + `terminal_operator` | `HANDED_OVER` | 제출된 `expectedPayloadHash === stored.frozenPayloadHash` 완전 일치 필수 |
| `CARRIER_CHECKED` / `PARTIALLY_APPROVED` / `HANDED_OVER` | `RaiseDispute` | `TerminalOrgMSP`(`terminal_operator`) 또는 `CarrierOrgMSP`(`carrier_driver` **배정 기사 일치**) | `DISPUTED` | 사유·증빙 해시 필수. **`dispute:{handoverId}:{seq}`에 저장**, `disputedFromStatus` 기록. **핵심 필드·승인 기록·`frozenPayloadHash` 불변 유지** |
| `DISPUTED` | `RaiseDispute` | 모든 주체 | *(거부)* | **중복 분쟁 차단 (`409 ALREADY_DISPUTED`)** |
| `DISPUTED` | `ApproveCorrection` (`CONFIRM_HANDOVER`) | 제안 기관의 반대 MSP (`CarrierOrgMSP`는 **배정 기사 일치**) | `HANDED_OVER` | **`disputedFromStatus === "HANDED_OVER"`일 때만 허용.** 단일 거래에서 `correction` 확정 + `handover.status` 복귀 + `activeCorrectionId = null` |
| `DISPUTED` | `ApproveCorrection` (`CANCEL_BY_AGREEMENT`) | 제안 기관의 반대 MSP (`CarrierOrgMSP`는 **배정 기사 일치**) | `CANCELLED` | 모든 `disputedFromStatus`에서 허용. 단일 거래에서 `correction` 확정 + `handover.status = CANCELLED` 종결 + `activeCorrectionId = null` |
| `CANCELLED` | *(모든 쓰기 호출)* | 모든 주체 | *(거부)* | 종결 상태. 신규 `handoverId`(`supersedesHandoverId` 참조)로 재등록만 가능 |
| *(모든 상태)* | `auditor`의 쓰기 호출 | `role=auditor` | *(거부)* | 읽기 전용 계정. `403 Forbidden` 반환 |

#### B. 불변 정정 제안·합의 상태 (별도 키 `correction:{handoverId}:{seq}`)
| 현재 상태 | 허용 이벤트 (체인코드 함수) | 호출 가능 주체 | 다음 상태 | 효력 및 원본 관계 |
| :--- | :--- | :--- | :--- | :--- |
| *(없음)* | `ProposeCorrection` | `TerminalOrgMSP`(`terminal_operator`) 또는 `CarrierOrgMSP`(`carrier_driver` **배정 기사 일치**) *(대상 상태: `DISPUTED`, `activeCorrectionId === null`)* | `CORRECTION_PROPOSED` | 단독 제안만으로는 정정 효력 없음. `resolutionType` 필수(`CONFIRM_HANDOVER`는 `disputedFromStatus === "HANDED_OVER"`일 때만 허용). 단일 거래에서 `handover.correctionSeq += 1` 및 `handover.activeCorrectionId` 설정(인계당 진행 중 정정 1건 제한) |
| `CORRECTION_PROPOSED` | `ApproveCorrection` | 제안 기관의 **반대 MSP** 담당자 (`CarrierOrgMSP`는 **배정 기사 일치**) | `CORRECTION_ACCEPTED` | 제안 기관 자기 수락은 **`403 Forbidden`** 차단. 양측 승인 완료 시 **단일 거래에서** 정정 확정 + `handover.status` 전이(`HANDED_OVER` 또는 `CANCELLED`) + `resolvedCorrectionId` 기록 + `activeCorrectionId = null`. 핵심 필드·승인 내역 불변 유지 |
| `CORRECTION_PROPOSED` | `RejectCorrection` | 제안 기관의 **반대 MSP** 담당자 (`CarrierOrgMSP`는 **배정 기사 일치**) | `CORRECTION_REJECTED` | 반려 사유·서명 보존, 단일 거래에서 `handover.activeCorrectionId = null` 해제(`handover.status`는 `DISPUTED` 유지, 이후 새 `seq`로 재제안 가능) |

### 2.3 핵심 데이터 필드 명세

#### A. 인계 자산 (`HandoverAsset`, key: `handover:{handoverId}`)
| 필드명 | 타입 | 구분 | 필수 | 검증 규칙 및 설명 |
| :--- | :--- | :---: | :---: | :--- |
| `docType` | string | 메타 | O | `"handover"` 고정 (CouchDB 리치 쿼리용) |
| `handoverId` | string | 핵심 | O | 예: `HDV-20261228-0001` |
| `supersedesHandoverId` | string \| null | 메타 | O | 합의 취소된 이전 분쟁 건 재등록 시 원본 ID 참조 (신규 건은 `null`) |
| `containerNo` | string | **핵심(동결)** | O | **ISO 6346** 정규식(`^[A-Z]{3}[UJZ]\d{7}$`) 및 체크디지트 계산 통과 필수 |
| `sealNo` | string | **핵심(동결)** | O | 터미널 반출 봉인번호 (정규화 `trim().toUpperCase()`, 영숫자 6–20자, 예: `SL2026BUS001`) |
| `assignedCarrierMsp` | string | **핵심(동결)** | O | 인수 권한 운송사 MSP (예: `"CarrierOrgMSP"`) |
| `assignedDriverId` | string | **핵심(동결)** | O | 인수 권한 CA `hf.EnrollmentID` (예: `"carrier_drv_01"`, 타 기사 접근 차단) |
| `status` | enum | 상태메타 | O | `REGISTERED` \| `CARRIER_CHECKED` \| `PARTIALLY_APPROVED` \| `HANDED_OVER` \| `DISPUTED` \| `CANCELLED` |
| `disputedFromStatus` | enum \| null | 상태메타 | O | `RaiseDispute` 직전의 `status` 기록 (`CONFIRM_HANDOVER` 허용 여부 판별용, 미분쟁 시 `null`) |
| `activeCorrectionId` | string \| null | 상태메타 | O | 진행 중(`CORRECTION_PROPOSED`) 정정 ID (인계당 1건 MVCC 원자 제한용, 없으면 `null`) |
| `resolvedCorrectionId` | string \| null | 상태메타 | O | 최종 수락(`CORRECTION_ACCEPTED`)된 정정 ID (없으면 `null`) |
| `disputeSeq` | number | 상태메타 | O | 분쟁 순번 카운터 (초기값 `0`, `RaiseDispute` 시 동일 거래에서 +1 증가) |
| `correctionSeq` | number | 상태메타 | O | 정정 순번 카운터 (초기값 `0`, `ProposeCorrection` 시 동일 거래에서 +1 증가) |
| `payloadFrozen` | boolean | **동결메타** | O | 첫 업무 승인 시 `true` 전환 (이후 핵심 필드 수정 전면 차단) |
| `frozenPayloadHash` | string \| null | **동결메타** | O | 동결 시점 `ApprovalSnapshot` 정규화 JSON의 SHA-256 해시 (소문자 64-hex) |
| `cancelReason` | string \| null | 상태메타 | O | `CANCELLED` 전이 시 기록 (미취소 시 `null`) |
| `terminalCheck` | object | **핵심(동결)** | O | `{ exteriorDamage: boolean, doorLockOk: boolean, sealIntact: boolean, floorClean: boolean, notes: string, reportedAt: string \| null }` |
| `carrierCheck` | object \| null | **핵심(동결)** | O | `{ observedSealNo: string, sealMatched: boolean (체인코드 계산), exteriorDamage: boolean, additionalDamage: boolean, doorLockOk: boolean, notes: string, checkedByDriverId: string, reportedAt: string \| null }` |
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
- **`DisputeRecord` (key: `dispute:{handoverId}:{seq}`):** `{ docType: "dispute", disputeId, refHandoverId, seq, raisedFromStatus, reason, observedSealNo: string | null, evidences: EvidenceMeta[], raisedBy: { orgMsp, enrollmentId, certSubject, role, txId, txProposalTime } }`
- **`CorrectionRecord` (key: `correction:{handoverId}:{seq}`):** `{ docType: "correction", correctionId, refHandoverId, seq, resolutionType: "CONFIRM_HANDOVER" | "CANCEL_BY_AGREEMENT", status: "CORRECTION_PROPOSED" | "CORRECTION_ACCEPTED" | "CORRECTION_REJECTED", reason, proposedChanges, evidenceHash: string | null, proposedBy: { orgMsp, enrollmentId, certSubject, txId, txProposalTime }, counterPartyDecision: { orgMsp, enrollmentId, certSubject, decision, reason, txId, txProposalTime } | null }`

#### C. `payloadHash` 정규화(Canonicalization) 규약
승인 시 제출하는 `expectedPayloadHash`가 체인코드·API·프론트·테스트 전 계층에서 100% 일치하도록 아래 규칙을 고정하고 `shared/src/payloadHash.ts` 공용 모듈과 골든 테스트 벡터를 공유합니다.
1. **해시 대상 스냅샷(`ApprovalSnapshot`):**
   - 포함 필드: `containerNo`, `sealNo`, `assignedCarrierMsp`, `assignedDriverId`, `terminalCheck`, `carrierCheck`, `evidences`.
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
- **관제 요청 집계 경로:** `api-monitor`는 SQLite 볼륨을 공유하지 않고, 내부 Docker 네트워크에서 각 조직 API의 읽기 전용 엔드포인트(`GET /internal/requests`, `GET /internal/requests/:requestId`, 내부 서비스 토큰 인증, 개인키·서명 원문 제외 메타데이터만 반환)를 호출해 요청 상태를 집계합니다. 어느 한 조직 API가 다운되어도 다른 조직 API 결과 및 온체인 Peer 관제는 독립 동작(graceful degradation)합니다.

### 3.2 조직 구성 및 로컬 테스트 네트워크 vs 실운영 HA 차이
- **로컬 검증 구성 (`fabric-samples/test-network` 커밋 `5789681` 기반 커스텀, Stage 0a→0b 2단계 전환):**
  - Peer 조직 2개: `TerminalOrgMSP` (`peer0.terminal`), `CarrierOrgMSP` (`peer0.carrier`)
  - Ordering 조직 1개: `OrdererOrgMSP` (단일 노드 Raft Orderer)
  - 인증기관: Fabric CA **`1.5.22`** (`-ca` 옵션, 조직별 루트 CA로 X.509 인증서·`:ecert` 속성 발급)
  - 상태 DB: CouchDB **`3.4.2`** (`-s couchdb` 옵션, JSON 리치 쿼리 및 분리 인덱스 지원)
- **로컬 환경 한계 vs 실운영 HA 비교:**

| 항목 | 로컬 포트폴리오 환경 (`test-network` 커스텀) | 실운영(Production) 목표 구조 |
| :--- | :--- | :--- |
| **Orderer 합의** | 단일 노드 Raft (SPOF 존재) | 3–5노드 다중 Raft 또는 Fabric v3.x BFT Ordering |
| **조직별 Peer 수** | 각 조직 1 Peer (`peer0`) | 조직당 최소 2 Peer (Endorser/Committer 이중화) |
| **TLS CA 분리** | 루트 CA가 TLS 인증서 겸용 발급 | 조직별 Enrollment CA와 TLS CA 분리 운영 |
| **개인키·서명 관리** | 조직 API 컨테이너별 격리 볼륨(`:ro`) 수탁 서명 | HSM / HashiCorp Vault / KMS + 클라이언트 직접 서명 |
| **오프체인 저장소** | 조직별 쓰기 격리 로컬 볼륨 Content-Addressed 디렉터리 | Object Storage (S3/MinIO) + Object Lock (WORM) |

### 3.3 Endorsement Policy, 가용성 트레이드오프 및 SBE 확장 계획
- **MVP 채택 정책 (체인코드/채널 전역):**  
  `AND('TerminalOrgMSP.peer', 'CarrierOrgMSP.peer')`
  - **정확한 의미:** `RegisterHandover`, `RecordCarrierCheck`, `ApproveByTerminal`, `ApproveByCarrier`, `CancelHandover`, `RaiseDispute`, `ProposeCorrection`, `ApproveCorrection`, `RejectCorrection` 등 **모든 쓰기 트랜잭션의 실행 결과를 양측 Peer가 각각 시뮬레이션해 검증·서명**해야 블록에 유효 커밋됩니다.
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
| `TerminalOrgMSP` | `term_op_01` | `terminal_operator` | `api-terminal` | 반출 등록, 터미널 승인, `REGISTERED` 단독 취소, 이의 제기, 정정 제안·상대방 제안 승인/반려 |
| `CarrierOrgMSP` | `carrier_drv_01` | `carrier_driver` | `api-carrier` | **배정 건 한정** 확인 기록·운송사 승인·이의 제기·정정 제안·상대방 제안 승인/반려 |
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

### 3.6 커밋 타임아웃·중복 요청 처리·재시작 복구 (`@hyperledger/fabric-gateway` `1.13.0`)
**응답 타임아웃이나 연결 유실은 거래 실패를 의미하지 않습니다.** 보증 단계 확정 실패, `submit()` 미확인(`UNKNOWN`), `getStatus()` 대기(`PENDING`)를 1:1로 명확히 분리하고, 결과 미확인 상태에서 절대 자동 재제출하지 않습니다.

- **SQLite 요청 추적 테이블 (`terminal-tx.db`, `carrier-tx.db`):**
  - 컬럼: `requestId TEXT PRIMARY KEY`, `requestFingerprint TEXT NOT NULL` (메서드·경로·정규화 요청 바디 SHA-256), `txId TEXT`, `status TEXT NOT NULL`, `validationCode INTEGER`, `resultJson TEXT`, `errorCode TEXT`, `createdAt TEXT`, `updatedAt TEXT`.
  - 동시 도착 보호: `BEGIN IMMEDIATE` 트랜잭션 + `INSERT OR IGNORE`로 `requestId`를 원자적 선점합니다. 이미 존재하는 `requestId`의 `requestFingerprint`가 다르면 **`409 IDEMPOTENCY_KEY_CONFLICT`**를 반환하고, 동일하면 기존 상태·결과를 그대로 반환합니다.

```text
[인증된 요청 + requestId (Idempotency Key)]
        |
        v
0. SQLite BEGIN IMMEDIATE + requestId 조회/선점:
   -> 기존 requestId 존재 & fingerprint 불일치 -> HTTP 409 IDEMPOTENCY_KEY_CONFLICT
   -> 기존 requestId 존재 & fingerprint 일치   -> 새 거래 미제출, 기존 상태/결과 즉시 반환
   -> 신규 requestId -> { requestId, requestFingerprint, status: "INIT", txId: null } 선저장
        |
        v
1. proposal = contract.newProposal(fn, { arguments })
   txId = proposal.getTransactionId()   // 제출 전 txId 즉시 확보
   -> endorsedTx = await proposal.endorse()
        |--- [실패] 보증 단계 확정 실패 (Peer 다운 503, RBAC 403, 동결/해시/상태 409 등)
        |           -> { status: "FAILED_ENDORSEMENT", txId, errorCode } 저장
        |           -> 안전하게 에러 응답 (400/403/409/503)
        v
2. submit() 호출 직전 영구 저장 (CRITICAL):
   -> { status: "SUBMITTING", txId } 갱신  // 크래시/타임아웃 시에도 txId 보존
        |
        v
3. submitted = await endorsedTx.submit()
        |--- [submit 자체 타임아웃/연결 유실: Orderer 도달 여부 불명]
        |           -> 절대 자동 재제출 금지!
        |           -> { status: "UNKNOWN" } 저장 후 HTTP 202 { requestId, txId, status: "UNKNOWN" }
        v
4. commitStatus = await submitted.getStatus()
        |--- [성공: code === 0 (VALID)]                        -> "COMMITTED" (HTTP 200)
        |--- [검증 실패: code === 11 (MVCC_READ_WRITE_CONFLICT)] -> "INVALID_MVCC" (HTTP 409)
        |--- [검증 실패: code === 10 (ENDORSEMENT_POLICY_FAILURE)] -> "INVALID_ENDORSEMENT_POLICY" (HTTP 422)
        |--- [기타 커밋 검증 실패]                              -> "INVALID_OTHER" (HTTP 422)
        |--- [getStatus 타임아웃/연결 유실: Orderer 수락 완료·커밋 대기]
                    -> 절대 자동 재제출 금지!
                    -> { status: "PENDING" } 저장 후 HTTP 202 { requestId, txId, status: "PENDING" }
```

- **컨테이너 재시작 복구 및 `UNKNOWN` 종료 규칙 (TTL 폴링 + 수동 재확인):**
  - 기동 시 SQLite에서 **`INIT`, `SUBMITTING`, `PENDING`, `UNKNOWN`** 4개 비종결 상태를 모두 조회합니다:
    - **`INIT` (`txId === null`):** `submit()` 호출 전 중단이 확정적이므로 즉시 **`FAILED_INTERRUPTED`**로 종결합니다(새 요청 재시도 가능).
    - **`SUBMITTING` / `PENDING` / `UNKNOWN` (`txId !== null`):** 절대 자동 재제출하지 않고 백그라운드 리콘실러가 유한 TTL(`TX_RECONCILE_TIMEOUT_SEC`, 기본 180초, 2s→5s→10s 백오프) 동안 `qscc.GetTransactionByID(channel, txId)`를 폴링합니다.
    - 원장에서 발견되면 `validationCode`에 따라 `COMMITTED` / `INVALID_MVCC` / `INVALID_ENDORSEMENT_POLICY` / `INVALID_OTHER`로 최종 확정합니다.
    - TTL 초과까지 원장에 미출현하면 **`UNKNOWN_EXPIRED`**로 종결하고 자동 폴링을 중단합니다.
    - **만료 후 늦은 커밋 보정:** 이후 수동 재조회(`GET /api/requests/:requestId?reconcile=true`) 등에서 해당 `txId`가 원장에서 늦게 발견되면 `UNKNOWN_EXPIRED` 상태를 실제 원장 결과(`COMMITTED` / `INVALID_*`)로 바로잡습니다.
    - **새 `requestId` 재시도 시 정정 중복 방지:** 진행 중 정정은 `handover.activeCorrectionId`로 인계당 1건으로 제한되므로 늦은 커밋과 재시도가 겹쳐도 중복 정정이 커밋되지 않습니다.

- **에러 코드 매핑 요약:**
  - 미인증 요청 → **HTTP `401 Unauthorized`**
  - 체인코드 권한 거부 (`WRONG_MSP`, `UNAUTHORIZED_ROLE`, `UNASSIGNED_DRIVER`, 자기 정정 수락) → **HTTP `403 Forbidden`**
  - `MVCC_READ_WRITE_CONFLICT` (Code `11`) → **HTTP `409 Conflict`** (`status: "INVALID_MVCC"`)
  - 도메인·동결·멱등 충돌 (`PAYLOAD_FROZEN`, `CARRIER_CHECK_REQUIRED`, `PAYLOAD_HASH_MISMATCH`, `CANCEL_NOT_ALLOWED_AFTER_CHECK`, `ALREADY_APPROVED_BY_ORG`, `ALREADY_DISPUTED`, `ACTIVE_CORRECTION_EXISTS`, `SEAL_MISMATCH_USE_DISPUTE`, `IDEMPOTENCY_KEY_CONFLICT`) → **HTTP `409 Conflict`**
  - 커밋 검증 단계 `ENDORSEMENT_POLICY_FAILURE` (Code `10`) 및 기타 커밋 검증 실패 → **HTTP `422 Unprocessable Entity`** (`status: "INVALID_ENDORSEMENT_POLICY"` / `"INVALID_OTHER"`)
  - 보증 단계 Peer 연결 불가·보증 수집 실패 (`FAILED_ENDORSEMENT`, 원장 미커밋) → **HTTP `503 Service Unavailable`**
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
- **동시성 및 결정론적 주의사항:**
  - Fabric은 CouchDB 리치 쿼리에서 반환된 키는 ReadSet에 넣지만 신규 삽입(phantom)을 감지하지 못하므로, **리치 쿼리 결과 건수로 `seq`를 계산하거나 진행 중 정정 존재 여부를 검사하는 것을 금지**합니다. `disputeSeq`, `correctionSeq`, `activeCorrectionId`는 모두 `handover:{handoverId}`에서 읽고 동일 거래에서 갱신하여 MVCC로 원자적 충돌을 감지합니다.
  - 체인코드 내 `new Date()`, `Math.random()`, 외부 HTTP 호출 **전면 금지**.

### 3.7.1 `api-monitor`의 독립 Gateway `qscc` 직접 호출 및 `COMMIT_HASH` 교차 비교
- **독립 Gateway 2기 및 타 조직 우회(Failover) 차단:**
  - Fabric Gateway `Evaluate`는 `targetOrganizations`가 비어 있으면 채널의 모든 조직 Peer를 단일 후보 그룹에 넣어 오류 시 타 조직 Peer로 자동 우회(Failover)합니다. 이를 방치하면 한쪽 Peer 장애 시 반대쪽 Peer 응답을 두 번 비교해 거짓 `MATCHED`가 발생할 수 있습니다.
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
1. **터미널 포털 (`/terminal` → `api-terminal`):** 로컬 로그인, 반출 등록(ISO 6346 체크디지트·합의 취소 건 재등록 `supersedesHandoverId`), 증빙 업로드, 터미널 업무 승인, `REGISTERED` 취소(`CANCELLED`), 이의 제기, 정정 제안·상대방 제안 승인/반려, 자사 요청 추적.
2. **운송사 포털 (`/carrier` → `api-carrier`):** 로컬 로그인(시연용 실제 로그인 API 호출 계정 전환기 포함: `carrier_drv_01` ↔ `carrier_drv_02` `403` 차단 시연), 배정 건 조회, `carrierCheck`(`observedSealNo`, `additionalDamage` 등) 입력 및 증빙 추가, 이상 발견 시 `DISPUTED` 직행, 운송사 업무 승인, 이의 제기, 정정 제안·상대방 제안 승인/반려, 자사 요청 추적.
3. **관제·감사 대시보드 (`/monitor` → `api-monitor`, 읽기 전용):**
   - **2축 관제 배지:** Peer 헬스(`peer0.terminal: UP/DOWN`, `peer0.carrier: UP/DOWN`) + 원장 정합성(`MATCHED` / `SYNCING` / `SYNC_STALLED` / `DIVERGED` / `UNAVAILABLE`)
   - **이중 계층 표시:** 기술 검증(`Endorsing MSPs`, `Tx ID`, `Block Number`, `Validation Code`, `COMMIT_HASH`)과 업무 승인(`Terminal` / `Carrier` 서명·`approvedPayloadHash`) 분리 표시
   - **시각 분리 표기:** `txProposalTime` (거래 제안 시각) vs `reportedAt` (현장 신고 시각)
   - **타임라인 병합 표시:** `getHistoryForKey` + `GetDisputesByHandover` + `GetCorrectionsByHandover`
   - **증빙 무결성 검증 버튼:** `VERIFIED` / `MISMATCH` / `MISSING` 3상태 구분 표시
   - **통합 요청 추적 패널:** 양 조직 API의 `/internal/requests` 집계 표시(`INIT`, `SUBMITTING`, `COMMITTED`, `FAILED_ENDORSEMENT`, `FAILED_INTERRUPTED`, `PENDING`, `UNKNOWN`, `UNKNOWN_EXPIRED`, `INVALID_MVCC`, `INVALID_ENDORSEMENT_POLICY`, `INVALID_OTHER`) + 수동 원장 재확인 버튼(단일 API 장애 시 graceful degradation)

---

## 4. 필수 검증 시나리오 7종 (결정론적 재현 및 증명)

| # | 검증 시나리오 | 구현·재현 방식 | 기대 결과 | 자동화 증명 산출물 |
| :---: | :--- | :--- | :--- | :--- |
| **1** | **단일 기관 승인 시 인계 완료 불가 + Peer 보증 분리** | (a) 터미널만 업무 승인 후 상태 확인 (b) 단일 Peer만으로 `RegisterHandover` 강제 제출 (`peer chaincode invoke --peerAddresses peer0.terminal:7051` 또는 Gateway `endorsingOrganizations: ['TerminalOrgMSP']`) | (a) `PARTIALLY_APPROVED` 유지 (b) Orderer 제출 후 커밋 검증 단계 **`ENDORSEMENT_POLICY_FAILURE`(Validation Code 10)**로 커밋 거부 (`HTTP 422`) | Jest 통합 테스트 + 단일 Peer `--peerAddresses` / Gateway `ENDORSEMENT_POLICY_FAILURE` 로그 캡처 |
| **2** | **인증·권한·동결·교착·기존 파손 허용·일방 취소 차단 및 이상 직행 분기** | 미인증(`401`), `auditor` 쓰기, `CarrierOrg` 등록, 미배정 기사(`carrier_drv_02`) 확인/승인/분쟁/정정, `carrierCheck` 전 첫 승인, `sealMatched` 위조 입력, 기존 터미널 신고 파손(`additionalDamage=false`) 정상 전이, 불일치 `expectedPayloadHash` 승인, 기승인 기관 중복 승인, `CARRIER_CHECKED` 이후 단독 취소, 이상 시 `REGISTERED`→`DISPUTED` 직행(`dispute:*` 저장), `DISPUTED` 중복 제기 | 미인증 `401`, 권한 위반 `403`, 상태/동결/해시/중복 위반 `409` (`CARRIER_CHECK_REQUIRED`, `PAYLOAD_HASH_MISMATCH`, `PAYLOAD_FROZEN`, `ALREADY_APPROVED_BY_ORG`, `CANCEL_NOT_ALLOWED_AFTER_CHECK`, `ALREADY_DISPUTED`, `SEAL_MISMATCH_USE_DISPUTE`), 기존 파손 정상 인계 성공 및 이상 직행 시 `dispute:*` 생성 + `DISPUTED` 전이 | 12+ 인증/권한/상태 조합 API 통합 테스트 통과 로그 |
| **3** | **결정론적 MVCC 충돌 재현** | 단순 `Promise.all` 대신 **`newProposal()` → `endorse()`를 양쪽 거래 모두 완료한 뒤 배리어(barrier) 대기 후 거의 동시에 `submit()`** 실행 | 두 거래가 동일 월드스테이트 버전을 읽고 보증 완료된 상태에서 제출되어 **1건 `COMMITTED`(200), 1건 `MVCC_READ_WRITE_CONFLICT`(Code 11, 409)** 결정론적 재현 | `tests/e2e/mvcc-barrier.test.ts` 실행 결과 JSON + 원장 히스토리 1회 전이 확인 |
| **4** | **증빙 무결성 3상태 검증 및 변조 파일 덮어쓰기 차단** | (a) 원본 검증 (b) 1바이트 추가 후 재검증 (c) 변조 상태 파일에 동일 원본 재업로드 시도 (d) 파일 삭제/이동 후 재검증 (e) 정상 동일 파일 재업로드 시 Write-Once 확인 | (a) `VERIFIED` (b) `MISMATCH` (c) 덮어쓰기 차단 + **`EVIDENCE_CORRUPTED_ON_DISK`** 경보 (d) `MISSING` (e) 기존 파일 유지 | 증빙 무결성 자동화 테스트 로그 |
| **5** | **Peer 중단 오표시 방지·타임아웃 분리·재시작 복구·동기화** | (a) `docker stop peer0.carrier` 후 신규 등록/승인 요청 (b) `submit()` 타임아웃(`UNKNOWN`) 및 `getStatus()` 타임아웃(`PENDING`) 모의 + 동일 `requestId`(동일/상이 fingerprint) 재요청 (c) 컨테이너 재시작(`INIT`→`FAILED_INTERRUPTED`, `PENDING`/`UNKNOWN` TTL 폴링→`UNKNOWN_EXPIRED` 및 늦은 커밋 보정) (d) `docker start peer0.carrier` 후 복구 | (a) 보증 단계 확정 실패 **`503`** (`FAILED_ENDORSEMENT`, 완료 오표시 금지) + 관제 `peer0.carrier: DOWN`, 원장 `UNAVAILABLE` (b) `202` 반환, 동일 fingerprint 재제출 차단·상이 fingerprint `409 IDEMPOTENCY_KEY_CONFLICT` (c) 자동 재제출 없이 복구·만료·보정 확인 (d) 복구 직후 `SYNCING` → 높이 일치 후 `MATCHED` | 장애 주입·재시작 복구 스크립트 로그 + 블록 높이 시계열 |
| **6** | **양측 Peer 독립 Gateway `qscc` + `COMMIT_HASH` 비교 및 `DIVERGED`/`SYNC_STALLED` 판정** | (a) 실제 네트워크에서 `api-monitor`가 2개 독립 Gateway(`endorsingOrganizations` 고정)로 양측 `qscc.GetChainInfo`·`GetBlockByNumber`(`COMMIT_HASH` 포함) 호출 (b) `peer0.carrier` 중지 시 우회 없이 `DOWN`/`UNAVAILABLE` 확인 (c) `qscc` 모의 응답 단위 테스트로 `DIVERGED`(동일 높이 및 공통 최소 높이 불일치)와 `SYNC_STALLED` 검증 | (a) 정상 시 `MATCHED` (b) 거짓 `MATCHED` 없이 `DOWN`/`UNAVAILABLE` (c) 모의 테스트에서 `DIVERGED`·`SYNC_STALLED` 정확 판정 | `scripts/verify-ledger-sync.ts` 출력 + `tests/unit/monitor-sync.test.ts` 통과 로그 + 대시보드 스냅샷 |
| **7** | **정정 제안 단독 효력 차단·1건 제한·2갈래 합의 해소 및 핵심 필드 불변 검증** | `DISPUTED` 건에 대해 `TerminalOrg`가 `ProposeCorrection` 호출 후 (a) 진행 중 상태에서 중복 `ProposeCorrection` 시도 (b) `TerminalOrg` 자기 수락 및 `carrier_drv_02` 미배정 승인 시도 (c) 배정 기사 `carrier_drv_01`이 `ApproveCorrection` 호출(`CONFIRM_HANDOVER` 및 `CANCEL_BY_AGREEMENT` + `supersedesHandoverId` 재등록 각각 검증) | (a) `409 ACTIVE_CORRECTION_EXISTS` 차단 (b) `403 Forbidden` 차단, `CORRECTION_PROPOSED` 유지 (c) 단일 거래로 `CORRECTION_ACCEPTED` 확정 + `handover.status` 전이(`HANDED_OVER` 또는 `CANCELLED`), 원본 핵심 필드·`approvals`·`frozenPayloadHash` 100% 불변 유지 | `tests/e2e/correction-approval.test.ts` 통과 로그 + 원본/분쟁/정정 키 조회 비교 |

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
- **포트 점검:** `7050`(Orderer), `7051`/`9051`(Peers), `5984`/`7984`(CouchDB), `7054`/`8054`/`9054`(CA), `4001`/`4002`/`4003`(분리 API 3기).

### 5.2 정확한 버전 고정표 (**Compose 파일 내 `:latest` 태그 사용 전면 금지**)

| 컴포넌트 | 고정 버전 (와일드카드·`:latest` 금지) | Stage 0 검증 및 고정 근거 |
| :--- | :--- | :--- |
| **Hyperledger Fabric 바이너리 & Docker 이미지** | **`2.5.17`** (`fabric-peer:2.5.17`, `fabric-orderer:2.5.17`) | `install-fabric.sh -f 2.5.17 -c 1.5.22`; Docker Engine 29+ 수정 포함(`v2.5.15+`), Ubuntu 24.04 기반 |
| **Hyperledger Fabric CA 이미지/바이너리** | **`1.5.22`** (`fabric-ca:1.5.22`) | `install-fabric.sh` 기본값이 `1.5.15`이므로 `-c 1.5.22` 명시 필수. `1.5.23+`는 DB 스키마 레벨 2 업그레이드(롤백 불가)·ML-DSA 변경으로 본 프로젝트 불필요 |
| **`fabric-samples`** | **커밋 SHA `5789681b4f4d24e58fa40f19a69f5496892374b6`** | `fabric-samples` 최신 태그가 `v2.4.9`뿐이므로 커밋 SHA 고정 필수; 커스텀 Compose에서 `:latest` 제거 |
| **CouchDB Docker 이미지** | **`couchdb:3.4.2`** | Fabric `2.5.17` 릴리스 노트 공식 테스트 버전 및 `compose-couch.yaml` 기준 |
| **Node.js 런타임** | **`>=22.12.0` (Node 22 LTS 고정)** | `@hyperledger/fabric-gateway` `1.13.0`의 `engines.node: ">=22.12.0"` 요구사항 충족 |
| **`@hyperledger/fabric-gateway`** | **`1.13.0`** (`--save-exact`) | `package-lock.json` 커밋 |
| **`@hyperledger/fabric-protos`** | **`0.3.x` 정확한 패치 버전 고정** | `qscc` 응답(`BlockchainInfo`, `Block`, `ProcessedTransaction`) 디코딩용, `package-lock.json` 잠금 |
| **`fabric-contract-api` / `fabric-shim` / `fabric-nodeenv`** | **`2.5.8`** (`fabric-nodeenv:2.5.8`, `node:22-alpine`) | TS 체인코드 런타임 및 `ClientIdentity` (`hf.EnrollmentID`, `role:ecert`) 실측 |
| **SQLite 드라이버 (`better-sqlite3` 등)** | **정확한 버전 고정 (`--save-exact`)** | Stage 2에서 `package-lock.json` 잠금 (`BEGIN IMMEDIATE` 지원) |

> **Stage 0 최우선 관문 (Gate 0a → Gate 0b 2단계 분할):**  
> - **Gate 0a (환경·호환성 검증):** 표준 `fabric-samples/test-network` (`5789681`, `Org1MSP`/`Org2MSP`) + 고정 이미지(`2.5.17`/`1.5.22`/`3.4.2`)로 네트워크 기동 후 **최소 체인코드 쓰기 거래 1건 보증 → 커밋 → 양측 Peer 조회 성공** 확인.  
> - **Gate 0b (커스텀 네트워크 전환):** `TerminalOrgMSP`/`CarrierOrgMSP`/`porttrust-channel` 커스텀 네트워크(조직명 치환 + Fabric CA `:ecert` 속성 계정 등록 + CouchDB 3.4.2 + `:latest` 제거) 전환 후 동일 관문 및 `qscc` `COMMIT_HASH` 조회 성공 확인.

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

### 6.1 단계별 일정 (총 36–48시간 / 약 9–11일)
| 단계 | 작업 내용 | 예상 소요 | 핵심 산출물 |
| :---: | :--- | :---: | :--- |
| **Stage 0a** | WSL2·Docker 메모리, 고정 버전(`2.5.17`/`1.5.22`/`3.4.2`/`1.13.0`/`2.5.8`)·`fabric-samples` SHA `5789681` 실측, 표준 `test-network` 첫 거래 1건 관문 통과 | 2–3시간 | `scripts/install-pinned.sh`, Gate 0a 성공 로그 |
| **Stage 0b** | `TerminalOrgMSP`/`CarrierOrgMSP`/`porttrust-channel` 커스텀 네트워크(`:latest` 제거), CA `:ecert` 계정 등록, 첫 거래 + `qscc` `COMMIT_HASH` 관문 재통과 | 3–4시간 | `network/`, `scripts/network-up.sh`, `deploy-cc.sh`, Gate 0b 성공 로그 |
| **Stage 1** | `shared/`(`payloadHash` 정규화·ISO 6346·골든 벡터), 체인코드(TS) 동결·기존 파손 허용·`dispute:*`·2갈래 정정 합의·`activeCorrectionId`·카운터 MVCC·분리 CouchDB 인덱스 5종, 단위테스트 | 7–9시간 | `shared/`, `chaincode/`, Jest 단위테스트 25+ 케이스 |
| **Stage 2** | 조직별 분리 API(`api-terminal`, `api-carrier`, `api-monitor`), 경량 로컬 로그인·서버 고정 매핑, 독립 SQLite 추적기(`INIT`/`PENDING`/`UNKNOWN_EXPIRED` 복구·`requestFingerprint`), 조직별 쓰기 격리 증빙 저장(`EVIDENCE_CORRUPTED_ON_DISK`), 독립 Gateway 2기 `qscc` + `COMMIT_HASH` 비교 | 8–10시간 | `backend/`, Docker Compose 3-API 분리 구성, OpenAPI 명세 |
| **Stage 3** | 3개 웹 화면 + 로컬 로그인/데모 계정 전환기 + 이중 계층 배지 + 2축 관제(`UP/DOWN` · `MATCHED/SYNCING/SYNC_STALLED/DIVERGED/UNAVAILABLE`) + 증빙 3상태 UI + 요청 집계 패널 | 8–10시간 | `frontend/` React(TS) 앱 |
| **Stage 4** | 필수 검증 시나리오 7종 자동화 (배리어 MVCC, `ENDORSEMENT_POLICY_FAILURE` 코드 10, 타임아웃·재시작 복구, `EVIDENCE_CORRUPTED_ON_DISK`, 모의 `DIVERGED`/`SYNC_STALLED` 단위테스트 포함) | 6–8시간 | `tests/e2e/`, `tests/unit/monitor-sync.test.ts`, 검증 증적 |
| **Stage 5** | README·아키텍처 다이어그램·2–3분 시연 영상·`.gitignore` 보안 감사 | 4–5시간 | 공개 README, 시연 GIF/영상 |

### 6.2 완료 기준 (Definition of Done)
- Stage 0a·0b 고정 버전(`2.5.17`/`1.5.22`/`3.4.2`/`1.13.0`/`2.5.8`/`Node >=22.12.0`, `:latest` 0건)으로 클린 클론 후 README 명령어만으로 커스텀 네트워크와 분리 API 3기 기동 완료.
- `api-terminal` 컨테이너에서 `CarrierOrgMSP` 개인키 및 `evidence/carrier` 쓰기 권한이 물리적으로 차단됨을 확인.
- 조직별 로그인 인증 및 서버 측 `enrollmentId` 고정 매핑 적용, 클라이언트 임의 `role`/`enrollmentId` 주입 차단 확인.
- 필수 검증 시나리오 7종(결정론적 배리어 MVCC, `ENDORSEMENT_POLICY_FAILURE` 코드 10, 증빙 3상태 + `EVIDENCE_CORRUPTED_ON_DISK`, 2축 관제 + 모의 `DIVERGED`/`SYNC_STALLED`, `INIT`/`PENDING`/`UNKNOWN_EXPIRED` 재시작 복구, 2갈래 정정 합의 및 핵심 필드 불변 포함) 자동화 테스트 통과.
- 체인코드 내 비결정적 코드(`new Date()`, `Math.random()`, 외부 HTTP) 및 리치 쿼리 기반 `seq` 계산 **0건**.
- `.gitignore` 점검 결과 개인키(`*_sk`, `.pem`), 절대경로, `.env`, `*.db` 커밋 이력 **0건**.
- MVP 알려진 한계(전역 `AND` 가용성 트레이드오프, 기관 수준 부인방지 범위, 고아 파일 자동 GC 미구현, 커밋 이후 CouchDB 직접 변조 미탐지)를 README에 명확히 기술.

---

## 7. GitHub 저장소 정보 및 디스크립션

- **저장소:** `jeonking80/PortTrust` (`https://github.com/jeonking80/PortTrust`, 기본 브랜치 `main`)
- **국문 디스크립션 (1줄):**  
  Hyperledger Fabric 2.5.17 기반 다기관 항만 화물 인수·인계 검증 시스템 — 조직별 API·개인키·증빙 격리, 보증/업무승인 분리, 동결 스냅샷(`payloadHash`), 배리어 MVCC 실증, 커밋 미확인(`PENDING`/`UNKNOWN_EXPIRED`) 복구 및 `COMMIT_HASH`·SHA-256 검증
- **영문 디스크립션 (1줄):**  
  Multi-org port cargo handover verification system on Hyperledger Fabric 2.5.17 with isolated per-org API/key/evidence containers, separated endorsement vs. business approval, canonical frozen snapshot hashing, deterministic MVCC reproduction, idempotent commit recovery, and `COMMIT_HASH` / off-chain SHA-256 verification.

---

## 8. v2.1 → v2.2 교차 검토 반영 이력 요약 (Claude · Gemini 합의)

| 구분 | 항목 | v2.2 반영 내용 |
| :--- | :--- | :--- |
| **높음 (4건)** | `H1`, `H3`, `H4`, `N1` | `DISPUTED` 2갈래 해소(`CONFIRM_HANDOVER`/`CANCEL_BY_AGREEMENT` + `disputedFromStatus` + `supersedesHandoverId`, 핵심 필드 불변 범위 명시), `dispute:{handoverId}:{seq}` 분리, 조직별 경량 로컬 로그인 + 서버 고정 `enrollmentId` 매핑 + 기관 수준 부인방지 한정, `api-monitor` 독립 Gateway 2기 + `endorsingOrganizations` 강제 |
| **중간 (14건)** | `H2`, `R3`, `M1`~`M8`, `N2`~`N5` | 기존 신고 파손 정상 인계(`additionalDamage`), `payloadHash` 정규화 규약·`shared/` 공용화, `sealMatched` 체인코드 계산, 모든 운송사 쓰기 배정 기사 검증, `/internal/requests` 집계(graceful degradation), `INIT`/`PENDING`/`UNKNOWN_EXPIRED` 복구·늦은 커밋 보정·진행 중 정정 1건(`activeCorrectionId`), `ENDORSEMENT_POLICY_FAILURE`(Code 10, `422`) 분리, `COMMIT_HASH` 비교 및 한계 명시, 조직별 증빙 볼륨 격리 + `EVIDENCE_CORRUPTED_ON_DISK`, 모의 `DIVERGED` 단위 테스트, `hf.EnrollmentID`/`:ecert`, 시나리오 1-(b) Code 10 명시, 2축 관제 상태 + `PENDING`/`UNKNOWN` 1:1 고정, CouchDB 분리 인덱스 5종 + `ALREADY_APPROVED_BY_ORG`/`ALREADY_DISPUTED` |
| **잠재적 위험·개선 (6건)** | `R1`, `R2`, `R4`, `R5`, `N6`, `S1` | 전체 버전 고정표(`5789681`, `couchdb:3.4.2`, `Node >=22.12.0`, `2.5.8`, `:latest` 금지, CA `1.5.22` 유지), Stage 0a/0b 분할, `requestFingerprint` 충돌 감지·카운터 기반 MVCC `seq` 발급, 공통 높이 비교 + `SYNC_STALLED`, 증빙 MIME/10MB/`contentAddressedKey` 파생 검증, 저장소명 `PortTrust` 통일 |
