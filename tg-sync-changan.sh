#!/bin/bash
set -e

GREEN='\033[0;32m'
YELLOW='\033[1;33m'
BLUE='\033[0;34m'
NC='\033[0m'

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
CHAT_ID="-1001982512456"
CHAT_TITLE="CHANGAN Uni S | cs55plus"
BATCH_SIZE=100
MAX_BATCHES=150

export TG_API_ID=22903075
export TG_API_HASH=1c00b7cb3e92bd146f683924e422cc58

echo -e "${BLUE}Syncing ${CHAT_TITLE}${NC}"

LATEST_DATE=$(sqlite3 "$SCRIPT_DIR/telegram_data.db" "SELECT MAX(date) FROM messages WHERE chat_id = $CHAT_ID;" 2>/dev/null || echo "")
LATEST_ID=$(sqlite3 "$SCRIPT_DIR/telegram_data.db" "SELECT MAX(id) FROM messages WHERE chat_id = $CHAT_ID;" 2>/dev/null || echo "0")

if [ -z "$LATEST_DATE" ]; then
    echo -e "${YELLOW}No existing data. Full fetch.${NC}"
    SINCE_ARG=""
else
    echo -e "Latest: ID ${GREEN}$LATEST_ID${NC} @ ${GREEN}$LATEST_DATE${NC}"
    SINCE_ARG="--since $LATEST_DATE"
fi

ALL_MSGS=$(mktemp)
TOTAL_NEW=0
OFFSET=0

for ((i=1; i<=MAX_BATCHES; i++)); do
    BATCH_FILE=$(mktemp)
    tg message history "$CHAT_ID" --limit $BATCH_SIZE --offset $OFFSET $SINCE_ARG --jsonl 2>/dev/null > "$BATCH_FILE" || true
    COUNT=$(wc -l < "$BATCH_FILE" 2>/dev/null || echo "0")
    if [ "$COUNT" -eq "0" ]; then
        rm -f "$BATCH_FILE"
        break
    fi
    cat "$BATCH_FILE" >> "$ALL_MSGS"
    TOTAL_NEW=$((TOTAL_NEW + COUNT))
    OFFSET=$((OFFSET + BATCH_SIZE))
    rm -f "$BATCH_FILE"
    echo -e "  Batch $i: ${GREEN}$COUNT${NC} msgs (total: $TOTAL_NEW)"
done

if [ "$TOTAL_NEW" -eq "0" ]; then
    echo -e "${YELLOW}No new messages${NC}"
    rm -f "$ALL_MSGS"
    exit 0
fi

echo -e "Fetched ${GREEN}$TOTAL_NEW${NC} messages"
python3 "$SCRIPT_DIR/tg_storage.py" import "$ALL_MSGS" "$CHAT_ID" "$CHAT_TITLE"
rm -f "$ALL_MSGS"
echo -e "${BLUE}Sync done.${NC}"
python3 "$SCRIPT_DIR/tg_storage.py" stats "$CHAT_ID"
