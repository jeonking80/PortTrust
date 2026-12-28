#!/usr/bin/env bash
# Gate 0a: 표준 test-network(Org1/Org2)를 고정 버전으로 띄우고 첫 거래를 검증한다.
# 사용법: scripts/gate-0a.sh [--keep]     --keep: 끝난 뒤 네트워크를 내리지 않는다.
# 사내 프록시 등으로 npm에 추가 CA가 필요하면 NPM_CAFILE=<PEM 경로>를 지정한다.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
source "$ROOT/scripts/versions.env"
WORK="${PORTTRUST_FABRIC_HOME:-$ROOT/.fabric}"
SAMPLES="$WORK/fabric-samples"
TN="$SAMPLES/test-network"
CHANNEL=gate0a
NETLOG="$WORK/gate-0a-network.log"
KEEP=no; [ "${1:-}" = "--keep" ] && KEEP=yes

die() { echo "[실패] $*" >&2; exit 1; }
ok() { echo "[확인] $*"; }
for c in docker npm; do command -v "$c" >/dev/null || die "$c 명령이 없습니다."; done
docker info >/dev/null 2>&1 || die "Docker에 연결할 수 없습니다."
[ -x "$SAMPLES/bin/peer" ] || die "먼저 scripts/install-pinned.sh 를 실행하세요."
export PATH="$SAMPLES/bin:$PATH" FABRIC_CFG_PATH="$SAMPLES/config"

# Peer가 체인코드 이미지를 빌드하며 남기는 중간 컨테이너. network.sh down은 이를 지우지 않는다.
# 막 기동 중인 체인코드 컨테이너(dev-peer...)는 제외한다.
build_leftovers() {
  docker ps -a --no-trunc --filter status=created --filter label=org.hyperledger.fabric.chaincode.type=NODE \
    --format '{{.ID}} {{.Names}}' | awk '$2 !~ /^dev-peer/ {print $1}' | sort
}
remove_new_leftovers() {
  local id image
  for id in $(comm -13 <(echo "$LEFTOVERS_BEFORE") <(build_leftovers)); do
    image="$(docker inspect --format '{{.Image}}' "$id")"
    docker rm "$id" >/dev/null
    docker rmi "$image" >/dev/null 2>&1 || true  # 다른 이미지가 참조 중이면 남긴다.
  done
}

cleanup() {
  local rc=$?
  if [ $rc -ne 0 ]; then
    echo "[실패] 종료 코드 $rc. 네트워크 로그($NETLOG)와 Peer 로그의 마지막 부분:" >&2
    tail -n 20 "$NETLOG" 2>/dev/null | sed 's/^/  /' >&2 || true
    docker logs --tail 15 peer0.org1.example.com 2>&1 | sed 's/^/  /' >&2 || true
  fi
  [ "$KEEP" = yes ] || (cd "$TN" && ./network.sh down >/dev/null 2>&1) || true
  remove_new_leftovers || true
}

# 호스트의 npm(여기와 deployCC, npm ci)에도 같은 CA를 적용한다. 환경변수가 .npmrc보다 우선한다.
if [ -n "${NPM_CAFILE:-}" ]; then
  [ -r "$NPM_CAFILE" ] || die "NPM_CAFILE을 읽을 수 없습니다: $NPM_CAFILE"
  export NPM_CONFIG_CAFILE="$(realpath "$NPM_CAFILE")"
fi

# 1. 표준 샘플 체인코드 준비. 샘플의 npm-shrinkwrap.json은 fabric-shim 2.5.6이므로 고정 버전으로 올린다.
CC="$WORK/gate0a-chaincode"
rm -rf "$CC"
cp -R "$SAMPLES/asset-transfer-basic/chaincode-typescript" "$CC"
(cd "$CC" && npm install --save-exact --no-audit --no-fund \
  "fabric-contract-api@$FABRIC_CHAINCODE_NODE_VERSION" "fabric-shim@$FABRIC_CHAINCODE_NODE_VERSION" >/dev/null)
if [ -n "${NPM_CAFILE:-}" ]; then
  cp "$NPM_CONFIG_CAFILE" "$CC/npm-ca.pem"
  echo "cafile=/chaincode/output/npm-ca.pem" > "$CC/.npmrc"
fi

# 2. 네트워크 기동(CA + CouchDB) → 채널 → 체인코드
LEFTOVERS_BEFORE="$(build_leftovers)"
trap cleanup EXIT
cd "$TN"
./network.sh down >/dev/null 2>&1 || true
./network.sh up createChannel -c "$CHANNEL" -ca -s couchdb >"$NETLOG" 2>&1
ok "네트워크 기동·채널 생성 ($CHANNEL, Fabric CA + CouchDB)"
./network.sh deployCC -c "$CHANNEL" -ccn basic -ccp "$CC" -ccl typescript \
  -ccep "AND('Org1MSP.peer','Org2MSP.peer')" >>"$NETLOG" 2>&1
ok "체인코드 배포, 보증 정책 AND('Org1MSP.peer','Org2MSP.peer')"

# 3. 실제로 실행 중인 버전 확인 (같은 PC의 다른 프로젝트 컨테이너는 제외)
net_ps() { docker ps --filter network=fabric_test --format "$1"; }
echo "== 실행 중인 컨테이너"
net_ps '{{.Names}}  {{.Image}}' | sed -E 's/(basic_1\.0)-[0-9a-f-]+/\1/g' | sort
FLOATING="$(net_ps '{{.Image}}' | grep -E ':latest$|:2\.5$' || true)"
[ -z "$FLOATING" ] || die "부동 태그 사용: $FLOATING"
for org in org1 org2; do
  CC_CONTAINER="$(net_ps '{{.Names}}' | grep -m1 "^dev-peer0\.$org\." || true)"
  [ -n "$CC_CONTAINER" ] || die "$org 체인코드 컨테이너가 없습니다."
  SHIM="$(docker exec "$CC_CONTAINER" node -p 'require("/usr/local/src/node_modules/fabric-shim/package.json").version')"
  [ "$SHIM" = "$FABRIC_CHAINCODE_NODE_VERSION" ] || die "$org 체인코드 fabric-shim 버전 불일치: $SHIM"
  ok "$org 체인코드 컨테이너 fabric-shim $SHIM, Node $(docker exec "$CC_CONTAINER" node -v)"
done

# 4. API 베이스 이미지 안에서 Gateway 거래 검증
# 호스트에서 설치해 Alpine에 마운트하므로 네이티브 모듈(선택 의존성 pkcs11js)은 제외한다.
(cd "$ROOT/scripts/gate-0a" && npm ci --omit=optional --no-audit --no-fund >/dev/null)
echo "== Gateway 검증 ($API_NODE_IMAGE)"
docker run --rm --network fabric_test -e CHANNEL="$CHANNEL" -e CRYPTO_DIR=/crypto \
  -v "$TN/organizations:/crypto:ro" -v "$ROOT/scripts/gate-0a:/app:ro" -w /app \
  "$API_NODE_IMAGE" sh -c 'echo "Node $(node -v), fabric-gateway $(node -p "require(\"./node_modules/@hyperledger/fabric-gateway/package.json\").version"), fabric-protos $(node -p "require(\"./node_modules/@hyperledger/fabric-protos/package.json\").version")"; node check.mjs'
echo "[통과] Gate 0a"
