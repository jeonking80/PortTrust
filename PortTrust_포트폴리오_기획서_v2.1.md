# PortTrust — 블록체인 기반 항만 화물 인수·인계 검증 시스템 (v2.1)

> **문서 용도:** 개발 포트폴리오 대표 프로젝트 기획서 및 AI 코딩 에이전트 구현 명세서 (v2.1 구조 보완 및 교차 검수 완료)  
> **기준 버전:** v2.1 (2026-12-26)  
> **고정 기술 기준 (Stage 0 호환성 실측 대상):** Hyperledger Fabric **`2.5.17`** *(2026-12-17 릴리스, 보안 강화 포함)* · Fabric CA **`1.5.22`** · CouchDB · `@hyperledger/fabric-gateway` **`1.13.0`** · TypeScript  
> **데이터 고지:** 본 프로젝트의 모든 컨테이너 번호, 터미널·운송사 명칭, 봉인번호, 증빙 사진 및 담당자 계정은 **가상 시뮬레이션 데이터**이며 실제 선사·터미널·세관 시스템과 연동되지 않습니다.

---

## 1. 프로젝트 개요 및 포지셔닝

### 1.1 목적 및 배경
항만 게이트 및 야드에서의 컨테이너 인수·인계(Gate-Out / Handover)는 터미널 운영사(`TerminalOrg`)와 육상 운송사(`CarrierOrg`)라는 **서로 다른 이해관계자** 사이에서 책임 소재가 이전되는 핵심 접점입니다. 파손 여부, 봉인 훼손, 반출 시각, 중복 배차 등의 분쟁이 발생했을 때 어느 한 기관의 중앙 데이터베이스(DB)만 존재하면 DB 소유 기관의 수정·삭제 가능성을 완전히 배제하기 어렵습니다.

**PortTrust**는 터미널과 운송사가 **각자 독립된 노드·API 인스턴스·개인키 저장소를 운영하며 동일한 원장을 검증·보관**하는 허가형 블록체인(Hyperledger Fabric) 기반 항만 화물 인수·인계 검증 시스템입니다. AI 챗봇이나 수요 예측 같은 부가 기능을 배제하고, **다기관 키 분리·보증과 업무 승인의 분리·승인 대상 데이터 동결·커밋 미확인 상태 처리·장애 복구 및 위변조 탐지**라는 분산원장 본연의 엔지니어링 역량을 증명하는 데 100% 집중합니다.

### 1.2 문제 정의

| 구분 | 기존 중앙 DB 단일 기관 운영 | 다기관 분산원장(PortTrust) |
| :--- | :--- | :--- |
| **신뢰 모델** | DB 소유 기관(예: 터미널)을 전적으로 신뢰해야 함 | 터미널·운송사 양측 Peer가 모든 쓰기 결과를 보증(Endorse)해야 커밋 가능 |
| **키·권한 격리** | 단일 서버/관리자가 모든 상태와 계정을 통제 가능 | 조직별 API 인스턴스·개인키 볼륨 분리 + X.509 인증서 속성(`role`) 검증 |
| **사후 수정 위험** | 관리자 권한으로 DB 레코드 UPDATE/DELETE 가능 | 원장은 Append-Only로 불변, 정정은 별도 제안·합의 기록으로만 추가 |
| **분쟁 시 증적** | 각사 내부 로그가 불일치할 경우 교차 검증 비용 발생 | 양측 Peer가 동일한 블록 높이·트랜잭션 ID·월드스테이트 해시 보유 |
| **증빙 파일 무결성** | 파일 서버 내 사진 교체 여부를 제3자가 판별하기 어려움 | 오프체인 Content-Addressed 저장 + 온체인 SHA-256 해시 대조로 1바이트 변조 즉시 탐지 |

### 1.3 범위 및 비목표 (Out of Scope)
- **유지 범위 (Fixed Scope):** Hyperledger Fabric `2.5.17`, TypeScript(체인코드·API·프론트), CouchDB, 2개 조직(`TerminalOrg`, `CarrierOrg`), 3개 웹 화면(터미널 포털·운송사 포털·관제 대시보드).
- **제외 항목 (Strict Out of Scope):**
  - Kubernetes(K8s) 클러스터 오케스트레이션, 다중 Orderer HA 클러스터 구축 *(실운영 목표 차이로만 문서화)*
  - 증빙 고아 파일(orphan file) **자동 청소(GC) 데몬/배치** *(MVP 알려진 한계 및 수동 정리 대상으로 명시)*
  - AI 챗봇, LLM 기반 문서 요약, 물동량·도착시간 예측 모델
  - 암호화폐, 유틸리티 토큰, NFT 발행 및 지갑·결제 연동
  - 실제 선사·터미널·관세청 상용 API 연동, 모바일 네이티브 앱 빌드, GPS 실시간 관제
  - 퍼블릭 블록체인 배포 및 가스비 최적화

### 1.4 기존 중앙 DB 프로젝트와의 포지셔닝 비교
본 프로젝트는 기존 중앙 DB 기반 배차·물류 시스템(`waste-dispatch-demo`)과 **도메인은 연결되지만 기술 레이어와 해결하는 문제가 겹치지 않도록** 상호보완적으로 설계되었습니다.

| 비교 항목 | 중앙 DB 기반 물류 시스템 (`waste-dispatch-demo`) | 다기관 분산원장 검증 시스템 (`PortTrust`) |
| :--- | :--- | :--- |
| **핵심 문제** | 단일 운영 주체의 배차 효율·상태 관리 자동화 | 복수 독립 기관 간 책임 이전의 무결성·부인방지 |
| **데이터 저장소** | 단일 관계형 DB (ACID 트랜잭션, CRUD) | Hyperledger Fabric 채널 원장 + CouchDB 월드스테이트 |
| **인증·키 구조** | 단일 서버 세션/JWT 기반 RBAC | **조직별 API 분리 + 독립 개인키 볼륨** + Fabric CA X.509 `cid` 속성 검증 |
| **쓰기 검증** | API 서버 검증 후 즉시 DB 커밋 | `AND('TerminalOrgMSP.peer', 'CarrierOrgMSP.peer')` 양측 Peer 보증(기술 검증) + 양측 담당자 개별 업무 승인(비즈니스 합의) |
| **동시성 제어** | DB 행 잠금 / 유니크 제약조건 | Read/Write Set 버전 검증(`MVCC_READ_WRITE_CONFLICT`) + `requestId`/`txId` 멱등·미확인 상태 추적 |
| **이력·정정** | 감사 로그 테이블 또는 컬럼 덮어쓰기 | 원본 불변 + `getHistoryForKey('handover:{id}')` + 제안/합의 분리 정정 키 |
| **증빙 검증** | 파일 업로드 경로 DB 저장 | 오프체인 Content-Addressed 저장 + 온체인 SHA-256 해시 일치 검증 |

