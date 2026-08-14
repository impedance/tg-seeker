#!/bin/bash
# tools/tg-save.sh — fetch from Telegram AND persist into telegram_data.db on the fly.
#
# Usage: ./tg-save.sh <subcommand> <chat> [args...]
#   subcommand: history | get | search-in-chat   (message * against one chat)
#
#   ./tg-save.sh history @telemetr_chat --limit 100
#   ./tg-save.sh get @telemetr_chat 553372,553440
#   ./tg-save.sh search-in-chat @telemetr_chat "накрутка" --limit 20
#
# Every fetched message is imported into telegram_data.db via tg_storage.py
# (DB = source of truth; JSONL/console output is just the display). Repeats are
# idempotent (INSERT OR IGNORE by message id).
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
TG="$SCRIPT_DIR/tg.sh"
STORAGE="$REPO_ROOT/tg_storage.py"

SUB="${1:-}"
CHAT="${2:-}"
shift 2 || true

if [ -z "$SUB" ] || [ -z "$CHAT" ]; then
    echo "Usage: ./tg-save.sh <history|get|search-in-chat> <chat> [args...]" >&2
    exit 1
fi

case "$SUB" in
    history|get|search-in-chat) ;;
    *) echo "Unsupported subcommand: $SUB (history|get|search-in-chat)" >&2; exit 1 ;;
esac

# Resolve chat id + display name from the chat entity (JSON for reliable parse).
CHAT_ID=""
CHAT_TITLE="$CHAT"
INFO=$("$TG" chat info "$CHAT" --json 2>/dev/null | grep '^{')
if [ -n "$INFO" ]; then
    CHAT_ID=$(echo "$INFO" | python3 -c "
import json,sys
d=json.load(sys.stdin)
print(d.get('data',{}).get('id',''))
" 2>/dev/null || echo "")
    CHAT_TITLE=$(echo "$INFO" | python3 -c "
import json,sys
d=json.load(sys.stdin)
print(d.get('data',{}).get('title',''))
" 2>/dev/null || echo "")
fi
if [ -z "$CHAT_ID" ]; then
    CHAT_ID="$CHAT"
fi

TEMP_FILE=$(mktemp)
trap 'rm -f "$TEMP_FILE"' EXIT

# Fetch with the wrapper (adds --daemon and --toon for reads), save raw JSONL.
case "$SUB" in
    history)        "$TG" message history "$CHAT" --jsonl "$@" > "$TEMP_FILE" ;;
    get)            "$TG" message get "$CHAT" --json "$@" 2>/dev/null | grep '^{' \
                        | python3 -c "
import json,sys
d=json.load(sys.stdin)
for m in d.get('data',{}).get('messages',[]):
    print(json.dumps(m, ensure_ascii=False))
" > "$TEMP_FILE" ;;
    search-in-chat) "$TG" message search --query "$@" --chat "$CHAT" --jsonl > "$TEMP_FILE" ;;
esac

COUNT=$(grep -c '"id"' "$TEMP_FILE" 2>/dev/null || echo "0")
if [ "$COUNT" -eq 0 ]; then
    echo "tg-save: no messages fetched" >&2
    exit 0
fi

# Persist into the DB (idempotent).
python3 "$STORAGE" import "$TEMP_FILE" "$CHAT_ID" "$CHAT_TITLE"

echo "tg-save: imported $COUNT messages from $CHAT_TITLE into telegram_data.db" >&2
