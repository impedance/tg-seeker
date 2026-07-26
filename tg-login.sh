#!/bin/bash
# Telegram Quick Login - One-key authentication
# Usage: ./tg-login.sh
# The script will show your saved phone - just copy and paste!

set -e

# Colors for output
RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
BLUE='\033[0;34m'
CYAN='\033[0;36m'
BOLD='\033[1m'
NC='\033[0m' # No Color

# Get script directory
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

# Load environment variables
if [ -f "$SCRIPT_DIR/.env" ]; then
    export $(grep -v '^#' "$SCRIPT_DIR/.env" | xargs)
fi

TG_PHONE=${TG_PHONE:-""}

clear
echo -e "${CYAN}╔════════════════════════════════════════════════╗${NC}"
echo -e "${CYAN}║                                                ║${NC}"
echo -e "${CYAN}║     📱 Telegram Quick Login Tool              ║${NC}"
echo -e "${CYAN}║                                                ║${NC}"
echo -e "${CYAN}╚════════════════════════════════════════════════╝${NC}"
echo ""

# Check if tg is installed
if ! command -v tg &> /dev/null; then
    echo -e "${YELLOW}⏳ Installing telegram-cli...${NC}"
    npm install -g @miolamio/tg-cli
fi

# Export API credentials
export TG_API_ID=${TG_API_ID:-22903075}
export TG_API_HASH=${TG_API_HASH:-1c00b7cb3e92bd146f683924e422cc58}

echo -e "${GREEN}✓ API credentials loaded${NC}"
echo ""

# Check current auth status
echo -e "${BLUE}━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━${NC}"
echo -e "${BLUE}  Checking authentication status...${NC}"
echo -e "${BLUE}━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━${NC}"

if tg auth status 2>/dev/null | grep -q '"authorized":true'; then
    echo ""
    echo -e "${GREEN}╔══════════════════════════════════════════════╗${NC}"
    echo -e "${GREEN}║                                              ║${NC}"
    echo -e "${GREEN}║     ✓ Already authenticated!                 ║${NC}"
    echo -e "${GREEN}║                                              ║${NC}"
    echo -e "${GREEN}╚══════════════════════════════════════════════╝${NC}"
    echo ""
    tg auth status --human 2>/dev/null || tg auth status
    echo ""
    echo -e "${CYAN}Quick commands:${NC}"
    echo -e "  ${YELLOW}make tg-chats${NC}     → List all your chats"
    echo -e "  ${YELLOW}make tg-ozernaya${NC}  → Read Ozernaya messages"
    echo -e "  ${YELLOW}make tg-status${NC}    → Check auth status"
    exit 0
fi

echo ""
echo -e "${YELLOW}⚠ Session expired or not authenticated${NC}"
echo ""

# Show saved phone number prominently
if [ -n "$TG_PHONE" ]; then
    echo -e "${CYAN}━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━${NC}"
    echo -e "${CYAN}  YOUR SAVED PHONE NUMBER:                     ${NC}"
    echo -e "${CYAN}                                               ${NC}"
    echo -e "${CYAN}     ${BOLD}${YELLOW}$TG_PHONE${NC}${CYAN}                         ${NC}"
    echo -e "${CYAN}                                               ${NC}"
    echo -e "${CYAN}━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━${NC}"
    echo ""
    
    # Try to copy to clipboard
    if command -v xclip &> /dev/null; then
        echo "$TG_PHONE" | xclip -selection clipboard 2>/dev/null
        echo -e "${GREEN}✓ Phone number copied to clipboard!${NC}"
    elif command -v xsel &> /dev/null; then
        echo "$TG_PHONE" | xsel --clipboard --input 2>/dev/null
        echo -e "${GREEN}✓ Phone number copied to clipboard!${NC}"
    elif command -v pbcopy &> /dev/null; then
        echo "$TG_PHONE" | pbcopy 2>/dev/null
        echo -e "${GREEN}✓ Phone number copied to clipboard!${NC}"
    else
        echo -e "${YELLOW}💡 Tip:${NC} Select and copy the number above ↑"
    fi
    
    echo ""
    echo -e "${GREEN}📋 Instructions:${NC}"
    echo -e "   1. When prompted, ${BOLD}paste${NC} this number (Ctrl+V or Cmd+V)"
    echo -e "   2. Enter the code from SMS/Telegram"
    echo -e "   3. If you have 2FA, enter your password"
    echo ""
else
    echo -e "${YELLOW}━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━${NC}"
    echo -e "${YELLOW}  No saved phone number found                  ${NC}"
    echo -e "${YELLOW}                                               ${NC}"
    echo -e "${YELLOW}  Add this to your .env file:                 ${NC}"
    echo -e "${YELLOW}  TG_PHONE=+79123456789                       ${NC}"
    echo -e "${YELLOW}━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━${NC}"
    echo ""
fi

echo -e "${BLUE}━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━${NC}"
echo -e "${BLUE}  Starting Telegram authentication...          ${NC}"
echo -e "${BLUE}━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━${NC}"
echo ""

# Run login
tg auth login

echo ""
echo -e "${BLUE}━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━${NC}"
echo -e "${BLUE}  Login process completed                      ${NC}"
echo -e "${BLUE}━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━${NC}"
echo ""

# Verify
if tg auth status 2>/dev/null | grep -q '"authorized":true'; then
    echo -e "${GREEN}╔══════════════════════════════════════════════╗${NC}"
    echo -e "${GREEN}║                                              ║${NC}"
    echo -e "${GREEN}║     ✓ Successfully authenticated!            ║${NC}"
    echo -e "${GREEN}║                                              ║${NC}"
    echo -e "${GREEN}╚══════════════════════════════════════════════╝${NC}"
    echo ""
    echo -e "${CYAN}Available commands:${NC}"
    echo -e "  ${YELLOW}make tg-login${NC}     → Re-authenticate if needed"
    echo -e "  ${YELLOW}make tg-status${NC}    → Check auth status"
    echo -e "  ${YELLOW}make tg-chats${NC}     → List your chats"
    echo -e "  ${YELLOW}make tg-ozernaya${NC}  → Read Ozernaya messages"
    echo -e "  ${YELLOW}make tg-search-permission${NC} → Search for permission docs"
    echo ""
else
    echo -e "${YELLOW}⚠ Authentication may not be complete${NC}"
    echo "Run 'make tg-status' to check current status"
fi