---

## 2. 실제 항만 업무 시나리오 및 상태 머신 설계

### 2.1 정상 업무 흐름 (6단계) — **Peer 보증과 업무 승인의 명확한 분리**

> **핵심 개념 분리 (반드시 구분):**  
> - **Fabric 보증(Endorsement):** `AND('TerminalOrgMSP.peer', 'CarrierOrgMSP.peer')` 정책에 따라 **양측 조직의 Peer가 체인코드 실행 결과(Read/Write Set)가 결정론적이고 유효함을 암호학적으로 검증·서명**하는 기술 계층입니다.  
> - **업무 승인(Business Approval):** 터미널 운영자(`terminal_operator`)와 배정된 운송사 기사(`carrier_driver`)가 **화물·봉인·외관 상태 스냅샷(`payloadHash`)을 확인하고 책임 이전에 동의**하는 비즈니스 계층입니다.  
> - 따라서 체인코드 기본 보증 정책이 `AND`이면 **최초 반출 등록(`RegisterHandover`)을 포함한 모든 쓰기 트랜잭션에 양측 Peer 보증이 필요**합니다.

1. **터미널 반출 등록 (`TerminalOrg` API → 양측 Peer 보증):** 터미널 운영자가 ISO 6346 규칙을 통과한 컨테이너 번호, 배정 운송사(`assignedCarrierMsp`) 및 기사 식별자(`assignedDriverId`), 봉인번호, 파손 체크리스트, 현장 증빙(오프체인 SHA-256 Content-Addressed 저장 후 해시 산출)을 등록합니다. 양측 Peer 보증 및 커밋 완료 시 `REGISTERED`가 됩니다.
2. **운송사 현장 확인 기록 (`CarrierOrg` API → 양측 Peer 보증):** 배정된 운송사 기사(`assignedCarrierMsp` 및 `assignedDriverId` 일치 필수)가 현장에서 실제 확인한 봉인번호·외관 상태(`carrierCheck`)와 필요 시 인수 증빙을 기록합니다.
   - **정상 경로 (`REGISTERED` → `CARRIER_CHECKED`):** 봉인 일치·외관 이상 없음 확인 시 `CARRIER_CHECKED`로 전이합니다. **승인 전(`CARRIER_CHECKED`)에는 확인 내용 보완·재기록이 가능**하며, 이 단계를 거치기 전에는 터미널도 첫 승인을 할 수 없어 동결 교착을 원천 차단합니다.
   - **이상 발견 직행 분기 (`REGISTERED` → `DISPUTED`):** 현장 확인 시 **봉인 불일치(`sealMatched === false`) 또는 화물·컨테이너 파손(`exteriorDamage === true` / `doorLockOk === false`)**을 발견하면 `CARRIER_CHECKED`를 거치지 않고 **`RaiseDispute`로 곧바로 `DISPUTED` 전이**(사유·증빙 해시 필수)합니다.
3. **승인 대상 스냅샷 고정 및 양측 개별 승인:**
   - **첫 승인부터** 양측 모두 화면에서 검토한 `expectedPayloadHash`를 인자로 제출하며, 체인코드가 현재 월드스테이트의 `payloadHash`(정규화 JSON SHA-256)와 일치하는지 검증합니다(불일치 시 거부).
   - **첫 번째 업무 승인**이 `CARRIER_CHECKED` 상태에서 커밋되는 순간 **승인 대상 데이터(`containerNo`, `sealNo`, `assignedCarrierMsp`, `assignedDriverId`, `terminalCheck`, `carrierCheck`, `evidences`)는 `frozenPayloadHash`로 동결(freeze)**됩니다.
   - 한쪽만 승인한 상태는 `PARTIALLY_APPROVED`이며 완료가 아닙니다.
   - **단순화된 취소·수정 정책:** 터미널의 단독 취소(`CANCELLED`)는 **`REGISTERED` 상태(운송사 확인 전)에서만 허용**됩니다. `CARRIER_CHECKED` 및 첫 승인(`PARTIALLY_APPROVED`) 이후에는 일방 취소를 차단(`409 CANCEL_NOT_ALLOWED_AFTER_CHECK`)하며, 수정·해제가 필요하면 이의 제기(`DISPUTED`) → 양측 합의 정정(`CORRECTION_PROPOSED` → `CORRECTION_ACCEPTED`/`CORRECTION_REJECTED`) 절차로만 처리합니다.
4. **양측 업무 승인 충족 및 원장 커밋:** 두 번째 담당자가 동일한 `payloadHash`에 대해 업무 승인을 제출하고 양측 Peer 보증 + Orderer 커밋이 성공하면 `HANDED_OVER`로 전이됩니다.
5. **양측 동일 원장 조회 (`monitor` 읽기 전용):** 관제 대시보드에서 양측 Peer의 블록 높이, `SYNCING`/`MATCHED`/`DIVERGED` 상태, `txId`, `Endorsing MSPs`, 업무 승인 스냅샷 해시, 증빙 파일 SHA-256 검증 결과를 교차 확인합니다.
6. **이의 제기 및 합의 기반 불변 정정:** 사후 파손·봉인 이상·오입력 발견 시 **원본(`handover:{handoverId}`)의 핵심 필드와 승인 내역은 절대 수정·삭제하지 않고**, 별도 키(`correction:{handoverId}:{seq}`)로 정정 **제안(`CORRECTION_PROPOSED`)**을 추가합니다. **양측이 모두 정정 제안을 승인해야만 효력이 발생하는 `CORRECTION_ACCEPTED`**로 확정됩니다.

### 2.2 상태 머신 (State Transition Table)

