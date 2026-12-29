#!/usr/bin/env bash
# Gate 2: 새 네트워크에 분리 API 3기를 띄우고 업무 흐름, 격리, 장애 복구를 확인한다.
# 사용법: scripts/gate-2.sh [--keep]     --keep: 끝난 뒤 네트워크를 내리지 않는다.
set -euo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/lib.sh"
begin_gate "$@"
"$ROOT/scripts/build-cc.sh"
(cd "$ROOT/backend" && npm ci --no-audit --no-fund >/dev/null && npm test --silent) || die "backend 테스트 실패"
"$ROOT/scripts/network-up.sh"
"$ROOT/scripts/deploy-cc.sh" "$ROOT/chaincode" porttrust 1.0
# 만료까지 기다리는 시간을 줄인다(기본 180초).
TX_RECONCILE_TIMEOUT_SEC=10 "$ROOT/scripts/api-up.sh"
node "$ROOT/scripts/gate-2/check.mjs"
echo "[통과] Gate 2"
