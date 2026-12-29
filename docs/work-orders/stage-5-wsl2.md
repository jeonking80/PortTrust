# 작업지시서: WSL2 전체 확인 (IDE 에이전트용)

- **목적:** Linux 클라우드 컨테이너에서 통과한 README 절차와 Gate 0a~4가 개발 PC(WSL2 + Docker Desktop)에서도 되는지 확인한다. [Stage 0a 작업지시서](stage-0a-wsl2.md)를 대신한다.
- **환경:** WSL2 Ubuntu 터미널. PowerShell에서 실행하지 않는다.
- **하지 말 것:** 스크립트 수정, `docker system prune` 같은 전체 정리, 생성된 키·`network/.env`·`network/demo-accounts.txt` 커밋이나 업로드.
- **진행 상황:** 완료. `5c5bacc`로 모든 완료 기준을 통과했다([기록](../stage-5.md#wsl2--docker-desktop-확인)).

## 순서
0. 준비. Docker Desktop의 Settings → Resources → WSL Integration에서 사용할 Ubuntu를 켠다. WSL2 안에 Linux용 Node.js 22(`v22.24.0`)와 `jq`를 설치한다. 아래 결과가 `/mnt/c/`로 시작하면 Windows용이 잡힌 것이므로 Linux 경로를 `PATH` 앞에 둔다.
   ```bash
   command -v node npm jq docker
   ```
1. 사전 확인. 메모리가 7000MB 미만이면 `.wslconfig`에 `memory=8GB`를 설정한다. `wsl --shutdown`은 열려 있는 작업을 끊으므로 사용자에게 먼저 확인한다.
   ```bash
   uname -m; node -v; docker version --format '{{.Server.Version}}'; docker info --format '{{.MemTotal}}'
   ```
2. 떠 있는 컨테이너 확인. `peer0.*`, `orderer.*`, `ca.*`, `ca_*`, `couchdb*`, `api-*`가 있으면 **중단하고 사용자에게 묻는다.**
   ```bash
   docker ps --format '{{.Names}} {{.Ports}}'
   ```
3. 새로 받는다. 폴더가 이미 있으면 지우지 말고 다른 이름을 쓴다.
   ```bash
   git clone -c core.autocrlf=false https://github.com/jeonking80/PortTrust.git ~/projects/porttrust-check && cd ~/projects/porttrust-check
   ```
4. README의 "실행" 명령을 `install-pinned.sh`부터 `web-up.sh`까지 차례로 실행하고, 브라우저에서 세 화면에 로그인한 뒤 `network-down.sh`로 정리한다.
5. 브라우저를 설치하고 관문을 차례로 실행한다. 하나라도 실패하면 멈춘다(전체 약 15분).
   ```bash
   (cd scripts/gate-3 && npm ci && npx playwright-core install --with-deps chromium)
   ```
   `sudo`를 쓸 수 없는 계정이면 `libnss3`, `libnspr4`, `libasound2t64`가 설치되어 있는지 확인하고 `--with-deps`를 뺀다.
   ```bash
   for g in 0a 0b 1 2 3 4; do ./scripts/gate-$g.sh > /tmp/porttrust-gate-$g.log 2>&1 || { echo "실패: $g"; break; }; tail -n 3 /tmp/porttrust-gate-$g.log; done
   ```

## 완료 기준
- 4번에서 세 화면이 열리고 관제가 `MATCHED`이다.
- 5번에서 `[통과] Gate`가 6번 나온다.
- 실행 후 `docker ps -a`에 이번에 만든 컨테이너가 남아 있지 않다.

## 보고 (Supermemory `porttrust` space)
- 1번 출력값, 관문별 통과 여부와 걸린 시간
- 실패하면 해당 로그의 마지막 40줄. 임의로 고치지 말고 원인 추정과 함께 보고한다. 개인키·토큰·비밀번호·개인 경로는 올리지 않는다.