#### A. 인계 원장 상태 (`handover:{handoverId}`)
| 현재 상태 | 허용 이벤트 (체인코드 함수) | 호출 가능 주체 (MSP + `role` + 배정 검증) | 다음 상태 | 핵심 검증 및 동결 규칙 |
| :--- | :--- | :--- | :--- | :--- |
| *(없음)* | `RegisterHandover` | `TerminalOrgMSP` + `terminal_operator` | `REGISTERED` | ISO 6346 체크디지트 검증, `assignedCarrierMsp`/`assignedDriverId` 필수, 중복 키 거부 |
| `REGISTERED` / `CARRIER_CHECKED` | `RecordCarrierCheck` | `CarrierOrgMSP` + `carrier_driver` (**배정 기사 일치**) | `CARRIER_CHECKED` | 정상 확인(`sealMatched === true` 및 파손 없음) 시 전이. 첫 승인 전 보완·재기록 허용 |
| `REGISTERED` | `RaiseDispute` *(현장 이상 직행)* | `CarrierOrgMSP` + `carrier_driver` (**배정 기사 일치**) | `DISPUTED` | **봉인 불일치·화물 파손 발견 시 `CARRIER_CHECKED` 없이 직행.** 사유·증빙 해시 필수 |
| `REGISTERED` | `ApproveByTerminal` / `ApproveByCarrier` | 모든 주체 | *(거부)* | **교착 방지 (`CARRIER_CHECK_REQUIRED`, `409`)**. 운송사 확인 완료 전 첫 승인 전면 차단 |
| `REGISTERED` | `CancelHandover` | `TerminalOrgMSP` + `terminal_operator` | `CANCELLED` | 취소 사유 필수. **운송사 현장 확인 전(`REGISTERED`)에만 단독 취소 허용** |
| `CARRIER_CHECKED` / `PARTIALLY_APPROVED` | `CancelHandover` | 모든 주체 | *(거부)* | **일방 취소 차단 (`CANCEL_NOT_ALLOWED_AFTER_CHECK`, `409`)**. `DISPUTED` 및 양측 합의로만 처리 |
| `CARRIER_CHECKED` | `ApproveByTerminal` | `TerminalOrgMSP` + `terminal_operator` | `PARTIALLY_APPROVED` | **`expectedPayloadHash === currentPayloadHash` 검증 필수** → `frozenPayloadHash` **동결(freeze)** 및 터미널 승인 기록 |
| `CARRIER_CHECKED` | `ApproveByCarrier` | `CarrierOrgMSP` + `carrier_driver` (**배정 기사 일치**) | `PARTIALLY_APPROVED` | **`expectedPayloadHash === currentPayloadHash` 검증 필수** → `frozenPayloadHash` **동결(freeze)** 및 운송사 승인 기록 |
| `PARTIALLY_APPROVED` | `RecordCarrierCheck` / 데이터 변경 | 모든 주체 | *(거부)* | **동결 위반 (`409` / `PAYLOAD_FROZEN`)**. 승인 대상 데이터 직접 수정 전면 차단 |
| `PARTIALLY_APPROVED` | `ApproveByCarrier` *(터미널 기승인 시)* | `CarrierOrgMSP` + `carrier_driver` (**배정 기사 일치**) | `HANDED_OVER` | 제출된 `expectedPayloadHash === stored.frozenPayloadHash` 완전 일치 필수 |
| `PARTIALLY_APPROVED` | `ApproveByTerminal` *(운송사 기승인 시)* | `TerminalOrgMSP` + `terminal_operator` | `HANDED_OVER` | 제출된 `expectedPayloadHash === stored.frozenPayloadHash` 완전 일치 필수 |
| `CARRIER_CHECKED` / `PARTIALLY_APPROVED` / `HANDED_OVER` | `RaiseDispute` | `TerminalOrgMSP` / `CarrierOrgMSP` 담당자 | `DISPUTED` | 사유·증빙 해시 필수. **원본 필드·승인 기록은 불변 유지** |
| `CANCELLED` | *(모든 쓰기 호출)* | 모든 주체 | *(거부)* | 종결 상태. 신규 `handoverId`로 재등록만 가능 |
| *(모든 상태)* | `auditor`의 쓰기 호출 | `role=auditor` | *(거부)* | 읽기 전용 계정. `403 Forbidden` 반환 |

#### B. 불변 정정 제안·합의 상태 (별도 키 `correction:{handoverId}:{seq}`)
| 현재 상태 | 허용 이벤트 (체인코드 함수) | 호출 가능 주체 | 다음 상태 | 효력 및 원본 관계 |
| :--- | :--- | :--- | :--- | :--- |
| *(없음)* | `ProposeCorrection` | `TerminalOrgMSP` 또는 `CarrierOrgMSP` 담당자 *(대상 인계 상태: `DISPUTED`)* | `CORRECTION_PROPOSED` | 한 기관 단독 제안 가능. **단독 제안만으로는 정정 효력 없음** (`refHandoverId` 연결) |
| `CORRECTION_PROPOSED` | `ApproveCorrection` *(상대 기관 승인)* | 제안 기관의 **반대 MSP** 담당자 | `CORRECTION_ACCEPTED` | **양측 승인 완료 시 비로소 합의된 정정 효력 발생.** 원본 키는 수정·삭제하지 않음 |
| `CORRECTION_PROPOSED` | `RejectCorrection` *(상대 기관 반려)* | 제안 기관의 **반대 MSP** 담당자 | `CORRECTION_REJECTED` | 반려 사유 및 서명 보존. 필요 시 새 `seq`로 재제안 |

### 2.3 핵심 데이터 필드 명세

#### A. 인계 자산 (`HandoverAsset`, key: `handover:{handoverId}`)
| 필드명 | 타입 | 필수 | 검증 규칙 및 설명 |
| :--- | :--- | :---: | :--- |
| `docType` | string | O | `"handover"` 고정 (CouchDB 리치 쿼리용) |
| `handoverId` | string | O | 예: `HDV-20261226-0001` |
| `containerNo` | string | O | **ISO 6346** 정규식(`^[A-Z]{3}[UJZ]\d{7}$`) 및 체크디지트 계산 통과 필수 |
| `sealNo` | string | O | 터미널 반출 봉인번호 (영숫자 6–20자, 예: `SL2026BUS001`) |
| `assignedCarrierMsp` | string | O | 인수 권한이 있는 운송사 MSP (예: `"CarrierOrgMSP"`) |
| `assignedDriverId` | string | O | 인수 권한이 있는 CA 등록 계정 ID (예: `"carrier_drv_01"`, 타 기사 승인 차단) |
| `status` | enum | O | `REGISTERED` \| `CARRIER_CHECKED` \| `PARTIALLY_APPROVED` \| `HANDED_OVER` \| `DISPUTED` \| `CANCELLED` |
| `payloadFrozen` | boolean | O | 첫 업무 승인 시 `true` 전환 (이후 대상 데이터 수정 전면 차단) |
| `frozenPayloadHash` | string \| null | O | 동결 대상 필드 정규화 JSON의 SHA-256 해시 (64-hex) |
| `cancelReason` | string \| null | 조건부 | `CANCELLED` 전이 시 필수 기록 |
| `terminalCheck` | object | O | `{ exteriorDamage: boolean, doorLockOk: boolean, sealIntact: boolean, floorClean: boolean, notes: string, reportedAt?: string }` |
| `carrierCheck` | object \| null | 조건부 | `{ observedSealNo: string, sealMatched: boolean, exteriorDamage: boolean, doorLockOk: boolean, notes: string, checkedByDriverId: string, reportedAt?: string }` |
| `evidences` | array | O | 오프체인 증빙 메타 목록 (아래 B 스키마 참조, **기존 항목 덮어쓰기 금지**) |
| `approvals` | object | O | `{ terminal?: ApprovalRecord, carrier?: ApprovalRecord }` |
| `txProposalTime` | string | O | **`ctx.stub.getTxTimestamp()` 기반 거래 제안 시각** *(아래 주의 참조)* |
| `updatedTxProposalTime` | string | O | 마지막 상태 변경의 거래 제안 시각 |

