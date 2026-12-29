# PortTrust

**터미널과 운송사가 각자의 노드로 같은 원장을 검증하는 항만 화물 인수·인계 시스템** (Hyperledger Fabric 2.5.17, TypeScript)

> Multi-org port cargo handover verification on Hyperledger Fabric: isolated per-org APIs and keys, dual approval over a frozen snapshot, deterministic MVCC conflict tests, and independent ledger comparison.

![6배속 시연](docs/demo/porttrust-demo-6x.gif)

[설명이 있는 전체 영상 보기(mp4)](docs/demo/porttrust-demo.mp4) · 위 그림은 같은 영상의 6배속입니다. 로컬 네트워크를 스크립트로 조작한 녹화이며, 컨테이너 번호·회사·계정·사진은 모두 가상입니다.

| 터미널: 할 일과 양측 비교를 한 화면에 | 운송 기사: 휴대폰 화면 | 관제: 양측 원장 비교 |
| :---: | :---: | :---: |
| <img src="docs/screens/approve.png" alt="터미널 담당자의 승인 화면" width="440"> | <img src="docs/screens/phone-check.png" alt="운송 기사의 현장 확인 화면" width="180"> | <img src="docs/screens/monitor.png" alt="관제 대시보드" width="440"> |

## 해결하려는 문제

컨테이너가 터미널에서 운송사로 넘어가는 순간 책임도 넘어갑니다. 파손이나 봉인 훼손으로 다툴 때 기록이 한쪽 회사의 DB에만 있으면, 그 회사가 기록을 고치지 않았다는 것을 상대에게 보이기 어렵습니다.

PortTrust에서는 두 회사가 원장을 각자 보관합니다. 모든 쓰기를 양쪽 노드가 실행해 보증해야 하고, 인계는 양쪽 담당자가 **같은 내용에** 승인해야 끝납니다. 완료된 기록은 고칠 수 없으며, 정정은 상대가 합의한 별도 기록으로만 남습니다.

## 구조

```mermaid
flowchart TB
  web["웹 화면 3종 · localhost:4000<br/>nginx, 키와 비밀번호 없음"]
  subgraph T["터미널 (TerminalOrgMSP)"]
    at["api-terminal<br/>터미널 키 · 요청 DB"]
    pt["peer0.terminal<br/>원장 + CouchDB"]
    et[("터미널 증빙<br/>쓰기: 터미널만")]
  end
  subgraph M["관제 (읽기 전용)"]
    am["api-monitor<br/>양 조직 감사자 키"]
  end
  subgraph C["운송사 (CarrierOrgMSP)"]
    ac["api-carrier<br/>운송사 키 · 요청 DB"]
    pc["peer0.carrier<br/>원장 + CouchDB"]
    ec[("운송사 증빙<br/>쓰기: 운송사만")]
  end
  ch["porttrust-channel<br/>Orderer 1대<br/>양측이 보증한 거래만 유효"]
  web --> at & am & ac
  at --> pt
  ac --> pc
  at --> et
  ac --> ec
  am -. "원장 해시를 각각 조회" .-> pt & pc
  pt & pc <--> ch
```

API 코드는 하나지만 컨테이너는 셋이고, 각자 자기 조직의 키와 저장소만 연결합니다. 상대 조직의 증빙은 읽기만 할 수 있습니다.

### 인계 흐름

```mermaid
stateDiagram-v2
  state "REGISTERED<br/>반출 등록" as R
  state "CARRIER_CHECKED<br/>현장 확인" as K
  state "PARTIALLY_APPROVED<br/>한쪽만 승인" as P
  state "HANDED_OVER<br/>인계 완료" as H
  state "DISPUTED<br/>이의 제기" as D
  state "CANCELLED<br/>취소" as X
  [*] --> R: 터미널
  R --> K: 배정된 기사
  R --> X: 터미널 취소
  R --> D: 현장 이상 발견
  K --> P: 첫 승인, 내용 동결
  P --> H: 상대 승인
  K --> D
  P --> D
  H --> D: 완료 후 오류 발견
  D --> H: 완료 유지에 합의
  D --> X: 취소에 합의
```

완료 유지 합의는 이미 완료됐던 인계에만 가능합니다.

## 핵심 기술

