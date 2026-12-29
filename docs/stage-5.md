# Stage 5: 공개 문서와 공개 전 점검

| 산출물 | 위치 |
| :--- | :--- |
| 공개 README(구조도·상태도 포함) | [README.md](../README.md) |
| 공개 전 점검 | `scripts/audit.sh`, [결과](evidence/audit.log) |
| 클린 클론 실행 기록 | [clean-clone.log](evidence/clean-clone.log) |

## 공개 전 점검

```bash
./scripts/audit.sh
```
- **Git 전체 이력:** 모든 브랜치의 모든 커밋에서 개인키·인증서·DB·`.env`·비밀번호 파일의 경로와 내용, 토큰 형식, 개인 절대경로를 찾습니다. 네트워크가 있으면 지금 쓰는 비밀번호와 토큰의 값도 대조합니다.
- **`.gitignore`:** 비밀·생성물 경로 17종이 실제로 무시되는지, 무시해야 할 파일이 이미 추적 중이지 않은지 봅니다.
- **버전:** 이미지의 떠 있는 태그와 npm의 버전 범위를 찾습니다.
- **체인코드:** 현재 시각·난수·외부 호출을 찾습니다. 쓰기 함수가 리치 쿼리로 판단하지 않는다는 것은 코드 검색만으로 알 수 없으므로, 체인코드 단위 테스트가 모든 쓰기에서 쿼리 호출이 0번인지 실행 중에 확인합니다.

임시 사본에 위반을 심었을 때 해당 항목이 모두 실패했습니다. 커밋했다가 지운 개인키도 찾았습니다.

## 완료 기준(기획서 6.2) 대조

| 기준 | 상태 | 근거 |
| :--- | :--- | :--- |
| 클린 클론 후 README 명령만으로 네트워크와 API 3기 기동 | Linux에서 확인 | [clean-clone.log](evidence/clean-clone.log). Docker 이미지는 이미 받아 둔 상태 |
| 부동 태그 0건 | 확인 | [audit.log](evidence/audit.log), Gate 0b의 실행 중 이미지 점검 |
| `api-terminal`에 운송사 키가 없고 운송사 증빙에 쓸 수 없음 | 확인 | [Gate 2](evidence/gate-2.log) |
| 로그인·계정 고정 매핑·사용자별 요청 번호 분리 | 확인 | [Gate 2](evidence/gate-2.log), [Gate 4](evidence/gate-4.log) |
| 필수 시나리오 7종 | 확인 | [Stage 4](stage-4.md) |
| 비결정적 코드, 리치 쿼리 기반 판단 0건 | 확인 | [audit.log](evidence/audit.log), 체인코드 단위 테스트 |
| 개인키·절대경로·`.env`·DB 커밋 이력 0건 | 확인 | [audit.log](evidence/audit.log) |
| 알려진 한계를 README에 명시 | 확인 | [README](../README.md#알려진-한계) |
| WSL2 + Docker Desktop 실행 | Stage 4 커밋으로 확인 | [아래 기록](#wsl2--docker-desktop-확인). 화면 개편 뒤의 버전은 미확인 |

## WSL2 + Docker Desktop 확인

2026-12-29에 검수자(Gemini)가 사용자 PC에서 `96b6c55`(Stage 4)로 실행하고 보고한 결과입니다. 원본 로그는 이 저장소에 없습니다.

| 항목 | 결과 |
| :--- | :--- |
| 환경 | WSL2 Ubuntu 26.04 LTS, Docker Desktop(Server 29.9.2, Compose v5.6.1), 메모리 약 23GB |
| `install-pinned.sh`, 브라우저 설치 | 통과(62초, 19초) |
| Gate 0a | 통과(121초) |
| Gate 3 | 통과(198초) |
| Gate 4 | 통과(356초), 블록 53개 전부 일치 |

- `network/`, 체인코드 소스, `shared/`는 그 뒤로 바뀌지 않았습니다. **화면 개편과 사진 조회 API가 들어간 버전은 WSL2에서 아직 실행하지 않았습니다.**
- Gate 0b·1·2는 따로 실행하지 않았습니다.
- 필요했던 준비: Docker Desktop의 WSL Integration에서 해당 Ubuntu를 켜고, WSL2 안에 Linux용 Node.js 22와 `jq`를 설치합니다. 없으면 Windows의 `npm`이 대신 실행될 수 있습니다.

## Stage 4 검수 의견 반영
- `S4-S1`: `gate-4.sh`는 함께 돌리는 설치·테스트가 모두 끝난 뒤 실패를 판단합니다.

## Stage 5 검수 의견 반영
- `S5-S1`: `audit.sh`를 `network-up.sh`와 `api-up.sh` 사이에 실행하면 계정 파일이 없어 중단되던 것을 고쳤습니다.

## 결과 (2026-12-29, Linux 클라우드 컨테이너)
- 새로 받은 폴더에서 README의 "실행" 명령을 그대로 실행해 1분 안에 화면까지 떴고, 정리 명령 뒤 컨테이너와 볼륨이 남지 않았습니다. 커밋 직전의 작업본으로 실행했으며 이후 실행 절차는 바뀌지 않았습니다. 이 환경의 프록시 때문에 `NPM_CAFILE`을 지정했습니다.
- `gate-4.sh`와 체인코드 테스트를 고쳤으므로 Gate 4를 다시 실행해 통과했습니다([로그](evidence/gate-4-stage-5.log)). 실행되는 제품 코드는 Stage 4와 같습니다.
- 공개 전 점검은 네트워크가 떠 있는 상태에서 실행해 실제 비밀번호·토큰까지 대조했습니다.
- 이후 화면을 개편하면서([내용](stage-3.md#화면-개편-2026-12-29)) 점검을 다시 실행했습니다. 실행 절차는 같습니다.
