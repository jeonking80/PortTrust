#!/usr/bin/env bash
# Gate 4: 새 네트워크에서 필수 검증 시나리오 7종(기획서 4절)을 자동으로 확인한다.
# 사용법: scripts/gate-4.sh [--keep]     --keep: 끝난 뒤 네트워크를 내리지 않는다.
# 브라우저 지정은 gate-3.sh와 같다. 시나리오별 결과와 관제 화면은 tests/results에 남는다.
set -euo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/lib.sh"
begin_gate "$@"
rm -rf "$ROOT/tests/results"
"$ROOT/scripts/build-cc.sh"
# 서로 겹치지 않는 준비 작업은 네트워크를 만드는 동안 함께 한다.
(cd "$ROOT/backend" && npm ci --no-audit --no-fund >/dev/null && npm test --silent) & BACKEND=$!
(cd "$ROOT/frontend" && npm ci --no-audit --no-fund >/dev/null && npm test --silent) & FRONTEND=$!
(cd "$ROOT/scripts/gate-3" && npm ci --no-audit --no-fund >/dev/null) & BROWSER=$!
"$ROOT/scripts/network-up.sh"
"$ROOT/scripts/deploy-cc.sh" "$ROOT/chaincode" porttrust 1.0
# 하나가 실패해도 나머지 설치가 중간에 끊기지 않게 모두 끝난 뒤 판단한다.
FAILED=""
wait $BACKEND || FAILED+=" backend"
wait $FRONTEND || FAILED+=" frontend"
wait $BROWSER || FAILED+=" 브라우저 도구"
[ -z "$FAILED" ] || die "설치 또는 테스트 실패:$FAILED"
# 만료(기본 180초)와 동기화 정체(기본 30초)까지 기다리는 시간을 줄인다.
TX_RECONCILE_TIMEOUT_SEC=10 SYNC_STALL_THRESHOLD_SEC=5 "$ROOT/scripts/api-up.sh"
"$ROOT/scripts/web-up.sh"

cd "$ROOT/backend"
npx --no-install tsc -p ../tests/tsconfig.json
scenario() { npx --no-install jest -c ../tests/jest.config.js "$@" --verbose --reporters=default; }
scenario unit single-approval access-and-state mvcc-barrier evidence-integrity correction-approval
# 컨테이너를 멈추는 시험은 다른 시험이 끝난 뒤 따로 한다.
scenario failure-recovery
"$ROOT/scripts/verify-ledger-sync.sh"
echo "[통과] Gate 4"
