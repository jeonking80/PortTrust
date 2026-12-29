#!/usr/bin/env bash
# 웹 화면(http://localhost:4000)의 이미지를 만들고 띄운다. 먼저 scripts/api-up.sh 로 API를 띄워야 한다.
set -euo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/lib.sh"
precheck
docker inspect api-terminal >/dev/null 2>&1 || die "먼저 scripts/api-up.sh 를 실행하세요."
use_npm_cafile
ensure_env

build_image porttrust-web:1.0.0 frontend --build-arg NGINX_IMAGE="$NGINX_IMAGE"
if ! compose up -d --wait web >/dev/null 2>&1; then
  docker logs --tail 10 porttrust-web >&2 || true
  die "웹 화면을 시작하지 못했습니다."
fi
ok "웹 화면 기동: http://localhost:4000"
echo "시연용 계정은 network/demo-accounts.txt 에 있습니다."
