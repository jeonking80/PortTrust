#!/usr/bin/env bash
# 고정 버전의 Fabric 바이너리·이미지·fabric-samples를 준비한다. 여러 번 실행해도 안전하다.
# 사용법: scripts/install-pinned.sh
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
source "$ROOT/scripts/versions.env"
WORK="${PORTTRUST_FABRIC_HOME:-$ROOT/.fabric}"
SAMPLES="$WORK/fabric-samples"

die() { echo "[실패] $*" >&2; exit 1; }
ok() { echo "[확인] $*"; }

# 1. 사전 조건
[ "$(uname -s)-$(uname -m)" = "Linux-x86_64" ] || die "Linux x86_64(WSL2 포함)만 지원합니다: $(uname -sm)"
for c in docker git curl jq tar sha256sum node npm; do command -v "$c" >/dev/null || die "$c 명령이 없습니다."; done
docker info >/dev/null 2>&1 || die "Docker에 연결할 수 없습니다."
docker compose version >/dev/null 2>&1 || die "Docker Compose v2가 필요합니다."
node -e 'const [a,b]=process.versions.node.split(".").map(Number);process.exit(a>22||(a===22&&b>=12)?0:1)' \
  || die "Node.js 22.12.0 이상이 필요합니다: $(node -v)"
case "$ROOT" in /mnt/[a-z]/*) die "Windows 경로 대신 WSL2 홈 아래에 저장소를 두세요: $ROOT";; esac
MEM_MB="$(docker info --format '{{.MemTotal}}' | awk '{print int($1/1048576)}')"
[ "$MEM_MB" -ge 7000 ] || echo "[주의] Docker 메모리 ${MEM_MB}MB: 8GB 이상을 권장합니다(.wslconfig memory=8GB)."
ok "Node $(node -v), Docker $(docker version --format '{{.Server.Version}}'), 메모리 ${MEM_MB}MB"

# 2. fabric-samples 고정 커밋
mkdir -p "$WORK/downloads"
if [ "$(git -C "$SAMPLES" rev-parse HEAD 2>/dev/null || true)" != "$FABRIC_SAMPLES_SHA" ]; then
  [ ! -e "$SAMPLES" ] || die "$SAMPLES 가 고정 커밋이 아닙니다. 폴더를 지우고 다시 실행하세요."
  git init -q "$SAMPLES"
  git -C "$SAMPLES" fetch -q --depth 1 https://github.com/hyperledger/fabric-samples.git "$FABRIC_SAMPLES_SHA"
  git -C "$SAMPLES" checkout -q --detach FETCH_HEAD
fi
ok "fabric-samples $(git -C "$SAMPLES" rev-parse HEAD)"

# 3. 바이너리 (SHA-256 검증 후 설치)
fetch() { # URL SHA256
  local file="$WORK/downloads/$(basename "$1")"
  if ! echo "$2  $file" | sha256sum -c --status 2>/dev/null; then
    curl -fsSL --retry 3 -o "$file" "$1"
    echo "$2  $file" | sha256sum -c --status || die "SHA-256 불일치: $file"
  fi
  tar xzf "$file" -C "$SAMPLES"
}
REL=https://github.com/hyperledger
fetch "$REL/fabric/releases/download/v$FABRIC_VERSION/hyperledger-fabric-linux-amd64-$FABRIC_VERSION.tar.gz" "$FABRIC_SHA256_AMD64"
fetch "$REL/fabric-ca/releases/download/v$FABRIC_CA_VERSION/hyperledger-fabric-ca-linux-amd64-$FABRIC_CA_VERSION.tar.gz" "$FABRIC_CA_SHA256_AMD64"
PEER_V="$("$SAMPLES/bin/peer" version | sed -n 's/^ Version: v\{0,1\}//p')"
CA_V="$("$SAMPLES/bin/fabric-ca-client" version | sed -n 's/^ Version: v\{0,1\}//p')"
[ "$PEER_V" = "$FABRIC_VERSION" ] || die "peer 버전 불일치: $PEER_V"
[ "$CA_V" = "$FABRIC_CA_VERSION" ] || die "fabric-ca-client 버전 불일치: $CA_V"
ok "바이너리 peer $PEER_V, fabric-ca-client $CA_V"

# 4. 이미지
IMAGES=(
  "hyperledger/fabric-peer:$FABRIC_VERSION" "hyperledger/fabric-orderer:$FABRIC_VERSION"
  "hyperledger/fabric-ca:$FABRIC_CA_VERSION" "couchdb:$COUCHDB_VERSION"
  "hyperledger/fabric-nodeenv:$FABRIC_NODEENV_VERSION" "$API_NODE_IMAGE"
)
for i in "${IMAGES[@]}"; do
  docker image inspect "$i" >/dev/null 2>&1 || docker pull -q "$i" >/dev/null
  ok "이미지 $i $(docker image inspect --format '{{if .RepoDigests}}{{index .RepoDigests 0}}{{else}}(다이제스트 없음){{end}}' "$i" | sed 's/.*@//')"
done

# 5. 표준 test-network의 부동 태그를 고정 버전으로 치환
TN="$SAMPLES/test-network"
# 버전만 바꿔 다시 실행해도 새 버전이 적용되도록 원본으로 되돌린 뒤 치환한다.
git -C "$SAMPLES" checkout -q -- test-network
{ grep -rlE 'hyperledger/fabric-(peer|orderer|ca):latest|fabric-nodeenv:2\.5$' "$TN" "$SAMPLES/config" || true; } | while read -r f; do
  sed -i -E \
    -e "s#(hyperledger/fabric-(peer|orderer)):latest#\1:$FABRIC_VERSION#g" \
    -e "s#(hyperledger/fabric-ca):latest#\1:$FABRIC_CA_VERSION#g" \
    -e "s#(fabric-nodeenv):2\.5\$#\1:$FABRIC_NODEENV_VERSION#" "$f"
done
if grep -rnE 'image: .*:latest|fabric-(peer|orderer|ca):latest|fabric-nodeenv:2\.5$' "$TN/network.sh" "$TN/compose"; then
  die "부동 태그가 남아 있습니다."
fi
ok "test-network 부동 태그 0건"