| 주제 | 구현 | 코드 |
| :--- | :--- | :--- |
| **보증과 승인의 분리** | Peer 보증은 실행 결과가 같다는 기술 검증이고, 인계 완료는 양측 담당자의 승인으로만 됩니다. 화면에서도 따로 표시합니다. | [contract.ts](chaincode/src/contract.ts) |
| **승인 대상 동결** | 첫 승인 때 내용을 정규화한 SHA-256(`payloadHash`)으로 고정합니다. 브라우저도 화면에 보이는 값으로 해시를 다시 계산합니다. | [payloadHash.ts](shared/src/payloadHash.ts) |
| **중복 배차 차단** | 컨테이너마다 잠금 키를 두어, 동시에 등록하면 Fabric의 MVCC 검증이 한 건만 남깁니다. | [ledger.ts](chaincode/src/ledger.ts) |
| **모르는 결과의 처리** | 제출 뒤 응답을 잃으면 실패로 단정하지 않고 `202`로 답하며, 거래 ID로 원장을 확인해 확정합니다. 다시 보내도 새 거래를 만들지 않습니다. | [transactions.ts](backend/src/transactions.ts), [reconciler.ts](backend/src/reconciler.ts) |
| **원장 독립 비교** | 관제가 양쪽 Peer에 각각 직접 물어 블록 해시와 `COMMIT_HASH`를 비교합니다. 한쪽이 응답하지 않으면 정상으로 표시하지 않습니다. | [monitor.ts](backend/src/monitor.ts) |
| **증빙 무결성** | 파일을 해시 이름으로 한 번만 쓰고 원장의 해시와 대조해 정상·변조·유실을 구분합니다. 변조된 파일은 덮어쓰지 않고, 해시가 맞는 사진만 화면에 내보냅니다. | [evidence.ts](backend/src/evidence.ts) |

## 실행

**준비:** Linux x86_64 또는 WSL2, Docker와 Compose v2(메모리 8GB 이상 권장), Node.js 22.12.0 이상, `git` `curl` `jq` `openssl`. 포트 4000–4003, 5984, 7050, 7051, 7053, 7054, 7984, 8054, 9051, 9054를 이 PC에서만 접속되게 엽니다. WSL2에서는 `/mnt/c`가 아닌 홈 폴더 아래에 받고, Docker Desktop의 WSL Integration을 켜고, Windows용이 아닌 Linux용 Node.js를 WSL2 안에 설치합니다.

```bash
git clone -c core.autocrlf=false https://github.com/jeonking80/PortTrust.git && cd PortTrust
```
```bash
./scripts/install-pinned.sh
```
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
```bash
./scripts/web-up.sh
```

비밀번호는 처음 실행할 때 무작위로 만들어 `network/demo-accounts.txt`에 저장합니다.

