#!/usr/bin/env bash
# Node.js 체인코드를 양측 Peer에 설치하고 승인·커밋한다. 다시 실행하면 순번을 올려 갱신한다.
# 사용법: scripts/deploy-cc.sh <체인코드 폴더> <이름> <버전>
set -euo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/lib.sh"
[ $# -eq 3 ] || die "사용법: scripts/deploy-cc.sh <체인코드 폴더> <이름> <버전>"
SRC="$(cd "$1" && pwd)" NAME="$2" VERSION="$3" LABEL="$2_$3"
precheck
[ -f "$NET/channel-artifacts/.ready" ] || die "먼저 scripts/network-up.sh 를 실행하세요."
[ -f "$SRC/package-lock.json" ] || die "의존성 고정을 위해 package-lock.json이 필요합니다: $SRC"
grep -q "\"fabric-shim\": \"$FABRIC_CHAINCODE_NODE_VERSION\"" "$SRC/package.json" \
  || die "fabric-shim은 정확히 $FABRIC_CHAINCODE_NODE_VERSION 이어야 합니다."

# 1. 패키징. 사내 프록시용 CA(NPM_CAFILE)는 임시 사본에만 넣는다.
STAGE="$FABRIC_HOME/cc-stage/$NAME" PKG="$FABRIC_HOME/cc-stage/$LABEL.tar.gz"
rm -rf "${STAGE:?}"; mkdir -p "$STAGE"
tar -C "$SRC" --exclude=node_modules -cf - . | tar -C "$STAGE" -xf -
if [ -n "${NPM_CAFILE:-}" ]; then
  cp "$NPM_CAFILE" "$STAGE/npm-ca.pem"
  echo "cafile=/chaincode/output/npm-ca.pem" > "$STAGE/.npmrc"
fi
peer lifecycle chaincode package "$PKG" --path "$STAGE" --lang node --label "$LABEL"
PACKAGE_ID="$(peer lifecycle chaincode calculatepackageid "$PKG")"

# peer CLI는 실패하면 긴 도움말을 붙이므로 오류 줄부터 도움말 전까지만 보여준다.
show_error() { sed -n '/^Error/,/^Usage:/p' "$1" | grep -v '^Usage:' | tail -n 20 >&2; echo "전체 로그: $1" >&2; }

# 2. 양측 Peer에 동시에 설치
LEFTOVERS_BEFORE="$(build_leftovers)"
trap 'remove_new_leftovers "$LEFTOVERS_BEFORE" || true' EXIT
install() {
  as_org "$1" peer lifecycle chaincode queryinstalled 2>/dev/null | grep -qF "$PACKAGE_ID" && return 0
  as_org "$1" peer lifecycle chaincode install "$PKG" >"$FABRIC_HOME/cc-stage/install-$1.log" 2>&1 \
    || { show_error "$FABRIC_HOME/cc-stage/install-$1.log"; return 1; }
}
install terminal & P1=$!; install carrier & P2=$!
wait $P1 || die "peer0.terminal 설치 실패"; wait $P2 || die "peer0.carrier 설치 실패"

# 3. 양측 승인 → 커밋
SEQ="$(as_org terminal peer lifecycle chaincode querycommitted -C "$CHANNEL" -n "$NAME" 2>/dev/null | sed -n 's/.*Sequence: \([0-9]*\).*/\1/p' || true)"
SEQ=$(( ${SEQ:-0} + 1 ))
POLICY="AND('TerminalOrgMSP.peer','CarrierOrgMSP.peer')"
ORDERER=(-o localhost:7050 --ordererTLSHostnameOverride orderer.porttrust --tls --cafile "$ORDERER_TLS/ca.crt")
DEF=(--channelID "$CHANNEL" --name "$NAME" --version "$VERSION" --sequence "$SEQ" --signature-policy "$POLICY")
LOG="$FABRIC_HOME/cc-stage/lifecycle.log"; : > "$LOG"
for org in terminal carrier; do
  as_org $org peer lifecycle chaincode approveformyorg "${ORDERER[@]}" "${DEF[@]}" --package-id "$PACKAGE_ID" >>"$LOG" 2>&1 \
    || { show_error "$LOG"; die "$org 조직 승인 실패"; }
done
as_org terminal peer lifecycle chaincode commit "${ORDERER[@]}" "${DEF[@]}" \
  --peerAddresses localhost:7051 --tlsRootCertFiles "$ORGS/peerOrganizations/terminal/peers/peer0.terminal/tls/ca.crt" \
  --peerAddresses localhost:9051 --tlsRootCertFiles "$ORGS/peerOrganizations/carrier/peers/peer0.carrier/tls/ca.crt" >>"$LOG" 2>&1 \
  || { show_error "$LOG"; die "체인코드 정의 커밋 실패"; }
ok "체인코드 $NAME $VERSION 배포(순번 $SEQ), 보증 정책 $POLICY"
