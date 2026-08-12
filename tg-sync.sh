#!/bin/bash
# Incremental Telegram Sync Script with Forum Topic Support
# Syncs new messages from ALL forum topics to local SQLite database
#
# Key optimizations:
# - Iterates ALL forum topics (not just "Общий чат")
# - Stops when hitting already-known messages (INSERT OR IGNORE)
# - Rate-limited: 1-2s between batches, 3-5s between topics
# - No daemon needed — single connection per topic

set -e

# Colors
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
BLUE='\033[0;34m'
RED='\033[0;31m'
NC='\033[0m'

# Config
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
CHAT_ID="-1001816391704"
CHAT_TITLE="ЖК Страна Озерная. Закрытый чат"
BATCH_SIZE=50
MAX_BATCHES=20
BATCH_SLEEP=1      # seconds between batches (rate limit)
TOPIC_SLEEP=3      # seconds between topics (rate limit)

# Export Telegram credentials
export TG_API_ID=22903075
export TG_API_HASH=1c00b7cb3e92bd146f683924e422cc58

echo -e "${BLUE}━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━${NC}"
echo -e "${BLUE}  Telegram Incremental Sync (Topics)    ${NC}"
echo -e "${BLUE}━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━${NC}"
echo ""

# ── Step 1: Fetch forum topics ──
echo -e "${YELLOW}Fetching forum topics...${NC}"
TOPICS_JSON=$(tg chat topics "$CHAT_ID" --limit 50 --jsonl 2>/dev/null | grep -v '^\[' | grep -v 'INFO' | grep -v 'WARN' | grep '^{' || true)

if [ -z "$TOPICS_JSON" ]; then
    echo -e "${RED}No topics found or auth error${NC}"
    exit 1
fi

# Parse topics: extract id and title
topic_count=$(echo "$TOPICS_JSON" | wc -l)
echo -e "Found ${GREEN}$topic_count${NC} topics"
echo ""

# ── Step 2: Sync each topic ──
GRAND_TOTAL=0
TOPIC_INDEX=0

# Use process substitution to avoid subshell for counter variables
while IFS= read -r topic_line; do
    [ -z "$topic_line" ] && continue

    TOPIC_ID=$(echo "$topic_line" | python3 -c "import sys,json; d=json.load(sys.stdin); print(d['id'])")
    TOPIC_TITLE=$(echo "$topic_line" | python3 -c "import sys,json; d=json.load(sys.stdin); print(d.get('title',''))")

    TOPIC_INDEX=$((TOPIC_INDEX + 1))
    echo -e "${BLUE}── Topic $TOPIC_INDEX/$topic_count: ${GREEN}${TOPIC_TITLE}${NC} (id=${TOPIC_ID}) ──"

    # Get last known message ID for this topic
    KNOWN_MAX=$("$SCRIPT_DIR"/tg_storage.py topic-latest "$CHAT_ID" "$TOPIC_ID" 2>/dev/null || echo "0")
    echo -e "  Known max ID: ${KNOWN_MAX}"

    TOPIC_IMPORTED=0
    TOPIC_BATCHES=0
    ZERO_STREAK=0

    for ((batch=1; batch<=MAX_BATCHES; batch++)); do
        BATCH_FILE=$(mktemp)

        OFFSET=$(( (batch - 1) * BATCH_SIZE ))

        # Fetch batch
        tg message history "$CHAT_ID" \
            --topic "$TOPIC_ID" \
            --limit "$BATCH_SIZE" \
            --offset "$OFFSET" \
            --jsonl 2>/dev/null \
            | grep -v '^\[' | grep -v 'INFO' | grep -v 'WARN' > "$BATCH_FILE" || true

        LINE_COUNT=$(wc -l < "$BATCH_FILE" 2>/dev/null || echo "0")

        if [ "$LINE_COUNT" -eq 0 ]; then
            rm -f "$BATCH_FILE"
            break
        fi

        # Import with thread_id
        IMPORT_OUT=$("$SCRIPT_DIR"/tg_storage.py import "$BATCH_FILE" "$CHAT_ID" "$CHAT_TITLE" "$TOPIC_ID" 2>/dev/null)
        NEW_COUNT=$(echo "$IMPORT_OUT" | grep -oP 'Imported:\s+\K\d+' || echo "0")
        SKIP_COUNT=$(echo "$IMPORT_OUT" | grep -oP 'Skipped.*:\s+\K\d+' || echo "0")

        rm -f "$BATCH_FILE"

        NEW_COUNT=${NEW_COUNT:-0}
        SKIP_COUNT=${SKIP_COUNT:-0}

        TOPIC_IMPORTED=$((TOPIC_IMPORTED + NEW_COUNT))
        TOPIC_BATCHES=$batch

        echo -e "  Batch $batch: +${GREEN}${NEW_COUNT}${NC} new, ${YELLOW}${SKIP_COUNT}${NC} skipped (offset $OFFSET)"

        if [ "$NEW_COUNT" -eq 0 ]; then
            ZERO_STREAK=$((ZERO_STREAK + 1))
            if [ "$ZERO_STREAK" -ge 2 ]; then
                break
            fi
        else
            ZERO_STREAK=0
        fi

        # Rate limit between batches
        sleep "$BATCH_SLEEP"
    done

    # Update sync state
    if [ "$TOPIC_IMPORTED" -gt 0 ]; then
        NEW_MAX=$("$SCRIPT_DIR"/tg_storage.py topic-latest "$CHAT_ID" "$TOPIC_ID" 2>/dev/null || echo "0")
        "$SCRIPT_DIR"/tg_storage.py update-sync "$CHAT_ID" "$TOPIC_ID" "$TOPIC_TITLE" "${NEW_MAX:-0}"
    fi

    GRAND_TOTAL=$((GRAND_TOTAL + TOPIC_IMPORTED))
    echo -e "  Topic total: +${GREEN}${TOPIC_IMPORTED}${NC} new messages in ${TOPIC_BATCHES} batches"
    echo ""

    # Rate limit between topics
    if [ "$TOPIC_INDEX" -lt "$topic_count" ]; then
        sleep "$TOPIC_SLEEP"
    fi
done <<< "$TOPICS_JSON"

# ── Summary ──
echo -e "${BLUE}━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━${NC}"
echo -e "${BLUE}  Sync completed!                       ${NC}"
echo -e "${BLUE}━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━${NC}"
echo ""
echo -e "Total new messages: ${GREEN}${GRAND_TOTAL}${NC}"
echo ""
python3 "$SCRIPT_DIR"/tg_storage.py stats "$CHAT_ID"
