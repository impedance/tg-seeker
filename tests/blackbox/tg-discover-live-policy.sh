#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$ROOT/tg-discover"
npm run build >/dev/null
npx vitest run tests/client/live-adapters.test.ts tests/client/live-adapter-seam.test.ts tests/application/query-planner.test.ts
if rg -n "searchPublicPosts.*filtered|filtered.*searchPublicPosts" src/client/tdlib-client.ts src/server.ts; then
  echo "FAIL: exact-chat still uses global filtering" >&2
  exit 1
fi
rg -n "tools/tg\.sh|searchChatMessages" src/client/tdlib-client.ts src/server.ts >/dev/null
echo 'PASS: tg-discover live policy (exact-chat, wrapper, zero-cost guard)'
