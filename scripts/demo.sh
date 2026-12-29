#!/usr/bin/env bash
# 시연 영상을 다시 녹화한다(약 2분 30초). 결과: docs/demo/porttrust-demo.mp4, porttrust-demo-6x.gif
# 먼저 web-up.sh까지 실행되어 있어야 하고 ffmpeg가 필요하다. 녹화 중 운송사 Peer를 잠깐 멈추고, 자기가 만든 증빙 1개를 변조한다.
# 브라우저 지정은 gate-3.sh와 같다.
set -euo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/lib.sh"
command -v "${FFMPEG_PATH:-ffmpeg}" >/dev/null || die "ffmpeg 명령이 없습니다."
[ "$(docker inspect --format '{{.State.Running}}' porttrust-web 2>/dev/null || true)" = true ] || die "먼저 scripts/web-up.sh 까지 실행하세요."
[ -d "$ROOT/scripts/gate-3/node_modules" ] || die "먼저 scripts/gate-3 폴더에서 npm ci 를 실행하세요."
node "$ROOT/scripts/demo/record.mjs"
