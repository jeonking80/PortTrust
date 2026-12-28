# 작업지시서: Stage 0a WSL2 확인 (IDE 에이전트용)

- **목적:** 클라우드 컨테이너에서 통과한 Gate 0a가 개발 PC(WSL2 + Docker Desktop)에서도 통과하는지 확인한다.
- **환경:** WSL2 Ubuntu 터미널. PowerShell에서 실행하지 않는다.
- **하지 말 것:** 스크립트의 버전 변경, `docker system prune` 같은 전체 정리, `.fabric/`·개인키·`.pem` 커밋.

## 순서
1. 사전 확인. 메모리가 7000MB 미만이면 `.wslconfig`에 `memory=8GB`를 설정한다. WSL 재시작(`wsl --shutdown`)은 열려 있는 작업이 끊기므로 사용자에게 먼저 확인한다.
   ```bash
   uname -m; node -v; docker version --format '{{.Server.Version}}'; docker info --format '{{.MemTotal}}'
   ```
2. 떠 있는 컨테이너 확인. `peer0.*`, `orderer.*`, `ca_*`, `couchdb0/1`이 이미 있으면 **중단하고 사용자에게 묻는다.** 관문 스크립트가 표준 `test-network`를 내리기 때문이다.
   ```bash
   docker ps --format '{{.Names}} {{.Ports}}'
   ```
3. 저장소를 WSL2 홈 아래에 준비하고(`/mnt/c` 금지) 줄바꿈 변환을 끈다.
   ```bash
   git clone -c core.autocrlf=false https://github.com/jeonking80/PortTrust.git ~/projects/porttrust
   ```
   Stage 0a가 아직 `main`에 없으면 `claude/festive-faraday-rlwrq8` 브랜치를 체크아웃한다.
4. 저장소 폴더에서 설치 후 관문을 실행한다.
   ```bash
   ./scripts/install-pinned.sh 2>&1 | tee /tmp/porttrust-install.log
   ```
   ```bash
   ./scripts/gate-0a.sh 2>&1 | tee /tmp/porttrust-gate-0a.log
   ```

## 완료 기준
- 마지막 줄이 `[통과] Gate 0a`이다.
- 실행 후 `docker ps -a`에 이번에 만든 컨테이너가 남아 있지 않다.

## 보고 (Supermemory `porttrust` space)
- 통과 여부, 1번 출력값, 관문 로그의 `[확인]`·`[통과]` 줄
- 실패하면 마지막 40줄. 임의로 고치지 말고 원인 추정과 함께 보고한다. 개인키·토큰·개인 경로는 올리지 않는다.
