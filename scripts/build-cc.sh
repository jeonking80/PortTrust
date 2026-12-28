#!/usr/bin/env bash
# 공용 모듈과 업무 체인코드를 테스트하고 배포용 파일(chaincode/dist)을 새로 만든다.
set -euo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/lib.sh"
command -v npm >/dev/null || die "npm 명령이 없습니다."
use_npm_cafile
for dir in shared chaincode; do
  (cd "$ROOT/$dir" && npm ci --no-audit --no-fund >/dev/null && npm test --silent) || die "$dir 테스트 실패"
done
rm -rf "$ROOT/chaincode/dist"
(cd "$ROOT/chaincode" && npm run --silent build) || die "체인코드 빌드 실패"
ok "체인코드 빌드 완료: chaincode/dist/index.js"