> **`getTxTimestamp()` 의미 명확화:**  
> `ctx.stub.getTxTimestamp()`는 양측 Peer가 동일한 결과를 산출(결정론적 실행)하도록 쓰이는 **거래 제안(Proposal) 시각**이지, 항만 게이트 현장의 물리적 인계 시각을 독립적으로 보증하는 신뢰 시계가 아닙니다. 실제 현장 시각이 필요하면 별도의 **현장 신고 시각(`reportedAt`, 클라이언트 입력·참고용)**과 구분해 저장하고 UI에도 나란히 표기합니다.

#### B. 승인 기록(`ApprovalRecord`), 증빙 메타(`EvidenceMeta`), 정정 기록(`CorrectionRecord`)
- **`ApprovalRecord`:** `{ orgMsp, enrollmentId, certSubject, role, approvedPayloadHash, txId, txProposalTime }`
- **`EvidenceMeta`:** `{ evidenceId, stage: "TERMINAL" | "CARRIER" | "DISPUTE", fileName, mimeType, sizeBytes, sha256Hash (64-hex), contentAddressedKey, uploadedByMsp, txProposalTime }`
- **`CorrectionRecord` (key: `correction:{handoverId}:{seq}`):** `{ docType: "correction", correctionId, refHandoverId, seq, status: "CORRECTION_PROPOSED" | "CORRECTION_ACCEPTED" | "CORRECTION_REJECTED", reason, proposedChanges, evidenceHash, proposedBy: { orgMsp, enrollmentId, txId, txProposalTime }, counterPartyDecision?: { orgMsp, enrollmentId, decision, reason, txId, txProposalTime } }`

---

## 3. Hyperledger Fabric 네트워크 및 기술 아키텍처

### 3.1 다기관 개인키 관리 분리 아키텍처
**단일 백엔드가 두 조직의 개인키를 모두 보유하는 구조는 폐기합니다.** 대신 **동일한 백엔드 코드베이스를 Docker Compose에서 조직별 2개 인스턴스(컨테이너)로 분리 실행**하고, 각 컨테이너가 자기 조직의 인증서·개인키 볼륨만 **읽기 전용(`:ro`)**으로 마운트합니다. 관제 대시보드는 **읽기 전용(Query-Only)** 계정으로만 연결합니다.

```text
[터미널 포털 (React/TS)]    [운송사 포털 (React/TS)]    [관제 대시보드 (React/TS)]
           |                           |                           |
           v                           v                           v
+---------------------+     +---------------------+     +-----------------------+
|  api-terminal       |     |  api-carrier        |     |  api-monitor          |
|  (동일 이미지)       |     |  (동일 이미지)       |     |  (Read-Only 모드)     |
|  ORG=TerminalOrgMSP |     |  ORG=CarrierOrgMSP  |     |  auditor 조회 인증서만 |
|  vol: /keys/term:ro |     |  vol: /keys/carr:ro |     |  (쓰기 라우트 비활성)  |
|  db: terminal-tx.db |     |  db: carrier-tx.db  |     |  (qscc 직접 조회)     |
+----------+----------+     +----------+----------+     +----+------------+-----+
           | gRPC + TLS                | gRPC + TLS          |            |
           +------------+--------------+                     |            |
                        v                                    v            v
          +------------------------------------------------------------------+
          |                  Channel: porttrust-channel                      |
          |                                                                  |
          |     [TerminalOrgMSP]                  [CarrierOrgMSP]            |
          |     - peer0.terminal                  - peer0.carrier            |
          |     - couchdb0.terminal               - couchdb0.carrier         |
          |     - ca.terminal                     - ca.carrier               |
          |                        \          /                              |
          |                   [OrdererOrg (Raft)]                            |
          |                   - orderer.porttrust                            |
          +------------------------------------------------------------------+
```

- **보안 효과:** `api-terminal`이 침해되더라도 `CarrierOrgMSP` 개인키가 컨테이너 파일시스템에 물리적으로 존재하지 않으므로, 운송사 권한으로 위조 서명하거나 `ApproveByCarrier`를 대행할 수 없습니다.
- **요청/트랜잭션 상태 영구 저장소 격리 (별도 DB/Redis 컨테이너 없음):** `(requestId, txId, status)` 기록은 각 API 컨테이너에 전용 볼륨으로 마운트한 **조직별 독립 SQLite 파일**(`api-terminal` → `terminal-tx.db`, `api-carrier` → `carrier-tx.db`)에 저장하며, **조직 간 볼륨 공유를 금지**합니다.

### 3.2 조직 구성 및 로컬 테스트 네트워크 vs 실운영 HA 차이
- **로컬 검증 구성 (`fabric-samples/test-network` 기반 커스텀):**
  - Peer 조직 2개: `TerminalOrgMSP` (`peer0`), `CarrierOrgMSP` (`peer0`)
  - Ordering 조직 1개: `OrdererOrgMSP` (단일 노드 Raft Orderer)
  - 인증기관: Fabric CA **`1.5.22`** (`-ca` 옵션, 조직별 루트 CA로 X.509 인증서·속성 발급)
  - 상태 DB: CouchDB (`-s couchdb` 옵션, JSON 리치 쿼리 및 인덱스 지원)
- **로컬 환경 한계 vs 실운영 HA 비교:**

