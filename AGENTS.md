# AGENTS.md - Telegram Chat Analysis System

## Overview

This project provides a complete system for collecting, storing, and analyzing Telegram chat data. It supports multiple chats with separate storage and incremental synchronization.

## Architecture1

```
Telegram API → tg-cli → SQLite DB → Analysis/Search
                    ↓
              JSONL Export (backup)
```

## Quick Start

### 1. Authentication (One-time setup)

```bash
# Login to Telegram
make tg-login

# Check status
make tg-status
```

### 2. Initialize Database

```bash
# Create SQLite database with all required tables
make db-init
```

### 3. Sync Data

```bash
# Sync Ozernaya chat (incremental)
make tg-sync

# Or manually for any chat:
./tg-sync-chat.sh -1001234567890 "Chat Title"
```

### 4. Analyze

```bash
# Search locally (fast)
make db-search QUERY="ЗОС"

# Get statistics
make db-stats
```

## Database Schema

### Table: `messages`
Primary storage for all chat messages.

```sql
CREATE TABLE messages (
    id INTEGER,              -- Message ID from Telegram
    chat_id INTEGER,         -- Chat ID (e.g., -1001816391704)
    chat_title TEXT,         -- Chat name for reference
    text TEXT,               -- Message content
    date TEXT,               -- ISO 8601 timestamp
    sender_id INTEGER,       -- User ID
    sender_name TEXT,        -- Display name
    reply_to_msg_id INTEGER, -- Thread reference
    forward_from TEXT,       -- JSON of forward info
    media_type TEXT,         -- photo, video, document, etc.
    message_type TEXT,       -- message, service, etc.
    views INTEGER,           -- For channels
    forwards INTEGER,        -- Forward count
    edit_date TEXT,          -- When edited
    created_at TEXT          -- When imported to DB
);
```

**Indexes:**
- `idx_messages_date` - Fast time-based queries
- `idx_messages_chat` - Filter by chat
- `idx_messages_sender` - Filter by user
- `idx_messages_text` - Full-text search

### Table: `users`
Cache for user metadata.

```sql
CREATE TABLE users (
    id INTEGER PRIMARY KEY,
    username TEXT,
    first_name TEXT,
    last_name TEXT,
    phone TEXT,
    bio TEXT,
    updated_at TEXT
);
```

### Table: `chats`
Chat metadata and sync tracking.

```sql
CREATE TABLE chats (
    id INTEGER PRIMARY KEY,
    title TEXT,
    type TEXT,               -- channel, group, supergroup
    username TEXT,
    last_synced_msg_id INTEGER, -- For incremental sync
    last_synced_at TEXT,
    updated_at TEXT
);
```

## Available Commands

### Authentication

```bash
make tg-login              # Interactive login
make tg-status             # Check auth status
```

### Data Collection

```bash
make tg-sync               # Sync Ozernaya chat (incremental)
make tg-chats              # List all Telegram chats
make tg-ozernaya           # Read live messages from Ozernaya
```

### Database Operations

```bash
make db-init               # Initialize database
make db-stats              # Show statistics
make db-search QUERY=x     # Search messages
make db-export             # Export to JSONL
make db-search-permission  # Search ЗОС/РНВЭ topics
```

### Analysis

```bash
make analyze-status        # Construction status analysis
make db-lawyers            # List known lawyers with stats
make db-extract-lawyers    # Extract & save lawyer data to JSON
```

### Acceptance Analysis (приемка квартир)

Full pipeline — extract, process, and visualize all messages about apartment acceptance:

```bash
make acceptance-all             # Full cycle: sync → extract → HTML dashboard
make acceptance-process         # No sync, just process existing data
make acceptance-dashboard       # Regenerate HTML dashboard only
make acceptance-extract         # Extract acceptance messages from DB → acceptance_all.jsonl
make acceptance-contacts        # Find specialist contacts (phones, @usernames)
make acceptance-owners          # Find owner experience stories
make acceptance-stats           # Calculate statistics → acceptance_stats.json
make acceptance-graph           # Build social graph → acceptance_graph.json
make acceptance-specialists     # Build specialist profiles
make acceptance-profiles        # Build owner profiles
```

