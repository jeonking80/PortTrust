#!/usr/bin/env bash
# 양측 Peer의 블록 해시와 COMMIT_HASH를 직접 비교한다. 일치하면 0, 아니면 1로 끝난다.
# 먼저 네트워크가 떠 있고 backend에서 npm ci가 되어 있어야 한다(gate-2.sh 또는 gate-4.sh가 설치한다).
set -euo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/lib.sh"
[ -e "$NET/channel-artifacts/.ready" ] || die "먼저 네트워크를 띄우세요(scripts/network-up.sh)."
[ -d "$ROOT/backend/node_modules" ] || die "먼저 backend 폴더에서 npm ci 를 실행하세요."
cd "$ROOT/backend"
npx --no-install esbuild ../scripts/verify-ledger-sync.ts --bundle --platform=node --target=node22 --log-level=warning \
  --external:better-sqlite3 --external:@hyperledger/* --external:@grpc/grpc-js --outfile=dist/verify-ledger-sync.js
PORTTRUST_ROOT="$ROOT" node dist/verify-ledger-sync.js
