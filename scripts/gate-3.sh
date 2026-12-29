#!/usr/bin/env bash
# Gate 3: 새 네트워크에 API와 웹 화면을 띄우고 브라우저로 업무 흐름을 확인한다.
# 사용법: scripts/gate-3.sh [--keep]     --keep: 끝난 뒤 네트워크를 내리지 않는다.
# 브라우저는 CHROMIUM_PATH로 지정하거나, 없으면 scripts/gate-3 폴더에서 npx playwright-core install chromium 으로 설치한다.
# SCREENSHOT_DIR를 지정하면 주요 화면을 저장한다.
set -euo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/lib.sh"
begin_gate "$@"
"$ROOT/scripts/build-cc.sh"
(cd "$ROOT/frontend" && npm ci --no-audit --no-fund >/dev/null && npm test --silent) || die "frontend 테스트 실패"
(cd "$ROOT/scripts/gate-3" && npm ci --no-audit --no-fund >/dev/null)
"$ROOT/scripts/network-up.sh"
"$ROOT/scripts/deploy-cc.sh" "$ROOT/chaincode" porttrust 1.0
"$ROOT/scripts/api-up.sh"
"$ROOT/scripts/web-up.sh"
node "$ROOT/scripts/gate-3/check.mjs"
echo "[통과] Gate 3"