**Output files:**
| File | Contents |
|------|----------|
| `acceptance_all.jsonl` | All 1179+ messages mentioning приемка-related keywords |
| `acceptance_contacts.json` | Extracted phones and @usernames in acceptance context |
| `acceptance_owners.json` | Owner experience stories with status, section, defects |
| `acceptance_stats.json` | Statistical metrics (monthly activity, top keywords, etc.) |
| `acceptance_graph.json` | Social graph nodes/edges for reply network |
| `acceptance_specialists.json` | Structured profiles of 7 known specialists |
| `acceptance_owner_profiles.json` | Detailed profiles of top-20 owners |
| `acceptance_dashboard.html` | **Self-contained HTML dashboard** (no server needed) |
| `acceptance_APP.md` | **АПП-разбор**: что подсовывают на подписание (ДС, п.3/7/8, инструкция, Sign.Me), что исключать/включать, шаблоны заявлений, все фишки и косяки с msg ID |
| `acceptance_checklist_beton.md` | Чеклист приёмки квартиры в бетоне (зоны осмотра, дефекты, нормы) |

**Dashboard sections:**
- Stat cards (messages, participants, specialists, graph edges)
- Activity by month & weekday (Chart.js)
- Top keywords (horizontal bar)
- Keyword group distribution (doughnut)
- Top-20 active users with role badges
- Expandable specialist cards (contacts, pricing, reviews, key messages)
- Owner experience cards (status, section, defects, recommendations)
- Defect distribution by category (doughnut)
- Social graph (D3.js force-directed, drag/zoom)
- Insights & useful links

### Direct Python API

```bash
# Initialize
python3 tg_storage.py init

# Import JSONL
python3 tg_storage.py import <file.jsonl> <chat_id> "Chat Title"

# Search
python3 tg_storage.py search "query" [chat_id] [limit]

# Statistics
python3 tg_storage.py stats [chat_id]

# Get latest message ID (for sync)
python3 tg_storage.py latest <chat_id>

# Export
python3 tg_storage.py export [chat_id] [output.jsonl]
```

## Adding New Chats

### Step 1: Find Chat ID

```bash
make tg-chats
# Look for your chat in the output
# ID format: -1001234567890 (channels/groups)
```

### Step 2: Create Sync Script

Create `tg-sync-<chat_name>.sh`:

```bash
#!/bin/bash
CHAT_ID="-1001234567890"
CHAT_TITLE="Your Chat Name"
./tg-sync-chat.sh "$CHAT_ID" "$CHAT_TITLE"
```

### Step 3: Add to Makefile

```makefile
# Add new target
tg-sync-<chat_name>:
	@./tg-sync-<chat_name>.sh
```

### Step 4: Initial Import

```bash
# First full sync
python3 tg_storage.py import <exported_file.jsonl> -1001234567890 "Your Chat Name"

# Or use generic sync script
./tg-sync-chat.sh -1001234567890 "Your Chat Name"
```

## Working with Multiple Chats

### List All Chats in Database

```bash
sqlite3 telegram_data.db "SELECT DISTINCT chat_id, chat_title FROM messages ORDER BY chat_title"
```

### Search in Specific Chat

```bash
# Via Makefile
make db-search QUERY="keyword"
# (Searches Ozernaya by default)

# Via Python - specify chat_id
python3 tg_storage.py search "keyword" -1001234567890 50
```

### Get Stats for Specific Chat

```bash
make db-stats
# (Shows Ozernaya stats by default)

# For other chat
python3 tg_storage.py stats -1001234567890
```

## Data Retention Strategy

### Incremental Sync
- Store `last_synced_msg_id` in `chats` table
- Only fetch messages newer than last ID
- Prevents duplicates (UNIQUE constraint on chat_id + id)

### Backup
```bash
# Export all data
python3 tg_storage.py export

# Export specific chat
python3 tg_storage.py export -1001234567890 backup.jsonl
```

### Data Integrity
- Primary key: `(chat_id, id)` - prevents duplicates
- Automatic timestamps on import
- JSON serialization for complex fields

## Common Queries

### Search by Date Range
```sql
SELECT * FROM messages 
WHERE chat_id = -1001816391704 
  AND date BETWEEN '2026-05-01' AND '2026-05-15'
ORDER BY date;
```

### Find Replies to Specific Message
```sql
SELECT * FROM messages 
WHERE reply_to_msg_id = 12345 
  AND chat_id = -1001816391704
ORDER BY date;
```

