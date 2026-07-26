#!/bin/bash
# Sync @andrew_shishkin channel to SQLite DB (incremental)
# Usage: ./tg-sync-shishkin.sh [--full]
#   --full  : fetch all messages from scratch
#   default : incremental (only new messages since last sync)

set -e

GREEN='\033[0;32m'
YELLOW='\033[1;33m'
BLUE='\033[0;34m'
RED='\033[0;31m'
NC='\033[0m'

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
CHAT_ID="-1001828150072"
CHAT_TITLE="Андрей Шишкин про B2B лидген"
BATCH_SIZE=100
FULL_SYNC=false

[[ "$1" == "--full" ]] && FULL_SYNC=true

export TG_API_ID=22903075
export TG_API_HASH=1c00b7cb3e92bd146f683924e422cc58

echo -e "${BLUE}━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━${NC}"
echo -e "${BLUE}  Shishkin Channel Sync — $CHAT_TITLE   ${NC}"
echo -e "${BLUE}━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━${NC}"
echo ""

# Register chat in DB
sqlite3 "$SCRIPT_DIR/telegram_data.db" "INSERT OR IGNORE INTO chats (id, title, type, username) VALUES ($CHAT_ID, '$CHAT_TITLE', 'channel', 'andrew_shishkin')" 2>/dev/null || true

# Get latest synced ID
if $FULL_SYNC; then
    LATEST_ID=0
    echo -e "${YELLOW}Full sync mode — fetching all messages${NC}"
else
    LATEST_ID=$(python3 "$SCRIPT_DIR/tg_storage.py" latest "$CHAT_ID" 2>/dev/null | grep -o '[0-9]*$' || echo "0")
    echo -e "Latest message in DB: ${GREEN}$LATEST_ID${NC}"
fi
echo ""

# Fetch messages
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

# Check we got something
ALL_COUNT=$(grep -c '"id"' "$TEMP_FILE" 2>/dev/null || echo "0")
if [ "$ALL_COUNT" -eq 0 ]; then
    echo -e "${YELLOW}No messages to import${NC}"
    rm "$TEMP_FILE"
    exit 0
fi

# Import to DB
echo ""
echo -e "${YELLOW}Importing to database...${NC}"
python3 "$SCRIPT_DIR/tg_storage.py" import "$TEMP_FILE" "$CHAT_ID" "$CHAT_TITLE"

# Update sync metadata
sqlite3 "$SCRIPT_DIR/telegram_data.db" "UPDATE chats SET last_synced_at=datetime('now'), last_synced_msg_id=(SELECT MAX(id) FROM messages WHERE chat_id=$CHAT_ID), updated_at=datetime('now') WHERE id=$CHAT_ID" 2>/dev/null || true

rm "$TEMP_FILE"

# Show stats
echo ""
echo -e "${BLUE}━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━${NC}"
echo -e "${BLUE}  Sync completed!                        ${NC}"
echo -e "${BLUE}━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━${NC}"
echo ""
python3 "$SCRIPT_DIR/tg_storage.py" stats "$CHAT_ID"