| 항목 | 로컬 포트폴리오 환경 (`test-network`) | 실운영(Production) 목표 구조 |
| :--- | :--- | :--- |
| **Orderer 합의** | 단일 노드 Raft (SPOF 존재) | 3–5노드 다중 Raft 또는 Fabric v3.x BFT Ordering |
| **조직별 Peer 수** | 각 조직 1 Peer (`peer0`) | 조직당 최소 2 Peer (Endorser/Committer 이중화) |
| **TLS CA 분리** | 루트 CA가 TLS 인증서 겸용 발급 | 조직별 Enrollment CA와 TLS CA 분리 운영 |
| **개인키 관리** | 인스턴스별 격리 볼륨(`:ro`, `.gitignore`) | HSM / HashiCorp Vault / KMS 기반 서명 키 격리 |
| **오프체인 저장소** | 로컬 볼륨 Content-Addressed 디렉터리 | Object Storage (S3/MinIO) + Object Lock (WORM) |

### 3.3 Endorsement Policy, 가용성 트레이드오프 및 SBE 확장 계획
- **MVP 채택 정책 (체인코드/채널 전역):**  
  `AND('TerminalOrgMSP.peer', 'CarrierOrgMSP.peer')`
  - **정확한 의미:** `RegisterHandover`, `RecordCarrierCheck`, `ApproveByTerminal`, `ApproveByCarrier`, `CancelHandover`, `RaiseDispute`, `ProposeCorrection`, `ApproveCorrection` 등 **모든 쓰기 트랜잭션의 실행 결과를 양측 Peer가 각각 시뮬레이션해 검증·서명**해야 블록에 유효 커밋됩니다.
  - **가용성 트레이드오프 (명시):** 전역 `AND` 정책을 적용하므로, **운송사 Peer(`peer0.carrier`)가 중단되면 터미널의 신규 반출 등록(`RegisterHandover`)도 보류(실패 `503`)되는 가용성 트레이드오프**가 발생합니다.
  - **실운영 확장 설계:** 실운영으로 확장할 때는 **신규 등록(`RegisterHandover`)은 단일 조직(`TerminalOrgMSP.peer`) 보증으로 허용해 게이트 반출 가용성을 확보하고, 인계 확정 및 상태 변경 구간만 State-Based Endorsement(SBE, `ctx.stub.setStateValidationParameter()`)로 `AND` 보증을 분리 적용**합니다.
  - **UI·테스트 분리 표기:**
    - 기술 검증 배지: `Endorsing Peers: TerminalOrgMSP ✅ · CarrierOrgMSP ✅`
    - 업무 승인 배지: `Business Approvals: Terminal ✅ · Carrier ⏳` (별도 영역 렌더링)

### 3.4 Fabric CA & MSP 신원·권한 체계 (RBAC)
백엔드 헤더나 요청 바디의 임의 `role` 값을 신뢰하지 않고, **Fabric CA X.509 인증서 내부 확장 속성(`role`)과 `enrollmentId`**를 체인코드(`ClientIdentity`)에서 직접 검증합니다.

| 조직 (MSP) | CA 등록 계정 (예시) | 인증서 속성 `role` | 허용 API 인스턴스 | 허용 행위 |
| :--- | :--- | :--- | :--- | :--- |
| `TerminalOrgMSP` | `term_op_01` | `terminal_operator` | `api-terminal` | 반출 등록, 터미널 승인, **`REGISTERED` 상태에 한해 단독 취소(`CANCELLED`)**, 이의 제기, 정정 제안·상대방 제안 합의/반려 |
| `CarrierOrgMSP` | `carrier_drv_01` | `carrier_driver` | `api-carrier` | **배정 건 한정** 확인 기록·운송사 승인, 이의 제기, 정정 제안·상대방 제안 합의/반려 |
| `CarrierOrgMSP` | `carrier_drv_02` | `carrier_driver` | `api-carrier` | 미배정 건(`assignedDriverId` 불일치) 승인·확인 차단 검증용 계정 |
| `TerminalOrgMSP` / `CarrierOrgMSP` | `auditor_01` | `auditor` | `api-monitor` | 모든 원장·히스토리·정정·증빙 해시 조회 및 **`qscc` 읽기 전용 조회(`GetChainInfo`, `GetBlockByNumber`, `GetTransactionByID`)** (쓰기 전면 차단) |

### 3.5 오프체인 증빙 저장 (Content-Addressed Write-Once)
- **파일명 해시 기반 저장 (덮어쓰기 금지 자동 보장):** 업로드 시 `SHA-256` 해시(64-hex)를 계산해 `storage/evidence/{sha256[0:2]}/{sha256}` 경로에 저장합니다. 동일 해시 파일이 이미 존재하면 덮어쓰지 않고 기존 파일을 유지해 **기존 증빙 덮어쓰기를 자동으로 금지**합니다.
- **검증 결과 3상태 세분화:**
  - `VERIFIED`: 파일 존재 + 재계산 SHA-256 === 온체인 `sha256Hash`
  - `MISMATCH`: 파일 존재 + 재계산 SHA-256 !== 온체인 `sha256Hash` (1바이트 이상 변조 의심)
  - `MISSING` / `UNREADABLE`: 파일이 삭제·유실되었거나 읽기 권한 오류 발생 (**변조와 명확히 구분**)
- **MVP 알려진 한계 (고아 파일 정리):** 파일 업로드 직후 온체인 트랜잭션이 실패해 남는 고아 파일(orphan file)에 대한 **자동 청소(GC) 데몬·배치 스케줄러는 MVP 범위에서 제외**하며, 수동 정리 대상으로 관리합니다. *(실운영 전환 시 Object Storage 수명주기 규칙 또는 참조 대조 배치 도입)*

### 3.6 커밋 타임아웃·중복 요청 처리 (`@hyperledger/fabric-gateway` `1.13.0`)
**응답 타임아웃이나 연결 유실은 거래 실패를 의미하지 않습니다.** 보증 단계 실패와 커밋 대기 단계 결과 미확인을 명확히 분리하고, 결과 미확인 상태에서 무조건 자동 재시도하지 않습니다.

