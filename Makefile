# Makefile for tg-seeker project
# Telegram automation and analysis tools

.PHONY: help tg-login tg-status tg-chats tg-ozernaya tg-sync tg-sync-shishkin tg-sync-shishkin-full db-init db-stats db-search db-search-shishkin db-search-all tg-discover-server tg-discover-login tg-discover-status tg-discover-setup tg-discover-discover tg-discover-search tg-discover-index tg-discover-harvest tg-discover-search-in-chat tg-discover-research tg-discover-quota tg-discover-cross-promo tg-discover-db-stats tg-discover-import tg-sync-chat tg-agent-acceptance tg-agent-benchmark clean db-lawyers db-extract-lawyers acceptance-all acceptance-sync acceptance-extract acceptance-contacts acceptance-owners acceptance-stats acceptance-graph acceptance-specialists acceptance-profiles acceptance-dashboard acceptance-concrete-extract acceptance-concrete-checklist

# Default target
help:
	@echo "Telegram Analysis Toolset"
	@echo "========================="
	@echo ""
	@echo "AUTHENTICATION:"
	@echo "  make tg-login         - Authenticate with Telegram (one-time setup)"
	@echo "  make tg-status        - Check Telegram authentication status"
	@echo ""
	@echo "TELEGRAM QUERIES (live):"
	@echo "  make tg-chats         - List your Telegram chats"
	@echo "  make tg-ozernaya      - Read latest messages from Ozernaya chat"
	@echo "  make tg-sync          - Sync new messages from Telegram to local DB"
	@echo "  make tg-sync-shishkin - Sync Shishkin channel (cold outreach)"
	@echo "  make tg-sync-shishkin-full - Full sync Shishkin (all history)"
	@echo ""
	@echo "DATABASE (local storage):"
	@echo "  make db-init          - Initialize SQLite database"
	@echo "  make db-stats         - Show Ozernaya chat statistics"
	@echo "  make db-stats-shishkin - Show Shishkin channel statistics"
	@echo "  make db-search QUERY=q - Search messages in Ozernaya chat"
	@echo "  make db-search-shishkin QUERY=q - Search Shishkin channel"
	@echo "  make db-search-all QUERY=q - Search across all chats"
	@echo "  make db-export        - Export database to JSONL"
	@echo "  make db-media-status  - Show which docs are downloaded"
	@echo "  make db-undownloaded  - List messages with undownloaded media"
	@echo ""
	@echo "ANALYSIS:"
	@echo "  make db-lawyers       - List known lawyers with mention stats"
	@echo "  make db-extract-lawyers - Extract lawyer data to JSON"
	@echo ""
	@echo "CHANNEL DISCOVERY:"
	@echo "  make tg-discover-server         - Start TDLib REST API server (auto-port)"
	@echo "  make tg-discover-login          - One-time interactive login (saves session)"
	@echo "  make tg-discover-status         - Check server health"
	@echo "  make tg-discover-setup          - Build TypeScript + init discover.db"
	@echo "  make tg-discover-discover QUERY=q - Full discovery pipeline (search + enrich + score)"
	@echo "  make tg-discover-search QUERY=q  - Quick search (channels only)"
	@echo "  make tg-discover-index          - Pre-index: collect channels into discover.db (FTS)"
	@echo "  make tg-discover-harvest QUERIES=q CHANNELS=@c CACHE=dir CACHE_TTL=3600 [REFRESH=1] [PROFILE=vacancies-noise] - Gather messages (cache-first) to cache/DB"
	@echo "  make tg-discover-search-in-chat CHAT=@ch QUERY=q - Search messages in one channel"
	@echo "  make tg-discover-research QUERY=q QUERY2=q2 - DB-first research: channels + in-chat messages"
	@echo "  make tg-discover-quota          - Show searchPublicPosts daily quota"
	@echo "  make tg-discover-cross-promo SEEDS=@ch1,@ch2 - Cross-promo graph"
	@echo "  make tg-discover-db-stats        - Show discover.db statistics"
	@echo "  make tg-discover-import QUERY=q  - Legacy: tg CLI search → import"
	@echo "  make tg-agent-acceptance       - Hermetic agent transport acceptance"
	@echo "  make tg-agent-benchmark        - Fixture-relative local latency baseline"
	@echo ""
	@echo "ACCEPTANCE ANALYSIS (apartment acceptance):"
	@echo "  make acceptance-all        - Full cycle: sync → extract → dashboard"
	@echo "  make acceptance-process    - Extract → process → dashboard (no sync)"
	@echo "  make acceptance-dashboard  - Generate HTML dashboard only"
	@echo "  make acceptance-extract    - Extract messages from DB"
	@echo "  make acceptance-contacts   - Extract specialist contacts"
	@echo "  make acceptance-owners     - Extract owner experiences"
	@echo "  make acceptance-stats      - Calculate statistics"
	@echo "  make acceptance-graph      - Build social graph"
	@echo "  make acceptance-specialists - Build specialist profiles"
	@echo "  make acceptance-profiles   - Build owner profiles"
	@echo "  make acceptance-concrete-checklist - Show concrete acceptance checklist"
	@echo ""
	@echo "MAINTENANCE:"
	@echo "  make clean            - Clean temporary files"

