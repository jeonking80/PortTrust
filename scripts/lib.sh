# 네트워크 스크립트 공용 함수. 직접 실행하지 않는다.
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
source "$ROOT/scripts/versions.env"
FABRIC_HOME="${PORTTRUST_FABRIC_HOME:-$ROOT/.fabric}"
NET="$ROOT/network"
ORGS="$NET/organizations"
CHANNEL=porttrust-channel
ORDERER_TLS="$ORGS/ordererOrganizations/porttrust/orderers/orderer.porttrust/tls"
export PATH="$FABRIC_HOME/fabric-samples/bin:$PATH" FABRIC_CFG_PATH="$FABRIC_HOME/fabric-samples/config"

die() { echo "[실패] $*" >&2; exit 1; }
ok() { echo "[확인] $*"; }

precheck() {
  local c
  for c in docker openssl node npm; do command -v "$c" >/dev/null || die "$c 명령이 없습니다."; done
  docker info >/dev/null 2>&1 || die "Docker에 연결할 수 없습니다."
  [ -x "$FABRIC_HOME/fabric-samples/bin/peer" ] || die "먼저 scripts/install-pinned.sh 를 실행하세요."
}

# 사내 프록시용 CA(NPM_CAFILE)를 확인하고 이 PC의 npm에도 적용한다.
use_npm_cafile() {
  [ -n "${NPM_CAFILE:-}" ] || return 0
  [ -r "$NPM_CAFILE" ] || die "NPM_CAFILE을 읽을 수 없습니다: $NPM_CAFILE"
  NPM_CAFILE="$(realpath "$NPM_CAFILE")"
  export NPM_CAFILE NPM_CONFIG_CAFILE="$NPM_CAFILE"
}

# 비밀값은 처음 한 번 무작위로 만들고 커밋하지 않는다.
ensure_env() {
  [ -f "$NET/.env" ] || (umask 077; printf 'CA_ADMIN_PASSWORD=%s\nCOUCHDB_PASSWORD=%s\n' \
    "$(openssl rand -hex 16)" "$(openssl rand -hex 16)" > "$NET/.env")
}

compose() {
  local sock="${DOCKER_HOST:-unix:///var/run/docker.sock}"
  DOCKER_SOCK="${sock#unix://}" docker compose --env-file "$ROOT/scripts/versions.env" --env-file "$NET/.env" \
    -f "$NET/compose.yaml" "$@"
}

# 평소에는 출력을 숨기고 실패하면 원인을 보여준다.
quiet() { # 실패문구 명령...
  local msg="$1" out; shift
  out="$("$@" 2>&1)" || { echo "$out" | tail -n 15 >&2; die "$msg"; }
}

retry() { # 최대초 명령...
  local until=$((SECONDS + $1)); shift
  until "$@" >/dev/null 2>&1; do
    [ $SECONDS -lt $until ] || { "$@"; return 1; }
    sleep 1
  done
}

# peer CLI를 해당 조직 관리자로 실행한다.
as_org() { # terminal|carrier 명령...
  local org="$1" msp port; shift
  case "$org" in terminal) msp=TerminalOrgMSP port=7051;; carrier) msp=CarrierOrgMSP port=9051;; *) die "알 수 없는 조직: $org";; esac
  local base="$ORGS/peerOrganizations/$org"
  CORE_PEER_TLS_ENABLED=true CORE_PEER_LOCALMSPID=$msp CORE_PEER_ADDRESS=localhost:$port \
    CORE_PEER_TLS_ROOTCERT_FILE="$base/peers/peer0.$org/tls/ca.crt" \
    CORE_PEER_MSPCONFIGPATH="$base/users/${org}_admin/msp" "$@"
}

ORDERER=(-o localhost:7050 --ordererTLSHostnameOverride orderer.porttrust --tls --cafile "$ORDERER_TLS/ca.crt")

# Orderer가 거래를 받을 수 있을 때까지 기다린다. Raft 리더가 뽑히기 전에는 관리 API(osnadmin)가 응답해도
# 거래는 "no Raft leader"로 거부된다. 블록 조회는 리더가 있어야 성공하므로 이것으로 판단한다.
wait_orderer() {
  retry 60 as_org terminal peer channel fetch newest "$NET/channel-artifacts/newest.block" -c "$CHANNEL" "${ORDERER[@]}" \
    || die "Orderer가 준비되지 않았습니다."
}

# Peer가 체인코드 이미지를 빌드하며 남기는 중간 컨테이너 목록.
# 막 기동 중인 체인코드 컨테이너(dev-peer...)도 잠깐 created 상태이므로 이름으로 제외한다.
build_leftovers() {
  docker ps -a --no-trunc --filter status=created --filter label=org.hyperledger.fabric.chaincode.type=NODE \
    --format '{{.ID}} {{.Names}}' | awk '$2 !~ /^dev-peer/ {print $1}' | sort
}
remove_new_leftovers() { # 이전 목록
  local id image
  for id in $(comm -13 <(echo "$1") <(build_leftovers)); do
    image="$(docker inspect --format '{{.Image}}' "$id")"
    docker rm "$id" >/dev/null
    docker rmi "$image" >/dev/null 2>&1 || true
  done
}