```text
[클라이언트 요청 + requestId (Idempotency Key)]
        |
        v
0. 중복 requestId 조회:
   -> 이미 저장된 requestId가 존재하면 새 거래를 제출하지 않고
      기존 상태·결과(SUBMITTING / PENDING / UNKNOWN / COMMITTED / FAILED_*)를 즉시 반환
        |
        v
1. 요청 로그 선저장: { requestId, status: "INIT", txId: null }
        |
        v
2. proposal = contract.newProposal(fn, { arguments })
   txId = proposal.getTransactionId()   // 제출 전 txId 즉시 확보
   -> endorsedTx = await proposal.endorse()
        |--- [실패] 보증 단계 확정 실패 (Peer 다운, RBAC 403, 동결/해시 불일치 409 등)
        |           -> 요청 로그 { requestId, txId, status: "FAILED_ENDORSEMENT" } 저장
        |           -> 안전하게 에러 응답(400/403/409/503)
        v
3. submit() 호출 직전 영구 저장 (CRITICAL):
   -> 요청 로그 갱신: { requestId, txId, status: "SUBMITTING" }  // 타임아웃 시에도 txId 보존!
        |
        v
4. commit = await endorsedTx.submit()   // 또는 contract.submitAsync()
        |--- [submit 자체 타임아웃/연결 유실]
        |           -> 절대 자동 재시도 금지! (이미 txId는 영구 저장됨)
        |           -> 상태 "UNKNOWN" 저장 후 HTTP 202 { requestId, txId, status: "UNKNOWN" }
        v
5. commitStatus = await commit.getStatus()
        |--- [성공: status.successful === true] -> "COMMITTED" (HTTP 200)
        |--- [검증 실패: MVCC_READ_WRITE_CONFLICT 등] -> "INVALID_MVCC" (HTTP 409)
        |--- [getStatus 타임아웃/연결 유실]
                    -> 절대 자동 재시도 금지!
                    -> 상태 "PENDING" / "UNKNOWN" 저장 후 HTTP 202 반환
                    -> 백그라운드 또는 클라이언트가 /api/requests/:requestId 로
                       저장된 txId 기반 원장 재조회(qscc GetTransactionByID / GetHandover) 수행 후 최종 확정
```

- **컨테이너 재시작 복구 절차 (SQLite 영구 저장소):**
  - `api-terminal`의 `terminal-tx.db`, `api-carrier`의 `carrier-tx.db`에서 기동 시 **`status = 'SUBMITTING'` 또는 `'UNKNOWN'`** 으로 남은 레코드를 조회합니다.
  - **절대 자동 재제출하지 않고**, 저장된 `txId`로 각 조직 Peer의 `qscc GetTransactionByID` 및 `GetHandover`를 재조회해 `COMMITTED` / `INVALID_MVCC` / `UNKNOWN` 상태를 최종 확정합니다.

- **에러 코드 매핑 요약:**
  - `MVCC_READ_WRITE_CONFLICT` (Validation Code 11) → **HTTP `409 Conflict`**
  - `PAYLOAD_FROZEN` / `CARRIER_CHECK_REQUIRED` / `PAYLOAD_HASH_MISMATCH` / `CANCEL_NOT_ALLOWED_AFTER_CHECK` / 이미 승인 완료 → **HTTP `409 Conflict`**
  - `ENDORSEMENT_POLICY_FAILURE` / 보증 단계 Peer 연결 불가 → **HTTP `503 Service Unavailable`** (확정 실패)
  - Submit/Commit 대기 타임아웃 → **HTTP `202 Accepted`** (`status: "PENDING" | "UNKNOWN"`, `txId` + `requestId` 반환)
  - 체인코드 권한 거부 (`WRONG_MSP`, `UNAUTHORIZED_ROLE`, `UNASSIGNED_DRIVER`) → **HTTP `403 Forbidden`**
  - 파일 미존재(`MISSING`) vs 해시 불일치(`MISMATCH`) → 각각 별도 코드로 응답

### 3.7 CouchDB 리치 쿼리·인덱스 및 실제 키 기반 히스토리 조회
- **인덱스 경로:** `chaincode/META-INF/statedb/couchdb/indexes/`
  - `indexHandoverStatus.json`: `["docType", "status", "containerNo", "updatedTxProposalTime"]`
  - `indexCorrectionRef.json`: `["docType", "refHandoverId", "status", "seq"]`
- **월드스테이트 히스토리 조회 키 일치:**
  - 인계 자산의 상태 전이 이력은 반드시 실제 저장 키인 **`ctx.stub.getHistoryForKey('handover:' + handoverId)`**로 조회합니다.
  - 별도 키로 저장되는 정정 제안·합의 기록(`correction:{handoverId}:{seq}`)은 인계 키 히스토리에 포함되지 않으므로, **`indexCorrectionRef` 기반 별도 리치 쿼리(`GetCorrectionsByHandover`)**로 조회해 UI 타임라인에서 `refHandoverId`로 병합 표시합니다.
- **결정론적 주의사항:** 체인코드 내 `new Date()`, `Math.random()`, 외부 HTTP 호출 **전면 금지**.

### 3.7.1 `api-monitor`의 `qscc` 직접 호출 기반 Peer 해시 비교
- 관제 API(`api-monitor`)는 일반 애플리케이션 체인코드 조회가 아니라, **`qscc` 시스템 체인코드**를 `peer0.terminal`과 `peer0.carrier` **각 Peer에 직접 호출**해 블록 정합성을 검증합니다.
  - `qscc.GetChainInfo(channelName)` → 양측 Peer의 `height`, `currentBlockHash`, `previousBlockHash` 조회
  - `qscc.GetBlockByNumber(channelName, blockNumber)` → 동일 높이 블록의 헤더·데이터 해시 교차 비교
- **`auditor` 인증서 권한 범위:** 채널 멤버(`Readers` 정책)에 속하는 `auditor` X.509 인증서는 `qscc` 읽기 전용 함수(`GetChainInfo`, `GetBlockByNumber`, `GetTransactionByID`) 호출이 허용되며, 애플리케이션 체인코드의 모든 쓰기 함수는 `role=auditor` 검증으로 차단(`403`)됩니다.
- **상태 판정 로직:**
  - `SYNCING`: 양측 Peer의 `height`가 일시적으로 다름 (동기화 지연)
  - `MATCHED`: 동일 `height`에서 `currentBlockHash` 및 `previousBlockHash` 완전 일치
  - `DIVERGED`: 동일 `height`에서 블록 해시 불일치가 지속됨 (원장 분기 의심)

### 3.8 Chaincode 언어 선택: TypeScript vs Go
| 평가 기준 | TypeScript (`fabric-contract-api`) | Go (`fabric-contract-api-go`) |
| :--- | :--- | :--- |
| **스택 통일성** | React·API·Chaincode 전 계층 TS 단일 언어 | 별도 언어 학습 및 DTO 중복 관리 |
| **개발 속도** | ISO 6346·`payloadHash` 로직 공유로 빠름 | 보통 (보일러플레이트 많음) |
| **런타임 메모리** | 상대적으로 큼 (Node.js 컨테이너) | 매우 가볍고 빠름 (단일 바이너리) |

- **선택:** **TypeScript (`fabric-contract-api`)** — 1인 개발 및 AI 에이전트 협업 효율을 극대화하고, WSL2 메모리를 `8GB`로 할당해 Node 체인코드 컨테이너 리소스를 확보합니다.