# ============================================================================
# AUTHENTICATION
# ============================================================================

# Telegram authentication with saved phone number
tg-login:
	@./tg-login.sh

# Check auth status
tg-status:
	@./tools/tg.sh auth status --human

# ============================================================================
# TELEGRAM QUERIES (requires authentication)
# ============================================================================

# List all chats
tg-chats:
	@./tools/tg.sh chat list --human --limit 50

# Read latest messages from Ozernaya chat
tg-ozernaya:
	@./tools/tg.sh message history -1001816391704 --limit 30 --human 2>/dev/null || \
	 echo "Error: Make sure you're authenticated (make tg-login)"

# Incremental sync from Telegram to local DB
tg-sync:
	@./tg-sync.sh

# Sync Shishkin channel (cold outreach) — incremental
tg-sync-shishkin:
	@./tg-sync-shishkin.sh

# Full sync Shishkin channel (all history)
tg-sync-shishkin-full:
	@./tg-sync-shishkin.sh --full

# ============================================================================
# DATABASE OPERATIONS (local storage)
# ============================================================================

# Initialize database
db-init:
	@python3 tg_storage.py init

# Import existing JSONL files
db-import:
	@python3 tg_storage.py import messages_clean.jsonl -1001816391704 "ЖК Страна Озерная. Закрытый чат"

# Show database statistics
db-stats:
	@python3 tg_storage.py stats -1001816391704

db-stats-shishkin:
	@python3 tg_storage.py stats -1001828150072

# Search messages in Ozernaya chat (usage: make db-search QUERY=ЗОС)
db-search:
	@python3 tg_storage.py search "$(QUERY)" -1001816391704 50

# Search Shishkin channel
db-search-shishkin:
	@python3 tg_storage.py search "$(QUERY)" -1001828150072 50

# Search across all chats
db-search-all:
	@python3 tg_storage.py search_all "$(QUERY)" $(LIMIT)

# Search for ЗОС/РНВЭ topics
db-search-permission:
	@echo "Searching for ЗОС..."
	@python3 tg_storage.py search "ЗОС" -1001816391704 20
	@echo ""
	@echo "Searching for РНВЭ..."
	@python3 tg_storage.py search "РНВЭ" -1001816391704 20

# Export database to JSONL
db-export:
	@python3 tg_storage.py export -1001816391704 ozernaya_export.jsonl

# Channel discovery defaults
LIMIT ?= 50
FORMAT ?= toon
SAVE ?= 1
SCOPE ?= channels
DEPTH ?= 2
OUTPUT ?=
SEEDS ?=
TELEGRAM_API_PORT ?= 8888
QUERIES ?= бизнес,маркетинг,реклама,финансы,стройка,ремонт,дизайн,технологии,стартапы,обучение
CHAT ?=
QUERY2 ?=

