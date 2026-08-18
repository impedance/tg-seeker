#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
if [[ "${1:-}" == "--all" ]]; then
  "$0" --local-search
  "$0" --db
  "$0" --live
  exit 0
fi
if [[ "${1:-}" == "--db" ]]; then
  rg -n "migrate_archive_identity|PRIMARY KEY \(chat_id, id\)|messages_fts|backupSha256|INJECTED_WRITE_FAILURE" \
    "$ROOT/tg_storage.py" >/dev/null
  rg -n "PRIMARY KEY \(chat_id, message_id\)|messages_fts|channels_fts|rebuildFts" \
    "$ROOT/tg-discover/src/storage/migrate.ts" >/dev/null
  echo "PASS: archive/discovery composite identity and FTS declarations"
  exit 0
fi
if [[ "${1:-}" == "--live" ]]; then
  if rg -n "filtered.*searchPublicPosts|searchPublicPosts.*filtered" \
    "$ROOT/tg-discover/src/client/tdlib-client.ts" "$ROOT/tg-discover/src/server.ts"; then
    echo "FAIL: exact-chat global filtering remains in the active path" >&2
    exit 1
  fi
  rg -n "searchChatMessages|isRawSearchPosts|tools/tg\.sh|costStars: 0" \
    "$ROOT/tg-discover/src/client" "$ROOT/tg-discover/src/server.ts" >/dev/null
  if rg -n "payStars|sendPayment|buyStars|star_count: [1-9]" \
    "$ROOT/tg-discover/src"; then
    echo "FAIL: live adapters contain a payment path" >&2
    exit 1
  fi
  echo "PASS: live adapter boundary and zero-cost guards"
  exit 0
fi
if [[ "${1:-}" != "--local-search" ]]; then
  echo "usage: $0 --all|--local-search|--db|--live" >&2
  exit 2
fi
if rg -n "from ['\"].*(client|server)|child_process|better-sqlite3" "$ROOT/tg-discover/src/application" "$ROOT/tg-discover/src/contracts"; then
  echo "FAIL: forbidden dependency in application/contracts" >&2
  exit 1
fi
if rg -n "\.prepare\(|\.exec\(" "$ROOT/tg-discover/src/application" "$ROOT/tg-discover/src/contracts"; then
  echo "FAIL: SQL in application/contracts" >&2
  exit 1
fi
echo "PASS: local-search layer boundaries"