### Most Active Users
```sql
SELECT sender_name, COUNT(*) as count 
FROM messages 
WHERE chat_id = -1001816391704
GROUP BY sender_id 
ORDER BY count DESC 
LIMIT 10;
```

### Search Multiple Terms
```sql
SELECT * FROM messages 
WHERE chat_id = -1001816391704
  AND (text LIKE '%ЗОС%' OR text LIKE '%РНВЭ%')
ORDER BY date DESC;
```

## File Structure

```
/home/spec/work/tg-seeker/
├── AGENTS.md                    # This file
├── Makefile                     # All commands
├── .env                         # API credentials
├── tg-login.sh                  # Authentication helper
├── tg-sync.sh                   # Ozernaya sync
├── tg-sync-chat.sh              # Generic chat sync
├── tg_storage.py                # Python storage API
├── tg_legal.py                  # Lawyer extraction & analysis
├── telegram_data.db             # SQLite database
├── queries.sql                  # Useful SQL queries
├── messages_clean.jsonl         # Original export (legacy)
└── backups/                     # Manual backup location
    └── ozernaya_2026-05-15.jsonl
```

## Environment Variables

Required in `.env`:
```bash
TG_API_ID=22903075
TG_API_HASH=1c00b7cb3e92bd146f683924e422cc58
TG_PHONE=+79296212402
```

## Best Practices

1. **Always sync incrementally** - Use `make tg-sync` or custom scripts
2. **Search locally first** - Use `make db-search` instead of live queries
3. **Backup regularly** - Export to JSONL before major operations
4. **Use transactions** - SQLite is ACID-compliant
5. **Index properly** - Don't remove indexes, they speed up searches 100x

## Troubleshooting

### Database locked
```bash
# Kill any hanging processes
lsof telegram_data.db
# Wait a moment and retry
```

### Sync failed
```bash
# Check auth
make tg-status

# Re-authenticate if needed
make tg-login
```

### Missing messages
```bash
# Check latest ID in DB
python3 tg_storage.py latest -1001816391704

# Manually fetch recent
export TG_API_ID=22903075
export TG_API_HASH=1c00b7cb3e92bd146f683924e422cc58
tg message history -1001816391704 --limit 100 --toon > temp.jsonl
python3 tg_storage.py import temp.jsonl -1001816391704 "Chat"
```

## Extending the System

### Adding New Tables
Edit `tg_storage.py` function `init_database()` and add:

```python
cursor.execute('''
    CREATE TABLE IF NOT EXISTS your_table (
        id INTEGER PRIMARY KEY,
        ...
    )
''')
```

### Custom Analysis Scripts
Create new Python scripts using the storage API:

```python
import sqlite3

def analyze_chat(chat_id):
    conn = sqlite3.connect('telegram_data.db')
    cursor = conn.cursor()
    # Your analysis here
    conn.close()
```

### Web Interface (Future)
The SQLite database can be served via:
- Datasette (Python)
- SQLite REST API
- Direct file access for analysis tools

## Channel Discovery (tg-discover)

`tg-discover` — поиск Telegram-каналов по ключевым словам, контенту и графу кросс-промо.
Использует TDLib (свой сервер) для глобального поиска по всем публичным каналам Telegram.

**Архитектура:**
```
src/server.ts (TDLib REST :8081) ← tdl + prebuilt-tdlib
        ↓
src/client/tdlib-client.ts (HTTP-клиент + rate limiter)
        ↓
src/commands/search.ts (discoverChannels, searchPosts, searchAll)
        ↓
src/enrich/pipeline.ts (обогащение: resolve + history + activity)
        ↓
src/score/engine.ts (6-факторный скоринг)
        ↓
src/cli.ts (CLI: search, discover, channel, db, export, cross-promo)
```

**Форматы вывода (флаг `--format`):**
| Формат | Для чего |
|--------|---------|
| `toon` | **По умолчанию.** Token-эффективный для AI-агентов: одна строка на канал |
| `json` | Машинная обработка |
| `jsonl` | Поточный импорт |
| `csv` | Таблицы/Excel |
| `md` | Читаемый Markdown |

**TOON-формат (пример):**
```
--- search: "ремонт квартир" | found: 15 | method: searchAll ---

CHANNEL | @remontkv | Ремонт квартир | subs: 12.3K ✓ | score: 85 | tier: a
  desc: Канал про качественный ремонт квартир в Москве
  score: kw=30 sub=20 act=15 eng=12 ver=5 pen=0 → total=82
  link: https://t.me/remontkv
```