# ============================================================================
# CHANNEL DISCOVERY
# ============================================================================

TG_DISCOVER_DIR = tg-discover

tg-agent-acceptance:
	@bash tests/blackbox/tg-agent-acceptance.sh

tg-agent-benchmark:
	@bash tests/blackbox/tg-agent-benchmark.sh

tg-discover-server:
	@echo "Starting TDLib REST API server..."
	@cd $(TG_DISCOVER_DIR) && TELEGRAM_API_PORT=$(TELEGRAM_API_PORT) node dist/server.js

# One-time interactive login (asks code once, saves session to ~/.tdlib-session)
tg-discover-login:
	@echo "Starting server in interactive login mode. Enter the code when prompted."
	@cd $(TG_DISCOVER_DIR) && TG_INTERACTIVE=1 TELEGRAM_API_PORT=$(TELEGRAM_API_PORT) node dist/server.js

tg-discover-status:
	@PORT=$$(cat /tmp/tg-discover.port 2>/dev/null || echo $(TELEGRAM_API_PORT)); \
	 curl -s "http://localhost:$$PORT/api/health" | python3 -m json.tool 2>/dev/null || echo "Server not reachable"

tg-discover-setup:
	@echo "Building tg-discover..."
	@cd $(TG_DISCOVER_DIR) && npm run build
	@echo "Initializing discover.db..."
	@cd $(TG_DISCOVER_DIR) && node dist/cli.js db init

tg-discover-discover:
	@cd $(TG_DISCOVER_DIR) && node dist/cli.js discover "$(QUERY)" --limit $(LIMIT) --format $(FORMAT) --save $(if $(OUTPUT),--output $(OUTPUT),)

tg-discover-search:
	@cd $(TG_DISCOVER_DIR) && node dist/cli.js search "$(QUERY)" --limit $(LIMIT) --scope $(SCOPE) --format $(FORMAT)

# Pre-index: background channel collection (tg chat search → discover.db, FTS)
tg-discover-index:
	@cd $(TG_DISCOVER_DIR) && node dist/cli.js db index "$(QUERIES)"

# Harvest: gather messages (global search + channel history) → cache + optional DB
# Cache-first: repeats read manifest-backed cache (--cache-ttl, default 3600s);
# --refresh forces live; --profile filters output (e.g. vacancies-noise).
tg-discover-harvest:
	@cd $(TG_DISCOVER_DIR) && node dist/cli.js harvest --queries "$(QUERIES)" --channels "$(CHANNELS)" --limit $(LIMIT) --save --format $(FORMAT) $(if $(CACHE),--cache "$(CACHE)",) $(if $(CACHE_TTL),--cache-ttl $(CACHE_TTL),) $(if $(REFRESH),--refresh,) $(if $(PROFILE),--profile $(PROFILE),)

# Search messages inside one channel (server searchPublicPosts filtered by chat)
tg-discover-search-in-chat:
	@cd $(TG_DISCOVER_DIR) && node dist/cli.js search-in-chat "$(CHAT)" "$(QUERY)" --limit $(LIMIT) --format $(FORMAT)

# Agent pipeline: channels (DB first, live top-up) + in-chat messages in one call
tg-discover-research:
	@cd $(TG_DISCOVER_DIR) && node dist/cli.js research "$(QUERY)" "$(QUERY2)" --limit $(LIMIT) --format $(FORMAT)

tg-discover-quota:
	@cd $(TG_DISCOVER_DIR) && node dist/cli.js quota

tg-discover-cross-promo:
	@cd $(TG_DISCOVER_DIR) && node dist/cli.js cross-promo graph --seeds "$(SEEDS)" --depth $(DEPTH) --limit $(LIMIT) $(if $(OUTPUT),--output $(OUTPUT),)