### 3.9 3개 화면 구성 및 기술 트레이스 요소
1. **터미널 포털 (`/terminal` → `api-terminal`):** 반출 등록(ISO 6346 체크디지트 검사), 증빙 업로드, 터미널 업무 승인, 취소(`CANCELLED`), 이의 제기, 정정 제안·상대방 제안 합의/반려.
2. **운송사 포털 (`/carrier` → `api-carrier`):** 배정 건 조회, `carrierCheck` 입력 및 증빙 추가, 운송사 업무 승인, 이의 제기, 정정 제안·상대방 제안 합의/반려. *(미배정 기사 계정 전환 시 `403` 차단 시연 가능)*
3. **관제·감사 대시보드 (`/monitor` → `api-monitor`, 읽기 전용):**
   - **Peer 상태 판정 배지:** `HEALTHY` / `SYNCING`(일시 블록 높이 차이) / `DIVERGED`(동일 높이에서 블록·월드스테이트 해시 불일치 지속) / `DOWN`
   - **이중 계층 표시:** 기술 검증(`Endorsing MSPs`, `Tx ID`, `Block Number`, `Validation Code`)과 업무 승인(`Terminal` / `Carrier` 서명·`approvedPayloadHash`)을 분리 표시
   - **시각 분리 표기:** `txProposalTime` (거래 제안 시각) vs `reportedAt` (현장 신고 시각)
   - **증빙 무결성 검증 버튼:** `VERIFIED` / `MISMATCH` / `MISSING` 3상태 구분 표시
   - **요청 추적 패널:** `requestId`·`txId`·상태(`INIT`, `SUBMITTING`, `COMMITTED`, `FAILED_ENDORSEMENT`, `PENDING`, `UNKNOWN`, `INVALID_MVCC`) 조회

---

## 4. 필수 검증 시나리오 7종 (결정론적 재현 및 증명)

| # | 검증 시나리오 | 구현·재현 방식 | 기대 결과 | 자동화 증명 산출물 |
| :---: | :--- | :--- | :--- | :--- |
| **1** | **단일 기관 승인 시 인계 완료 불가 + Peer 보증 분리** | (a) 터미널만 업무 승인 후 상태 확인 (b) 단일 Peer만으로 `RegisterHandover` 강제 invoke | (a) `PARTIALLY_APPROVED` 유지 (b) `AND` 보증 정책 위반으로 커밋 거부 | Jest 통합 테스트 + 단일 Peer `--peerAddresses` 실패 로그 캡처 |
| **2** | **권한·동결·교착·일방 취소 차단 및 이상 직행 분기** | `auditor` 쓰기, `CarrierOrg` 등록, 미배정 기사(`carrier_drv_02`) 승인, `carrierCheck` 전 첫 승인, 불일치 `expectedPayloadHash` 승인, **`CARRIER_CHECKED` 이후 터미널 단독 취소**, **봉인 훼손·파손 시 `REGISTERED` → `DISPUTED` 직행** | 권한 위반 `403`, 교착/해시/동결/취소 차단 `409` (`CARRIER_CHECK_REQUIRED`, `PAYLOAD_HASH_MISMATCH`, `PAYLOAD_FROZEN`, `CANCEL_NOT_ALLOWED_AFTER_CHECK`), 이상 발견 시 즉시 `DISPUTED` 전이 | 8+ 비인가/상태/분류 조합 API 테스트 통과 로그 |
| **3** | **결정론적 MVCC 충돌 재현** | 단순 `Promise.all` 대신 **`newProposal()` → `endorse()`를 양쪽 거래 모두 완료한 뒤 배리어(barrier) 대기 후 거의 동시에 `submit()`** 실행 | 두 거래가 동일 월드스테이트 버전을 읽고 보증 완료된 상태에서 제출되어 **1건 `COMMITTED`(200), 1건 `MVCC_READ_WRITE_CONFLICT`(409)** 결정론적 재현 | `tests/e2e/mvcc-barrier.test.ts` 실행 결과 JSON + 원장 히스토리 1회 전이 확인 |
| **4** | **증빙 무결성 3상태 검증** | (a) 원본 검증 (b) 1바이트 추가 후 재검증 (c) 파일 삭제/이동 후 재검증 (d) 동일 해시 재업로드 시 덮어쓰기 방지 확인 | (a) `VERIFIED` (b) `MISMATCH` (c) `MISSING` 명확 구분 (d) 기존 파일 유지 확인 | 증빙 3상태 검증 자동화 스크립트 로그 |
| **5** | **Peer 중단 오표시 방지·타임아웃 분리·복구 동기화** | (a) `docker stop peer0.carrier` 후 신규 등록/승인 요청 (b) Submit/Commit 대기 타임아웃 모의 (c) `docker start` 후 동기화 대기 | (a) 보증 단계 확정 실패 **`503`** (전역 `AND` 트레이드오프 확인, 완료 오표시 금지) (b) 제출 전 저장된 `txId` 기반 **`PENDING`/`UNKNOWN`**(`202`) 후 중복 `requestId` 재요청 시 재제출 차단 및 원장 재조회 확정 (c) 복구 직후 `SYNCING` → 높이 일치 후 `MATCHED` | 장애 주입 스크립트 로그 + 복구 전/중/후 블록 높이 시계열 |
| **6** | **양측 Peer `qscc` 해시 일치 판정 (`MATCHED` / `SYNCING` / `DIVERGED`)** | `api-monitor`가 각 Peer에 직접 `qscc.GetChainInfo` 및 `qscc.GetBlockByNumber` 호출 | 높이 차이만 있으면 `SYNCING`, 동일 높이에서 `currentBlockHash`/`previousBlockHash` 일치 시 `MATCHED`, 불일치 지속 시만 `DIVERGED` 판정 | `scripts/verify-ledger-sync.ts` 출력 + 관제 대시보드 스냅샷 |
| **7** | **정정 제안 단독 효력 차단 및 상대방 승인 후 효력 반영** | `DISPUTED` 건에 대해 `TerminalOrg`가 `ProposeCorrection` 호출 후 (a) **`TerminalOrg` 스스로 `ApproveCorrection` 시도** (b) `CarrierOrg`가 `ApproveCorrection` 호출 | (a) 제안 기관 자기 수락은 **`403 Forbidden`** 차단 및 정정 상태 `CORRECTION_PROPOSED` 유지(단독 효력 없음) (b) 상대방 승인 후 **`CORRECTION_ACCEPTED`** 확정(원본 `handover:{handoverId}` 불변 유지) | `tests/e2e/correction-approval.test.ts` 통과 로그 + 원본/정정 키 조회 비교 |

