#!/usr/bin/env bash
# PortTrust 네트워크를 띄운다. 이미 만든 네트워크가 있으면 원장을 유지한 채 다시 시작한다.
# 처음부터 다시 만들려면 scripts/network-down.sh 를 먼저 실행한다.
set -euo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/lib.sh"
precheck
ensure_env

if [ -f "$NET/channel-artifacts/.ready" ]; then
  quiet "네트워크를 다시 시작하지 못했습니다." compose up -d
  for org in terminal carrier; do retry 60 as_org $org peer channel getinfo -c "$CHANNEL"; done
  wait_orderer
  ok "기존 네트워크를 다시 시작했습니다(원장 유지)."
  exit 0
fi
[ -z "$(compose ps -aq)" ] || die "이전 실행이 중간에 끝났습니다. scripts/network-down.sh 를 실행한 뒤 다시 시도하세요."
rm -rf "${ORGS:?}" "$NET/channel-artifacts"
mkdir -p "$ORGS/ca" "$NET/channel-artifacts"
source "$NET/.env"

# 1. 인증기관
quiet "Fabric CA를 시작하지 못했습니다." compose up -d ca.terminal ca.carrier ca.orderer

ca() { # 조직 하위명령 옵션...
  local org="$1"; shift
  FABRIC_CA_CLIENT_HOME="$ORGS/ca/$org" fabric-ca-client "$@" --caname "ca-$org" --tls.certfiles "$ORGS/ca/$org/ca-cert.pem"
}
ca_port() { case "$1" in terminal) echo 7054;; carrier) echo 8054;; orderer) echo 9054;; esac; }

node_ous() { # MSP 폴더: CA 인증서 이름을 통일하고 NodeOU를 켠다.
  mv "$1"/cacerts/* "$1/cacerts/ca.pem" 2>/dev/null || true
  { echo "NodeOUs:"; echo "  Enable: true"
    for ou in Client Peer Admin Orderer; do
      printf '  %sOUIdentifier:\n    Certificate: cacerts/ca.pem\n    OrganizationalUnitIdentifier: %s\n' "$ou" "${ou,,}"
    done; } > "$1/config.yaml"
}

setup_ca() { # 조직 MSP폴더
  local org="$1" msp="$2"
  mkdir -p "$ORGS/ca/$org"
  retry 60 docker cp "ca.$org:/etc/hyperledger/fabric-ca-server/ca-cert.pem" "$ORGS/ca/$org/ca-cert.pem"
  retry 60 ca "$org" enroll -u "https://admin:$CA_ADMIN_PASSWORD@localhost:$(ca_port "$org")"
  mkdir -p "$msp/cacerts" "$msp/tlscacerts"
  cp "$ORGS/ca/$org/ca-cert.pem" "$msp/cacerts/ca.pem"
  cp "$ORGS/ca/$org/ca-cert.pem" "$msp/tlscacerts/ca.pem"
  node_ous "$msp"
}

identity() { # 조직 계정 종류 MSP폴더 [속성]
  local org="$1" name="$2" type="$3" msp="$4" attrs="${5:-}" secret
  secret="$(openssl rand -hex 16)"
  quiet "$org CA 계정 등록 실패: $name" ca "$org" register --id.name "$name" --id.secret "$secret" --id.type "$type" ${attrs:+--id.attrs "$attrs"}
  quiet "$org CA 인증서 발급 실패: $name" ca "$org" enroll -u "https://$name:$secret@localhost:$(ca_port "$org")" -M "$msp"
  node_ous "$msp"
  # Peer·Orderer는 같은 계정으로 TLS 인증서도 받는다.
  if [ "$type" = peer ] || [ "$type" = orderer ]; then
    local node tls
    node="$(basename "$(dirname "$msp")")"; tls="$(dirname "$msp")/tls"
    quiet "$org CA TLS 인증서 발급 실패: $name" ca "$org" enroll -u "https://$name:$secret@localhost:$(ca_port "$org")" -M "$tls" \
      --enrollment.profile tls --csr.hosts "$node,localhost"
    cp "$tls"/tlscacerts/* "$tls/ca.crt"; cp "$tls"/signcerts/* "$tls/server.crt"; cp "$tls"/keystore/* "$tls/server.key"
  fi
}

# 2. 계정 발급 (기획서 3.4 A). role 속성은 :ecert로 인증서에 포함한다.
T="$ORGS/peerOrganizations/terminal"; C="$ORGS/peerOrganizations/carrier"; O="$ORGS/ordererOrganizations/porttrust"
setup_ca terminal "$T/msp"; setup_ca carrier "$C/msp"; setup_ca orderer "$O/msp"
identity orderer orderer orderer "$O/orderers/orderer.porttrust/msp"
identity terminal peer0 peer "$T/peers/peer0.terminal/msp"
identity carrier peer0 peer "$C/peers/peer0.carrier/msp"
identity terminal terminal_admin admin "$T/users/terminal_admin/msp"
identity carrier carrier_admin admin "$C/users/carrier_admin/msp"
identity terminal term_op_01 client "$T/users/term_op_01/msp" "role=terminal_operator:ecert"
identity terminal auditor_01 client "$T/users/auditor_01/msp" "role=auditor:ecert"
identity carrier carrier_drv_01 client "$C/users/carrier_drv_01/msp" "role=carrier_driver:ecert"
identity carrier carrier_drv_02 client "$C/users/carrier_drv_02/msp" "role=carrier_driver:ecert"
identity carrier auditor_01 client "$C/users/auditor_01/msp" "role=auditor:ecert"
ok "Fabric CA 3기 기동, 계정 발급 완료"

# 3. 노드 기동 → 채널 생성 → 양측 Peer 참여
BLOCK="$NET/channel-artifacts/$CHANNEL.block"
quiet "채널 구성 블록을 만들지 못했습니다." configtxgen -configPath "$NET/configtx" -profile PortTrustChannel -channelID "$CHANNEL" -outputBlock "$BLOCK"
quiet "노드를 시작하지 못했습니다." compose up -d
retry 60 osnadmin channel list -o localhost:7053 --ca-file "$ORDERER_TLS/ca.crt" \
  --client-cert "$ORDERER_TLS/server.crt" --client-key "$ORDERER_TLS/server.key"
# osnadmin은 거부돼도 종료 코드가 0일 수 있어 응답 상태로 판단한다.
JOIN="$(osnadmin channel join --channelID "$CHANNEL" --config-block "$BLOCK" -o localhost:7053 --ca-file "$ORDERER_TLS/ca.crt" \
  --client-cert "$ORDERER_TLS/server.crt" --client-key "$ORDERER_TLS/server.key" 2>&1)" || true
grep -q 'Status: 201' <<<"$JOIN" || { echo "$JOIN" >&2; die "Orderer 채널 참여 실패"; }
for org in terminal carrier; do retry 60 as_org $org peer channel join -b "$BLOCK"; done
wait_orderer
touch "$NET/channel-artifacts/.ready"
ok "$CHANNEL 생성, peer0.terminal·peer0.carrier 참여 완료"
