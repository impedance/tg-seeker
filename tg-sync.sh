#!/bin/bash
# Incremental Telegram Sync Script
# Syncs new messages from Telegram to local SQLite database
# Uses JSONL format and date-based incremental sync

set -e

# Colors
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
BLUE='\033[0;34m'
NC='\033[0m'

# Config
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
CHAT_ID="-1001816391704"
CHAT_TITLE="ЖК Страна Озерная. Закрытый чат"
BATCH_SIZE=100
MAX_BATCHES=100

# Export Telegram credentials
export TG_API_ID=22903075
export TG_API_HASH=1c00b7cb3e92bd146f683924e422cc58

echo -e "${BLUE}━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━${NC}"
echo -e "${BLUE}  Telegram Incremental Sync Tool        ${NC}"
echo -e "${BLUE}━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━${NC}"
echo ""

# Get latest message date from database (for --since filter)
echo -e "${YELLOW}Checking local database...${NC}"
LATEST_DATE=$(sqlite3 "$SCRIPT_DIR/telegram_data.db" "SELECT MAX(date) FROM messages WHERE chat_id = $CHAT_ID;" 2>/dev/null || echo "")
LATEST_ID=$(sqlite3 "$SCRIPT_DIR/telegram_data.db" "SELECT MAX(id) FROM messages WHERE chat_id = $CHAT_ID;" 2>/dev/null || echo "0")

if [ -z "$LATEST_DATE" ]; then
    echo -e "${YELLOW}No existing data. Will fetch all available messages.${NC}"
    SINCE_ARG=""
else
    echo -e "Latest message: ID ${GREEN}$LATEST_ID${NC} from ${GREEN}$LATEST_DATE${NC}"
    SINCE_ARG="--since $LATEST_DATE"
fi
echo ""

# Fetch new messages from Telegram with pagination
echo -e "${YELLOW}Fetching new messages from Telegram...${NC}"
ALL_MSGS=$(mktemp)
TOTAL_NEW=0
OFFSET=0

for ((i=1; i<=MAX_BATCHES; i++)); do
    BATCH_FILE=$(mktemp)
    
    # Fetch batch in JSONL format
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
    
    echo -e "  Batch $i: ${GREEN}$COUNT${NC} messages (total so far: $TOTAL_NEW)"
done

if [ "$TOTAL_NEW" -eq "0" ]; then
    echo -e "${YELLOW}No new messages found${NC}"
    rm -f "$ALL_MSGS"
    exit 0
fi

echo -e "Fetched ${GREEN}$TOTAL_NEW${NC} new messages from Telegram"
echo ""

# Import to database
echo -e "${YELLOW}Importing to database...${NC}"
python3 "$SCRIPT_DIR/tg_storage.py" import "$ALL_MSGS" "$CHAT_ID" "$CHAT_TITLE"

# Clean up
rm -f "$ALL_MSGS"

# Show updated stats
echo ""
echo -e "${BLUE}━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━${NC}"
echo -e "${BLUE}  Sync completed!                       ${NC}"
echo -e "${BLUE}━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━${NC}"
echo ""
python3 "$SCRIPT_DIR/tg_storage.py" stats "$CHAT_ID"
