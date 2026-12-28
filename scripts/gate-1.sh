#!/usr/bin/env bash
# Gate 1: 단위테스트와 빌드 후 업무 체인코드를 새 네트워크에 배포해 확인한다.
# 사용법: scripts/gate-1.sh [--keep]     --keep: 끝난 뒤 네트워크를 내리지 않는다.
set -euo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/lib.sh"
begin_gate "$@"
"$ROOT/scripts/build-cc.sh"
"$ROOT/scripts/network-up.sh"
"$ROOT/scripts/deploy-cc.sh" "$ROOT/chaincode" porttrust 1.0
run_check gate-1/check.mjs
echo "[통과] Gate 1"