**Быстрый старт (`make`):**
```bash
make tg-discover-setup                                      # Сборка + init discover.db
make tg-discover-server                                     # Запустить TDLib-сервер (отдельный терминал)
make tg-discover-discover QUERY="ремонт квартир" LIMIT=20   # Полный пайплайн (search → enrich → score)
make tg-discover-discover QUERY="стройка" FORMAT=json       # JSON вместо TOON
make tg-discover-search QUERY="дизайн" SCOPE=posts           # Поиск по постам
make tg-discover-cross-promo SEEDS=@remontkv,@designer      # Граф кросс-промо
make tg-discover-db-stats                                    # Статистика discover.db
```

**Rate limits (token-bucket, ~3x запас от реальных лимитов):**
- `searchPublicPosts`: 0.1/с (1 запрос в 10 сек)
- `searchPublicChats`: 0.5/с (1 в 2 сек)
- `getChat`: 1/с (до 10 burst)

**Команды CLI (низкоуровневые):**
```bash
node dist/cli.js discover "query" --limit 50 --format toon   # Обнаружение каналов
node dist/cli.js search "query" --scope posts                 # Поиск постов
node dist/cli.js channel @username                            # Инфо о канале
node dist/cli.js db init|stats|list|sync                      # Управление БД
node dist/cli.js export result.jsonl --format md              # Конвертация форматов
node dist/cli.js quota                                        # Дневная квота поиска
node dist/cli.js cross-promo discover-from @channel           # Производные каналы
node dist/cli.js cross-promo graph --seeds @a,@b --depth 2    # Граф связей
```

## Chat-Specific Notes

### Андрей Шишкин про B2B лидген
- **Chat ID:** -1001828150072
- **Type:** Channel
- **Username:** @andrew_shishkin
- **Subscribers:** 17.6K
- **Focus:** B2B cold outreach, lead generation, AI automation
- **Key topics:** холодные письма, лидген, аутрич, ICP, ЛПР, оффер, Clay, LinkedIn, GTM
- **Sync frequency:** Weekly (or on demand)

**Quick commands:**
```bash
make tg-sync-shishkin          # Incremental sync
make tg-sync-shishkin-full     # Full re-sync
make db-search-shishkin QUERY="холодные письма"  # Search
make db-stats-shishkin         # Statistics
```

**Knowledge base:** `outreach-knowledge/COLD-OUTREACH-KNOWLEDGE-BASE.md` (72KB, 946 lines)

### ЖК Страна Озерная. Закрытый чат
- **Chat ID:** -1001816391704
- **Type:** Supergroup (closed)
- **Focus:** Construction updates, legal discussions
- **Key topics:** ЗОС, РНВЭ, неустойка, суды
- **Sync frequency:** Daily during active construction

#### Known Lawyers (from poll msg #19622 & recommendations)

| # | Lawyer | Contact | Pricing | Notes |
|---|--------|---------|---------|-------|
| 1 | **Андрей** | `+7-905-131-98-41` (TG) | ~10-15% от взысканного | сказать "от Чупана" |
| 2 | **Алексей** | — | скидка 10-15% | приёмка + юр.сопровождение, 500+ дел |
| 3 | **Ольга** | `+7-916-033-64-26` | фикс (половина до, половина после) | — |
| 4 | **Наталья Полякова** | `@polyakova_n_urist` | 35 000₽ фикс "под ключ" | неустойки, самый упоминаемый |
| 5 | **Илья Перунов** | `+7-916-739-8662` | 45 000₽ фикс сразу | проверенный, есть иcполнительные листы |
| 6 | **Андрей Филин** | `+7-916-423-1984` | — | к.ю.н., опыт в ДДУ |
| 7 | **Ирина** | — | — | специалист по неустойкам, Никулинский суд |

**Quick commands:**
```bash
make db-lawyers              # List all known lawyers with stats
make db-search QUERY="юрист" # Search lawyer mentions in chat
python3 tg_legal.py extract  # Extract lawyer data from messages
```

### Adding New Construction Chats
Follow the same pattern:
1. Get chat ID via `make tg-chats`
2. Create sync script
3. Add to Makefile
4. Document key topics here

---

**Last updated:** 2026-05-15
**Database version:** 1.0
**Schema version:** 1.0
