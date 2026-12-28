#!/usr/bin/env bash
# Gate 0b: 커스텀 네트워크를 새로 만들고 점검용 체인코드로 검증한다.
# 사용법: scripts/gate-0b.sh [--keep]     --keep: 끝난 뒤 네트워크를 내리지 않는다.
# 기존 PortTrust 네트워크가 있으면 원장을 지우지 않도록 중단한다.
set -euo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/lib.sh"
KEEP=no; [ "${1:-}" = "--keep" ] && KEEP=yes
precheck
[ ! -e "$NET/channel-artifacts/.ready" ] || die "이미 만든 네트워크가 있습니다. 지워도 되면 scripts/network-down.sh 를 먼저 실행하세요."
if [ -n "${NPM_CAFILE:-}" ]; then
  [ -r "$NPM_CAFILE" ] || die "NPM_CAFILE을 읽을 수 없습니다: $NPM_CAFILE"
  export NPM_CAFILE="$(realpath "$NPM_CAFILE")"
  export NPM_CONFIG_CAFILE="$NPM_CAFILE"
fi

cleanup() {
  local rc=$?
  if [ $rc -ne 0 ]; then
    echo "[실패] 종료 코드 $rc" >&2
    if docker inspect peer0.terminal >/dev/null 2>&1; then
      echo "peer0.terminal 로그 마지막 부분:" >&2
      docker logs --tail 15 peer0.terminal 2>&1 | sed 's/^/  /' >&2 || true
    fi
  fi
  [ "$KEEP" = yes ] || "$ROOT/scripts/network-down.sh" || true
}
trap cleanup EXIT

# 1. 모든 이미지가 정확한 패치 버전으로 고정됐는지 확인
ensure_env
IMAGES="$(compose config --images; echo "$API_NODE_IMAGE"; compose config | sed -n 's/.*CORE_CHAINCODE_NODE_RUNTIME: //p')"
FLOATING="$(grep -vE ':[0-9]+\.[0-9]+\.[0-9]+(-[a-z0-9.]+)?$' <<<"$IMAGES" || true)"
[ -z "$FLOATING" ] || die "부동 태그가 있습니다: $FLOATING"
ok "네트워크 정의의 이미지 버전 고정: $(sort -u <<<"$IMAGES" | tr '\n' ' ')"

# 2. 네트워크와 점검용 체인코드
"$ROOT/scripts/network-up.sh"
"$ROOT/scripts/deploy-cc.sh" "$ROOT/scripts/gate-0b/probe-chaincode" probe 1.0

# 3. 실행 중인 버전
net_ps() { docker ps --filter network=porttrust_net --format "$1"; }
echo "== 실행 중인 컨테이너"
net_ps '{{.Names}}  {{.Image}}' | sed -E 's/(probe_1\.0)-[0-9a-f-]+/\1/g' | sort
FLOATING="$(net_ps '{{.Image}}' | grep -E ':latest$|:2\.5$' || true)"
[ -z "$FLOATING" ] || die "부동 태그 사용: $FLOATING"
for org in terminal carrier; do
  RUNTIME="$(docker exec "peer0.$org" printenv CORE_CHAINCODE_NODE_RUNTIME)"
  [ "$RUNTIME" = "hyperledger/fabric-nodeenv:$FABRIC_NODEENV_VERSION" ] || die "peer0.$org 체인코드 런타임 불일치: $RUNTIME"
  CC="$(net_ps '{{.Names}}' | grep -m1 "^dev-peer0\.$org-" || true)"
  [ -n "$CC" ] || die "$org 체인코드 컨테이너가 없습니다."
  SHIM="$(docker exec "$CC" node -p 'require("/usr/local/src/node_modules/fabric-shim/package.json").version')"
  [ "$SHIM" = "$FABRIC_CHAINCODE_NODE_VERSION" ] || die "$org fabric-shim 버전 불일치: $SHIM"
  ok "$org 체인코드 런타임 $RUNTIME, fabric-shim $SHIM"
done

# 4. API 베이스 이미지 안에서 검증
(cd "$ROOT/scripts/gate-0b" && npm ci --omit=optional --no-audit --no-fund >/dev/null)
echo "== Gateway 검증 ($API_NODE_IMAGE)"
docker run --rm --network porttrust_net -e CHANNEL="$CHANNEL" -e CRYPTO_DIR=/crypto \
  -v "$ORGS:/crypto:ro" -v "$ROOT/scripts/gate-0b:/app:ro" -w /app "$API_NODE_IMAGE" node check.mjs
echo "[통과] Gate 0b"