---

## 5. 로컬 환경 위험 요소 및 Stage 0 버전 고정 체크리스트

### 5.1 Windows WSL2 + Docker Desktop 기준
- **메모리 할당:** 16GB PC 기준 `%UserProfile%\.wslconfig`에 **`memory=8GB`** 권장 (Node.js 체인코드 + CouchDB 2기 + CA 2기 + 분리 API 컨테이너 3기 구동 여유 확보).
  ```ini
  [wsl2]
  memory=8GB
  processors=4
  swap=2GB
  ```
- **저장 경로 및 줄바꿈:** Windows 경로(`/mnt/c/...`)가 아닌 **WSL2 네이티브 홈(`~/projects/porttrust`)** 사용, `git config --global core.autocrlf false` 설정.
- **포트 점검:** `7050`(Orderer), `7051`/`9051`(Peers), `5984`/`7984`(CouchDB), `7054`/`8054`/`9054`(CA), `4001`/`4002`/`4003`(분리 API 3기).

### 5.2 정확한 버전 고정표 (**Stage 0에서 `fabric-samples` 태그·Docker 이미지 호환성 실측 후 첫 거래 1건 성공 필수**)

| 컴포넌트 | 고정 버전 (와일드카드 금지) | Stage 0 검증 비고 |
| :--- | :--- | :--- |
| **Hyperledger Fabric 바이너리 & Docker 이미지** | **`2.5.17`** *(2026-12-17, 설정 블록 보안 강화 포함)* | `install-fabric.sh -f 2.5.17 -c 1.5.22` |
| **Hyperledger Fabric CA 이미지/바이너리** | **`1.5.22`** | CA 기동·`enroll`·속성 발급 실측 |
| **`fabric-samples`** | **`2.5.17` 호환 정확한 태그/커밋 SHA 고정** | Stage 0에서 태그 확인 후 스크립트 내 SHA 잠금 |
| **`@hyperledger/fabric-gateway`** | **`1.13.0`** | `package-lock.json` 커밋 (`--save-exact`) |

> **Stage 0 최우선 관문 (Gate 0):**  
> 모든 화면·체인코드 본 개발 전에 위 고정 버전의 `fabric-samples` 태그 및 Docker 이미지 호환성을 실측하고, 네트워크(`-ca -s couchdb`) 기동 후 **최소 체인코드로 실제 쓰기 거래 1건 보증 → 커밋 → 양측 Peer 조회 성공**을 먼저 확인합니다.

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

### 6.1 단계별 일정 (총 34–44시간 / 약 8–10일)
| 단계 | 작업 내용 | 예상 소요 | 핵심 산출물 |
| :---: | :--- | :---: | :--- |
| **Stage 0** | WSL2·Docker 메모리, **고정 버전(`2.5.17`/`1.5.22`/`1.13.0`)·`fabric-samples` 태그 실측**, 실제 거래 1건 성공 관문 통과 | 4–5시간 | `scripts/install-pinned.sh`, `network-up.sh`, `deploy-cc.sh`, 성공 로그 |
| **Stage 1** | 체인코드(TS) 동결(`payloadHash`), 취소(`CANCELLED`), 배정 기사 검증, 정정 제안·합의, CouchDB 인덱스, 단위테스트 | 6–8시간 | `chaincode/`, Jest 단위테스트 18+ 케이스 |
| **Stage 2** | **조직별 분리 API(`api-terminal`, `api-carrier`, `api-monitor`)**, 독립 SQLite(`terminal-tx.db`/`carrier-tx.db`) 추적기·재시작 복구, SHA-256 Content-Addressed 증빙 저장 | 6–8시간 | `backend/`, Docker Compose 3-API 분리 구성, OpenAPI 명세 |
| **Stage 3** | 3개 웹 화면 + 이중 계층 배지(Peer 보증 vs 업무 승인) + `SYNCING`/`DIVERGED` + 증빙 3상태 UI | 8–10시간 | `frontend/` React(TS) 앱 |
| **Stage 4** | 필수 검증 시나리오 7종 자동화 (배리어 MVCC 재현, 타임아웃 모의, Peer 장애·복구 포함) | 6–8시간 | `tests/e2e/` 자동화 스위트, 검증 증적 |
| **Stage 5** | README·아키텍처 다이어그램·2–3분 시연 영상·`.gitignore` 보안 감사 | 4–5시간 | 공개 README, 시연 GIF/영상 |

### 6.2 완료 기준 (Definition of Done)
- Stage 0 고정 버전(`2.5.17`/`1.5.22`/`1.13.0`)으로 클린 클론 후 README 명령어만으로 분리 API 3기·네트워크 기동 완료.
- `api-terminal` 컨테이너에서 `CarrierOrgMSP` 개인키가 물리적으로 접근 불가함을 확인.
- 필수 검증 시나리오 7종(결정론적 배리어 MVCC, 증빙 `VERIFIED`/`MISMATCH`/`MISSING` 분리, `SYNCING`/`DIVERGED` 분리, `PENDING`/`UNKNOWN` 재조회 포함) 자동화 테스트 통과.
- 체인코드 내 비결정적 코드(`new Date()`, `Math.random()`, 외부 HTTP) **0건**.
- `.gitignore` 점검 결과 개인키(`*_sk`, `.pem`), 절대경로, `.env` 커밋 이력 **0건**.
- MVP 알려진 한계(전역 `AND` 가용성 트레이드오프, 고아 파일 자동 GC 미구현)를 README에 명확히 기술.

---

## 7. 추천 GitHub 레포명 및 디스크립션

- **추천 레포명:** `porttrust-fabric-handover`
- **국문 디스크립션 (1줄):**  
  Hyperledger Fabric 2.5.17 기반 다기관 항만 화물 인수·인계 검증 시스템 — 조직별 API·개인키 분리, 보증/업무승인 분리, 동결 스냅샷(`payloadHash`), 배리어 MVCC 실증, 커밋 미확인(`PENDING`/`UNKNOWN`) 추적 및 오프체인 SHA-256 3상태 검증
- **영문 디스크립션 (1줄):**  
  Multi-org port cargo handover verification system on Hyperledger Fabric 2.5.17 with isolated per-org API/key containers, separated endorsement vs. business approval, frozen snapshot hashing, deterministic MVCC conflict reproduction, idempotent pending/unknown commit tracking, and off-chain SHA-256 verification.