tg-discover-db-stats:
	@cd $(TG_DISCOVER_DIR) && node dist/cli.js db stats

tg-discover-import:
	@./tg-discover-to-seeker.sh "$(QUERY)" $(LIMIT)

tg-sync-chat:
	@./tg-sync-chat.sh "$(ID)" "$(TITLE)" $(ARGS)

# ============================================================================
# ANALYSIS QUERIES
# ============================================================================

# Show known lawyers with mention stats
db-lawyers:
	@python3 tg_legal.py list

# Extract & save lawyer data to JSON
db-extract-lawyers:
	@python3 tg_legal.py extract

# Get latest info about construction status
analyze-status:
	@echo "Latest construction status updates:"
	@echo "===================================="
	@python3 tg_storage.py search "ЗОС получен" -1001816391704 10 || true
	@python3 tg_storage.py search "комиссия была" -1001816391704 10 || true
	@python3 tg_storage.py search "РНВЭ будет" -1001816391704 10 || true

# ============================================================================
# ACCEPTANCE ANALYSIS (apartment acceptance)
# ============================================================================

# 1. Sync new messages from Telegram
acceptance-sync:
	@./tg-sync.sh
	@echo "Sync complete"

# 2. Extract all acceptance-related messages from DB
acceptance-extract:
	@python3 extract_acceptance.py

# 3. Extract specialist contacts from acceptance messages
acceptance-contacts: acceptance-extract
	@python3 extract_acceptance_contacts.py

# 4. Extract owner experiences
acceptance-owners: acceptance-extract
	@python3 extract_owner_experience.py

# 5. Calculate statistics
acceptance-stats: acceptance-extract
	@python3 stats_acceptance.py

# 6. Build social graph
acceptance-graph: acceptance-extract
	@python3 graph_acceptance.py

# 7. Build specialist profiles
acceptance-specialists: acceptance-contacts
	@python3 profile_acceptance_specialists.py

# 8. Build owner profiles
acceptance-profiles: acceptance-owners
	@python3 profile_owners.py

# 9. Generate dashboard (requires all data)
acceptance-dashboard: acceptance-extract acceptance-stats acceptance-graph acceptance-specialists acceptance-profiles
	@python3 generate_acceptance_dashboard.py
	@echo "Dashboard: acceptance_dashboard.html"

# Full acceptance analysis pipeline (without TG sync)
acceptance-process: acceptance-extract acceptance-contacts acceptance-owners acceptance-stats acceptance-graph acceptance-specialists acceptance-profiles acceptance-dashboard
	@echo "Acceptance analysis complete. Open acceptance_dashboard.html"

# Full cycle including sync
acceptance-all: acceptance-sync acceptance-process
	@echo "Full acceptance analysis complete."

# 10. Extract concrete (бетон/без отделки) messages for checklist
acceptance-concrete-extract:
	@python3 extract_concrete_acceptance.py

# 11. Show concrete acceptance checklist
acceptance-concrete-checklist:
	@echo "Concrete acceptance checklist: acceptance_checklist_beton.md"
	@wc -l acceptance_checklist_beton.md
	@echo "Source data: acceptance_concrete_messages.jsonl"

# ============================================================================
# MAINTENANCE
# ============================================================================

# Media download tracking
db-media-status:
	@python3 mark_media_downloaded.py status

db-media-scan:
	@python3 mark_media_downloaded.py scan

db-undownloaded:
	@python3 tg_storage.py undownloaded -1001816391704

# Clean temporary files
clean:
	@echo "Cleaning temporary files..."
	@rm -f *.tmp *.log *.temp
	@rm -f telegram_data.db-journal

# Full reset (careful!)
reset-db:
	@echo "WARNING: This will delete all local data!"
	@read -p "Are you sure? (yes/no): " confirm && [ "$$confirm" = "yes" ] && \
	 rm -f telegram_data.db && python3 tg_storage.py init || echo "Cancelled"
