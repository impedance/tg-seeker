#!/bin/bash
# Bridge: channel discovery → tg-seeker
# Discover Telegram channels by keyword, then import to tg-seeker DB + sync messages
# Uses tg chat search for discovery (tg-discover requires separate TDLib server)
# Usage: ./tg-discover-to-seeker.sh "котельное оборудование" [limit]
#   limit: max channels to discover (default: 30)

set -e

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
QUERY="$1"
LIMIT="${2:-30}"

if [ -z "$QUERY" ]; then
    echo "Usage: ./tg-discover-to-seeker.sh <query> [limit]"
    echo "Example: ./tg-discover-to-seeker.sh \"котельное оборудование\" 30"
    exit 1
fi

export TG_API_ID=22903075
export TG_API_HASH=1c00b7cb3e92bd146f683924e422cc58

GREEN='\033[0;32m'
YELLOW='\033[1;33m'
BLUE='\033[0;34m'
RED='\033[0;31m'
NC='\033[0m'

echo -e "${BLUE}━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━${NC}"
echo -e "${BLUE}  Discover -> Import: $QUERY              ${NC}"
echo -e "${BLUE}  Limit: $LIMIT channels                 ${NC}"
echo -e "${BLUE}━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━${NC}"
echo ""

DISCOVER_OUTPUT=$(mktemp)
echo -e "${YELLOW}Step 1: Discovering channels via tg chat search...${NC}"

tg chat search "$QUERY" --limit "$LIMIT" --jsonl 2>/dev/null | grep '^{' > "$DISCOVER_OUTPUT"

CHANNEL_COUNT=$(wc -l < "$DISCOVER_OUTPUT" 2>/dev/null || echo "0")
echo -e "Found ${GREEN}$CHANNEL_COUNT${NC} channels"
echo ""

if [ "$CHANNEL_COUNT" -eq 0 ]; then
    echo -e "${YELLOW}No channels found for query: $QUERY${NC}"
    rm "$DISCOVER_OUTPUT"
    exit 0
fi

IMPORTED=0
FAILED=0

echo -e "${YELLOW}Step 2: Importing channels to tg-seeker...${NC}"
echo ""

while IFS= read -r line; do
    [ -z "$line" ] && continue

    RAW_ID=$(echo "$line" | jq -r '.id' 2>/dev/null)
    CHANNEL_TITLE=$(echo "$line" | jq -r '.title' 2>/dev/null)
    USERNAME=$(echo "$line" | jq -r '.username' 2>/dev/null)
    MEMBERS=$(echo "$line" | jq -r '.membersCount' 2>/dev/null)

    if [ -z "$RAW_ID" ] || [ "$RAW_ID" = "null" ]; then
        continue
    fi

    CHAT_ID="-100${RAW_ID}"

    if [ -z "$CHANNEL_TITLE" ] || [ "$CHANNEL_TITLE" = "null" ]; then
        CHANNEL_TITLE="Channel $RAW_ID"
    fi

    echo -e "${BLUE}--------------------------------------------------------------------------------${NC}"
    echo -e "Channel: ${GREEN}$CHANNEL_TITLE${NC} ($CHAT_ID) | ${MEMBERS} subs"

    if "$SCRIPT_DIR/tg-sync-chat.sh" "$CHAT_ID" "$CHANNEL_TITLE" < /dev/null 2>&1 | tail -3; then
        IMPORTED=$((IMPORTED + 1))
    else
        echo -e "  ${RED}Failed to sync${NC}"
        FAILED=$((FAILED + 1))
    fi

    sleep 1

done < "$DISCOVER_OUTPUT"

rm "$DISCOVER_OUTPUT"

echo ""
echo -e "${BLUE}━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━${NC}"
echo -e "${BLUE}  Pipeline complete!                     ${NC}"
echo -e "${BLUE}━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━${NC}"
echo ""
echo -e "  ${GREEN}Imported${NC}: $IMPORTED"
echo -e "  ${RED}Failed${NC}: $FAILED"
echo ""
echo -e "Run: ${YELLOW}make db-search-all QUERY=...${NC} to search across all chats"
