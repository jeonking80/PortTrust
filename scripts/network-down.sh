#!/usr/bin/env bash
# PortTrust 네트워크를 완전히 지운다. 원장·CA·인증서와 API의 요청 기록·증빙 파일이 모두 삭제된다.
# 잠시 멈추기만 하려면: docker stop $(docker ps -q --filter network=porttrust_net)
set -euo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/lib.sh"
precheck
ensure_env

# 체인코드 컨테이너와 이미지는 Peer가 만들어 Compose가 모른다.
for org in terminal carrier; do
  docker ps -aq --filter "name=^dev-peer0\.$org-" | xargs -r docker rm -f >/dev/null
  docker images -q --filter "reference=dev-peer0.$org-*" | xargs -r docker rmi -f >/dev/null
done
quiet "네트워크를 내리지 못했습니다." compose --profile api down --volumes --remove-orphans
rm -rf "${ORGS:?}" "$NET/channel-artifacts" "$NET/.env" "$ACCOUNTS_FILE"
ok "네트워크와 원장을 삭제했습니다."
