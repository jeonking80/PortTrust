#!/usr/bin/env bash
# 분리 API 3기(api-terminal 4001, api-carrier 4002, api-monitor 4003)의 이미지를 만들고 띄운다.
# 먼저 scripts/network-up.sh 로 네트워크를 띄우고 업무 체인코드를 배포해야 한다.
set -euo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/lib.sh"
precheck
[ -f "$NET/channel-artifacts/.ready" ] || die "먼저 scripts/network-up.sh 를 실행하세요."
use_npm_cafile
ensure_env
wait_endorsers porttrust

quiet "API 이미지를 만들지 못했습니다." docker build --file "$ROOT/backend/Dockerfile" --tag porttrust-api:1.0.0 \
  --build-arg API_NODE_IMAGE="$API_NODE_IMAGE" --build-arg APP_UID="$(id -u)" \
  ${NPM_CAFILE:+--secret "id=npm_ca,src=$NPM_CAFILE"} "$ROOT"
if ! compose up -d --wait api-terminal api-carrier api-monitor >/dev/null 2>&1; then
  for api in api-terminal api-carrier api-monitor; do echo "== $api"; docker logs --tail 10 $api 2>&1 || true; done >&2
  die "API를 시작하지 못했습니다."
fi
ok "API 3기 기동: api-terminal :4001, api-carrier :4002, api-monitor :4003"
echo "시연용 계정은 network/demo-accounts.txt 에 있습니다."