| 화면 | 계정 |
| :--- | :--- |
| [터미널 포털](http://localhost:4000/terminal) | `operator01` |
| [운송사 포털](http://localhost:4000/carrier) | `driver01`(배정 기사), `driver02`(배정되지 않은 기사) |
| [관제 대시보드](http://localhost:4000/monitor) | `auditor01`(읽기 전용) |

끝나면 정리합니다. **원장, 키, 증빙, 비밀번호를 모두 지웁니다.**
```bash
./scripts/network-down.sh
```

회사 프록시 때문에 인증서 오류가 나면 각 명령 앞에 `NPM_CAFILE=<CA PEM 경로>`를 붙입니다.

## 검증

`scripts/gate-4.sh`가 새 네트워크를 만들어 아래 7가지를 자동으로 확인합니다(약 5분, [준비](docs/stage-4.md#실행)).

| # | 시나리오 | 결과 | 증적 |
| :---: | :--- | :--- | :--- |
| 1 | 한쪽 승인, 한쪽 Peer 보증 | 승인 한 건으로는 미완료. 단일 보증은 커밋 검증 코드 10으로 무효 | [승인](docs/evidence/gate-4/1a-single-approval.json) · [보증](docs/evidence/gate-4/1b-endorsement-policy-failure.json) |
| 2 | 인증·권한·상태 규칙 위반 54가지 | 모두 정해진 HTTP·오류 코드로 거부, 원장 불변 | [결과](docs/evidence/gate-4/2-rejections.json) |
| 3 | 동시 승인·동시 등록 | 두 거래가 모두 보증을 받은 뒤 제출시켜 10회 모두 1건 성공, 1건 MVCC 충돌(코드 11) | [승인](docs/evidence/gate-4/3a-mvcc-approval.json) · [등록](docs/evidence/gate-4/3b-mvcc-container.json) |
| 4 | 증빙 변조와 유실 | 1바이트 추가를 탐지하고 덮어쓰기를 거부 | [결과](docs/evidence/gate-4/4-evidence-integrity.json) |
| 5 | Peer 중단, 응답 유실, 강제 종료 | 완료로 잘못 표시하지 않고 복구 뒤 확정 | [블록 높이](docs/evidence/gate-4/5-peer-outage.json) · [만료](docs/evidence/gate-4/5c-expiry.json) |
| 6 | 양측 원장 비교 | 블록 52개 전부 일치. 원장 분기는 모의 응답으로 확인 | [상태](docs/evidence/gate-4/6a-matched.json) · [화면](docs/evidence/gate-4/6b-dashboard-unavailable.png) |
| 7 | 정정 제안과 합의 | 자기 승인·중복 제안 차단, 원본 불변 | [완료 유지](docs/evidence/gate-4/7a-confirm-handover.json) · [합의 취소](docs/evidence/gate-4/7b-cancel-by-agreement.json) |

단위·화면 테스트는 243건입니다(공용 23, 체인코드 78, API 93, 화면 49).

**장애 시험이 찾아낸 결함:** 한쪽 Peer만 재시작하면 진행 중이던 인계의 승인이 계속 실패했습니다. 켜져 있던 Peer는 캐시에서, 재시작한 Peer는 CouchDB에서 상태를 읽어 JSON 키 순서가 달랐고, 그래서 보증 결과의 바이트가 어긋났습니다. 원장에 쓰는 값을 정규화해 고쳤습니다([과정](docs/stage-4.md#이-단계에서-찾아-고친-결함)).

공개 전 점검(전체 Git 이력의 비밀값·개인 경로, 버전 고정, 체인코드의 비결정적 코드)은 `scripts/audit.sh`가 합니다([결과](docs/evidence/audit.log)).

## 알려진 한계

- **한쪽 Peer가 멈추면 양쪽 모두 쓸 수 없습니다.** 모든 쓰기에 양측 보증(`AND`)이 필요해 신규 등록도 `503`으로 실패합니다. 실운영이라면 등록은 단일 보증으로 풀고 인계 확정만 양측 보증으로 묶어야 합니다.
- **부인방지는 기관 수준입니다.** 개인키를 조직의 API 서버가 보관하고 대신 서명하므로, 담당자 개인이 직접 서명했다는 증명은 아닙니다.
- **커밋 이후 CouchDB를 직접 고친 것은 탐지하지 못합니다.** `COMMIT_HASH`는 커밋 시점에 계산된 값입니다.
- **원장에 등록되지 않은 채 남은 증빙 파일을 자동으로 지우지 않습니다.**
- **Orderer와 조직별 Peer가 1대씩이라** 고가용성 구성이 아닙니다. 로그인도 HTTPS와 시도 횟수 제한이 없는 로컬 시연용입니다.
- **최신 화면은 Linux 클라우드 컨테이너에서만 확인했습니다.** WSL2 + Docker Desktop에서는 화면 개편 전 버전으로 Gate 0a·3·4를 통과했습니다([범위](docs/stage-5.md#wsl2--docker-desktop-확인)). 브라우저는 Chromium만 확인했습니다.

## 저장소 안내

| 위치 | 내용 |
| :--- | :--- |
| `chaincode/` · `shared/` | 체인코드, 그리고 API·화면과 함께 쓰는 해시·검증 규칙 |
| `backend/` · `frontend/` | 분리 API 3기([OpenAPI](backend/openapi.yaml)), React 화면 3종 |
| `network/` · `scripts/` | 네트워크 정의, 실행·검증 스크립트 |
| `tests/` | 실제 네트워크에서 도는 시나리오 시험 |
| [`docs/`](docs) | 단계별 설명과 증적: [0a](docs/stage-0a.md) · [0b](docs/stage-0b.md) · [1](docs/stage-1.md) · [2](docs/stage-2.md) · [3](docs/stage-3.md) · [4](docs/stage-4.md) · [5](docs/stage-5.md) |
| [기획서 v2.4](PortTrust_포트폴리오_기획서_v2.4.md) | 요구사항, 상태 머신, 설계 근거와 변경 이력 |
