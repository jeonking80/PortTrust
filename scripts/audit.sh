#!/usr/bin/env bash
# 공개 전 점검: Git 전체 이력의 비밀값·개인 경로, .gitignore, 버전 고정, 체인코드 결정론.
# 사용법: scripts/audit.sh     네트워크가 없어도 되며, 문제가 있으면 1로 끝난다. 화면에 비밀값을 출력하지 않는다.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."
FAILED=0
report() { # 항목 발견내용
  local count=0; [ -z "$2" ] || count="$(wc -l <<<"$2")"
  if [ "$count" = 0 ]; then echo "[확인] $1: 0건"; else echo "[실패] $1: ${count}건"; sed 's/^/  /' <<<"$2" | cut -c1-200; FAILED=1; fi
}
[ "$(git rev-parse --is-shallow-repository)" = false ] || { echo "[실패] 전체 이력이 필요합니다: git fetch --unshallow" >&2; exit 1; }

# 1. 전체 이력 (모든 브랜치·태그)
mapfile -t COMMITS < <(git rev-list --all)
PATHS="$(git -c core.quotePath=false log --all --format= --name-only | sort -u | sed '/^$/d')"
echo "[범위] 커밋 ${#COMMITS[@]}개, 이력에 나온 파일 경로 $(wc -l <<<"$PATHS")개"
report "이력의 개인키·인증서·DB·환경 파일·생성물" "$(grep -E \
  '(_sk|\.(pem|key|crt|p12|pfx|db|db-journal|db-wal|block))$|(^|/)\.env(\.|$)|(^|/)demo-accounts\.txt$|(^|/)(keys|wallet|organizations|channel-artifacts|node_modules|dist|\.fabric)/' \
  <<<"$PATHS" | grep -vE '(^|/)\.env\.example$|\.pem\.example$' || true)"
history() { git -c core.quotePath=false grep -IlE "$1" "${COMMITS[@]}" -- 2>/dev/null | cut -d: -f2- | sort -u || true; }
report "이력의 개인키 본문" "$(history 'BEGIN [A-Z ]*PRIVATE KEY')"
report "이력의 접근 토큰 형식" "$(history 'gh[pousr]_[A-Za-z0-9]{30}|github_pat_[A-Za-z0-9]|AKIA[0-9A-Z]{16}|xox[abp]-[0-9]|sk-[A-Za-z0-9_-]{30}|eyJ[A-Za-z0-9_-]{20,}\.eyJ')"
# 규칙을 설명하는 '/home/<user>', 'C:\Users\...'는 실제 경로가 아니므로 걸리지 않는다.
report "이력의 개인 절대경로" "$(history '[A-Za-z]:\\\\?Users\\\\?[A-Za-z0-9]|/home/[A-Za-z0-9]|/Users/[A-Za-z0-9]|/mnt/[a-z]/[A-Za-z0-9]|/root/[A-Za-z0-9.]')"
if [ -f network/.env ]; then
  # 계정 파일은 api-up.sh가 만들므로 그 전에는 없을 수 있다.
  VALUES="$(sed 's/^[^=]*=//' network/.env; if [ -f network/demo-accounts.txt ]; then awk '{print $3}' network/demo-accounts.txt; fi)"
  LEAKED="$(git -c core.quotePath=false grep -IlF -f <(sed '/^$/d' <<<"$VALUES") "${COMMITS[@]}" -- 2>/dev/null | cut -d: -f2- | sort -u || true)"
  report "지금 쓰는 비밀번호·토큰이 이력에 있는지" "$LEAKED"
else
  echo "[생략] 지금 쓰는 비밀번호·토큰이 이력에 있는지: 네트워크가 없음"
fi

# 2. .gitignore
report "추적 중인데 .gitignore에 걸리는 파일" "$(git ls-files -ci --exclude-standard)"
MISSED=""
for f in network/.env .env .env.local network/demo-accounts.txt network/organizations/peerOrganizations/terminal/users/u/msp/keystore/x_sk \
  network/channel-artifacts/newest.block keys/a.txt wallet/a.id any/server.key any/ca.pem any/requests.db any/requests.db-wal \
  storage/evidence/a.jpg .fabric/a tests/results/a.json backend/node_modules/a chaincode/dist/index.js coverage/a; do
  git check-ignore -q --no-index "$f" || MISSED+="$f"$'\n'
done
report "커밋될 수 있는 비밀·생성물 경로" "${MISSED%$'\n'}"

# 3. 버전 고정
report "떠 있는 이미지 태그" "$(git grep -nE '(image|FROM|_IMAGE).*(:latest|fabric-[a-z]+:2\.5|fabric-ca:1\.5)([^.0-9]|$)' -- network backend frontend 'scripts/versions.env' || true)"
report "범위로 지정한 npm 버전" "$(git ls-files '*package.json' | xargs node -e '
  for (const f of process.argv.slice(1)) { const p = JSON.parse(require("fs").readFileSync(f));
    for (const [n, v] of Object.entries({ ...p.dependencies, ...p.devDependencies })) if (!/^\d+\.\d+\.\d+$/.test(v)) console.log(`${f}: ${n} ${v}`); }')"

# 4. 체인코드. 쓰기 함수가 리치 쿼리를 쓰지 않는 것은 chaincode 단위 테스트가 실행 중에 확인한다.
report "체인코드의 현재 시각·난수·외부 호출" "$(git grep -nE 'new Date\(|Date\.now|Math\.random|random(UUID|Bytes)|\bfetch\(|https?\.|axios|setTimeout|process\.(env|hrtime)|performance\.' -- chaincode/src shared/src || true)"

[ $FAILED = 0 ] && echo "[통과] 공개 전 점검"
exit $FAILED
