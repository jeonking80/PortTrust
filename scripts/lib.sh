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

# 비밀값은 처음 한 번 무작위로 만들고 커밋하지 않는다. 이전 단계에서 만든 파일에는 없는 값만 더한다.
ACCOUNTS_FILE="$NET/demo-accounts.txt"
ensure_env() (
  umask 077
  touch "$NET/.env"
  for name in CA_ADMIN_PASSWORD COUCHDB_PASSWORD INTERNAL_TOKEN_TERMINAL INTERNAL_TOKEN_CARRIER; do
    grep -q "^$name=" "$NET/.env" || echo "$name=$(openssl rand -hex 16)" >> "$NET/.env"
  done
  # API에는 해시만 전달하고, 시연용 비밀번호 원문은 사용자가 볼 수 있게 별도 파일에 둔다.
  for entry in api-terminal:operator01 api-carrier:driver01 api-carrier:driver02 api-monitor:auditor01; do
    user="${entry#*:}"; name="PASSWORD_HASH_${user^^}"
    grep -q "^$name=" "$NET/.env" && continue
    password="$(openssl rand -hex 8)"
    hash="$(PASSWORD="$password" node -e 'const c = require("crypto"), s = c.randomBytes(16);
      console.log(s.toString("hex") + ":" + c.scryptSync(process.env.PASSWORD, s, 32).toString("hex"))')"
    echo "$name=$hash" >> "$NET/.env"
    echo "${entry%%:*} $user $password" >> "$ACCOUNTS_FILE"
  done
)

compose() {
  local sock="${DOCKER_HOST:-unix:///var/run/docker.sock}"
  DOCKER_SOCK="${sock#unix://}" docker compose --env-file "$ROOT/scripts/versions.env" --env-file "$NET/.env" \
    -f "$NET/compose.yaml" "$@"
}

# 저장소의 코드로 이미지를 만든다.
build_image() { # 태그 폴더 빌드인자...
  local tag="$1" dir="$2"; shift 2
  quiet "$tag 이미지를 만들지 못했습니다." docker build --file "$ROOT/$dir/Dockerfile" --tag "$tag" \
    --build-arg API_NODE_IMAGE="$API_NODE_IMAGE" ${NPM_CAFILE:+--secret "id=npm_ca,src=$NPM_CAFILE"} "$@" "$ROOT"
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

# 양측 Peer가 체인코드의 보증 조합을 찾을 수 있을 때까지 기다린다. 배포나 재시작 직후에는 상대 Peer의
# 체인코드 정보가 아직 전파되지 않아 "no peer combination can satisfy the endorsement policy"로 거부된다.
wait_endorsers() { # 체인코드 이름
  local entry org msp port base
  for entry in terminal:TerminalOrgMSP:7051 carrier:CarrierOrgMSP:9051; do
    IFS=: read -r org msp port <<<"$entry"
    base="$ORGS/peerOrganizations/$org"
    retry 60 discover --peerTLSCA "$base/peers/peer0.$org/tls/ca.crt" --MSP "$msp" \
      --userKey "$(echo "$base/users/${org}_admin/msp/keystore/"*)" --userCert "$(echo "$base/users/${org}_admin/msp/signcerts/"*)" \
      endorsers --channel "$CHANNEL" --server "localhost:$port" --chaincode "$1" \
      || die "peer0.$org가 $1 체인코드의 보증 Peer를 찾지 못했습니다. 체인코드가 배포되어 있는지 확인하세요."
  done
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

# 관문 스크립트 공통 시작 절차. 기존 네트워크를 지우지 않도록 먼저 확인하고, 끝나면 정리한다.
begin_gate() { # 관문 스크립트의 인자
  KEEP=no; [ "${1:-}" = "--keep" ] && KEEP=yes
  precheck
  [ ! -e "$NET/channel-artifacts/.ready" ] || die "이미 만든 네트워크가 있습니다. 지워도 되면 scripts/network-down.sh 를 먼저 실행하세요."
  use_npm_cafile
  ensure_env
  trap end_gate EXIT
}
end_gate() {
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

# API 베이스 이미지 안에서 Gateway 점검 스크립트를 실행한다.
run_check() { # scripts 아래 경로
  (cd "$ROOT/scripts/gate-0b" && npm ci --omit=optional --no-audit --no-fund >/dev/null)
  echo "== Gateway 검증 ($API_NODE_IMAGE)"
  docker run --rm --network porttrust_net -e CHANNEL="$CHANNEL" -e CRYPTO_DIR=/crypto \
    -v "$ORGS:/crypto:ro" -v "$ROOT/scripts:/app:ro" -w /app "$API_NODE_IMAGE" node "$1"
}
