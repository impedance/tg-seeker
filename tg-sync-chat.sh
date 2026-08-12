#!/bin/bash
# Sync any Telegram chat/channel to SQLite DB
# Usage: ./tg-sync-chat.sh <chat_id> <chat_title> [--full] [--limit N]
#   chat_id     : Telegram chat ID (e.g. -1001234567890)
#   chat_title  : Display name for the chat
#   --full      : fetch all messages from scratch
#   --limit N   : max messages per batch (default: 100)

set -e

GREEN='\033[0;32m'
YELLOW='\033[1;33m'
BLUE='\033[0;34m'
RED='\033[0;31m'
NC='\033[0m'

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
CHAT_ID="$1"
CHAT_TITLE="$2"
BATCH_SIZE=100
FULL_SYNC=false

if [ -z "$CHAT_ID" ] || [ -z "$CHAT_TITLE" ]; then
    echo "Usage: ./tg-sync-chat.sh <chat_id> <chat_title> [--full] [--limit N]"
    exit 1
fi

shift 2
for arg in "$@"; do
    case "$arg" in
        --full) FULL_SYNC=true ;;
        --limit) BATCH_SIZE="$2"; shift ;;
    esac
    shift 2>/dev/null || true
done

export TG_API_ID=22903075
export TG_API_HASH=1c00b7cb3e92bd146f683924e422cc58

echo -e "${BLUE}━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━${NC}"
echo -e "${BLUE}  Chat Sync — $CHAT_TITLE                 ${NC}"
echo -e "${BLUE}  ID: $CHAT_ID                            ${NC}"
echo -e "${BLUE}━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━${NC}"
echo ""

sqlite3 "$SCRIPT_DIR/telegram_data.db" "INSERT OR IGNORE INTO chats (id, title, type) VALUES ($CHAT_ID, '${CHAT_TITLE//\'/\'\'}', 'channel')" 2>/dev/null || true

if $FULL_SYNC; then
    LATEST_ID=0
    echo -e "${YELLOW}Full sync mode — fetching all messages${NC}"
else
    LATEST_ID=$(python3 "$SCRIPT_DIR/tg_storage.py" latest "$CHAT_ID" 2>/dev/null | grep -o '[0-9]*$' || echo "0")
    echo -e "Latest message in DB: ${GREEN}$LATEST_ID${NC}"
fi
echo ""

echo -e "${YELLOW}Fetching messages from Telegram...${NC}"
TEMP_FILE=$(mktemp)

if $FULL_SYNC; then
    OFFSET=0
    TOTAL=0
    while true; do
        BATCH_FILE=$(mktemp)
        tg message history "$CHAT_ID" --limit $BATCH_SIZE --offset $OFFSET --jsonl 2>/dev/null > "$BATCH_FILE"
        COUNT=$(grep -c '"id"' "$BATCH_FILE" 2>/dev/null || echo "0")
        if [ "$COUNT" -eq 0 ]; then
            rm "$BATCH_FILE"
            break
        fi
        cat "$BATCH_FILE" >> "$TEMP_FILE"
        rm "$BATCH_FILE"
        TOTAL=$((TOTAL + COUNT))
        echo -ne "  Fetched: $TOTAL messages...\r"
        [ "$COUNT" -lt "$BATCH_SIZE" ] && break
        OFFSET=$((OFFSET + BATCH_SIZE))
    done
    echo ""
    echo -e "Fetched ${GREEN}$TOTAL${NC} total messages (full sync)"
else
    tg message history "$CHAT_ID" --limit $BATCH_SIZE --jsonl 2>/dev/null > "$TEMP_FILE"
    NEW_COUNT=$(grep -c '"id"' "$TEMP_FILE" 2>/dev/null | head -1 || echo "0")
    echo -e "Fetched ${GREEN}$NEW_COUNT${NC} new messages"
fi

ALL_COUNT=$(grep -c '"id"' "$TEMP_FILE" 2>/dev/null || echo "0")
if [ "$ALL_COUNT" -eq 0 ]; then
    echo -e "${YELLOW}No messages to import${NC}"
    rm "$TEMP_FILE"
    exit 0
fi

echo ""
echo -e "${YELLOW}Importing to database...${NC}"
python3 "$SCRIPT_DIR/tg_storage.py" import "$TEMP_FILE" "$CHAT_ID" "$CHAT_TITLE"

sqlite3 "$SCRIPT_DIR/telegram_data.db" "UPDATE chats SET last_synced_at=datetime('now'), last_synced_msg_id=(SELECT MAX(id) FROM messages WHERE chat_id=$CHAT_ID), updated_at=datetime('now') WHERE id=$CHAT_ID" 2>/dev/null || true

rm "$TEMP_FILE"

echo ""
echo -e "${BLUE}━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━${NC}"
echo -e "${BLUE}  Sync completed!                        ${NC}"
echo -e "${BLUE}━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━${NC}"
echo ""
python3 "$SCRIPT_DIR/tg_storage.py" stats "$CHAT_ID"
