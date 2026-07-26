# TASK-08: Skill Integration & Agent Workflow

## Goal

Integrate `tg-discover` CLI into the `telegram-cli` skill so the agent can use it alongside `tg` CLI. Define the agent workflow: when to discover, how to filter, what to output.

## Prerequisites

- All previous tasks completed
- `tg-discover` CLI installed and working
- `tg` CLI installed and authenticated

## Architecture

```
┌─────────────────────────────────────────────────┐
│                   AGENT                          │
│                                                  │
│  "найди лучшие каналы по поиску IT работы"       │
│                      │                           │
│         ┌────────────┼────────────┐              │
│         ▼            ▼            ▼              │
│   ┌──────────┐ ┌──────────┐ ┌──────────┐        │
│   │tg discover│ │ tg chat  │ │  scorer  │        │
│   │ search   │ │  info    │ │  rank    │        │
│   └────┬─────┘ └────┬─────┘ └────┬─────┘        │
│        │            │            │               │
│        ▼            ▼            ▼               │
│   ┌─────────────────────────────────────┐       │
│   │       telegram-rest-api             │       │
│   │       (TDLib Docker)                │       │
│   └─────────────────────────────────────┘       │
└─────────────────────────────────────────────────┘
```

## Gherkin Scenarios

```gherkin
Feature: Agent Workflow
  As a Claude Code agent
  I want to discover, evaluate, and rank Telegram channels
  So that I can answer "find me the best IT job channels"

  Scenario: Full discovery pipeline triggered by user request
    Given the user asks "найди популярные каналы по поиску работы для айтишников"
    When the agent executes the discovery workflow
    Then the agent:
      1. Calls tg-discover search-public-chats with multiple queries
      2. For top-10 results, calls tg chat info to get human-readable details
      3. Ranks channels by member count and activity
      4. Presents a formatted table with the top 15 channels

  Scenario: Keep using tg CLI for known channels
    Given the user asks about "@careerspace"
    When the agent needs channel details
    Then it uses "tg chat info @careerspace" (faster, no TDLib needed)
    And does NOT call tg-discover

  Scenario: Cross-promotion discovery for depth
    Given the user asks "какие еще каналы рекламирует @careerspace"
    When the agent runs tg-discover discover-from
    Then it presents the discovered channels with their stats
    And suggests graph expansion for the most promising ones

  Scenario: Agent handles TDLib server being down
    Given telegram-rest-api is not running
    When the agent starts discovery
    Then it informs the user: "telegram-rest-api is not running. Start with: make tdlib-up"
    And falls back to tg CLI for manual channel checking

  Scenario: Agent respects rate limits
    Given the agent is running phase 2 enrichment on 100 channels
    When it detects FLOOD_WAIT errors
    Then it waits the required time and retries
    And reports progress: "Enriching channels: 45/100 (FLOOD_WAIT: 30s remaining)"

  Scenario: Agent presents results with actionable links
    Given ranked channels are computed
    When the agent formats the output
    Then each channel shows: @username, title, members, avg views, source
    And the top channel has a note: "Best: @careerspace — 158K members, avg 5000 views/post"
```

## Skill Update: `references/channel-discovery.md`

Create this file in the skill directory to teach the agent how to use `tg-discover`:

```markdown
# Channel Discovery Workflow

## When to use tg-discover vs tg CLI

| Task | Use | Command |
|------|-----|---------|
| Find channels by topic | `tg-discover` | `tg-discover search-public-chats --query "IT вакансии"` |
| Search posts globally | `tg-discover` | `tg-discover search-public-posts --query "senior python"` |
| Get channel info (known username) | `tg` CLI | `tg chat info @channel` |
| Read channel history (known username) | `tg` CLI | `tg message history @channel --limit 50` |
| Find similar channels | `tg-discover` | `tg chat info @channel` then note recommendations |
| Cross-promotion links | `tg-discover` | `tg-discover discover-from --channel @seed` |
| Build cross-promo graph | `tg-discover` | `tg-discover graph --seeds @a,@b,@c --depth 2` |
| Rank discovered channels | `tg-discover` | `tg-discover enrich --input found.json --keywords "вакансии,IT"` |

## Standard Discovery Workflow

### Step 1: Seed discovery

Run multiple queries to collect initial candidates:

`tg-discover search-public-chats --query "IT вакансии" --limit 50 --toon`
`tg-discover search-public-chats --query "работа разработчик" --limit 50 --toon`
`tg-discover search-public-chats --query "удаленная работа IT" --limit 50 --toon`

Extract channel IDs and usernames from the results.

### Step 2: Quick evaluation (top-10)

For the top 10 channels by member count:

`tg chat info @channel --json`
`tg message history @channel --limit 3 --fields "id,views,forwards,date" --toon`

Present the human-readable table to the user:
- Rank
- @username
- Title
- Members
- Avg views (from last 3 posts)
- Last post date
- Description summary

### Step 3: Optional cross-promotion

If the user wants more: `tg-discover discover-from --channel @top_channel --limit 50`

This reveals the channel's ecosystem — who they promote and who promotes them.

### Step 4: Deeper search (if needed)

For narrow queries: `tg-discover search-public-posts --query "senior backend python удаленно" --limit 50`

Posts are free (star_count=0). Shows actual job listings matching the query.

## Output Interpretation

### Scoring formula

score = log₁₀(members) × avg_views × 0.5 + keyword_match × 100 + authority × 10 + pagerank × 50 − spam_penalty

- High score (> 1000): top-tier channel, definitely recommend
- Medium score (100-1000): relevant, worth checking
- Low score (< 100): skip — either too small, inactive, or spam

### Spam detection

Channels in dense cross-linking clusters with low average subscribers are likely spam networks. The `spamClusters` field in graph output lists them.

## Error Recovery

| Error | Action |
|-------|--------|
| `tg-discover: command not found` | Run `npm run build` in tg-discover directory |
| `TdlibConnectionError` | Start telegram-rest-api: `make tdlib-up` or `docker start telegram-api` |
| `FLOOD_WAIT_N` | Wait N seconds and retry. If persistent, use `--aggressive=false` |
| `QUERY_TOO_SHORT` | Query must be at least 2 characters (Cyrillic is OK) |

## Environment Variables

- `TG_DISCOVER_API_URL` — defaults to `http://localhost:8081`
- `TG_DISCOVER_TIMEOUT` — HTTP timeout in ms, defaults to 30000
```

## Contracts: Setup Prerequisites

### File: `Makefile` additions (in project root)

Add these targets to the project's Makefile (or create `docker-compose.yml`):

```makefile
# ─── TDLib Service ────────────────────────────────

tdlib-up:
	@docker run -d --name telegram-api \
		--restart unless-stopped \
		-v ./tdlib-data:/data \
		-p 8081:8081 \
		-e TELEGRAM_API_ID=$(TG_API_ID) \
		-e TELEGRAM_API_HASH=$(TG_API_HASH) \
		mugavri/telegram-rest-api

tdlib-down:
	@docker stop telegram-api && docker rm telegram-api

tdlib-logs:
	@docker logs -f telegram-api

tdlib-auth:
	@echo "Open http://localhost:8081/api/login in browser to authenticate"
	@echo "Or use: curl -X POST http://localhost:8081/api/login"

# ─── Full Discovery Pipeline ────────────────────────

discover-jobs:
	@tg-discover search-public-chats --query "IT вакансии" --limit 50 > data/seed_channels.json
	@tg-discover enrich --input data/seed_channels.json --keywords "вакансии,IT,разработчик,удаленно,senior,junior"

# ─── Pre-flight Checks ─────────────────────────────

tdlib-check:
	@curl -s http://localhost:8081/api/health || echo "telegram-rest-api not running. Run: make tdlib-up"
	@tg auth status || echo "tg CLI not authenticated. Run: make tg-login"
```

## Implementation Steps

### Step 1: Create skill reference file

Create `skills/telegram-cli/references/channel-discovery.md` (or update existing skill location).

### Step 2: Create docker-compose.yml

```yaml
version: '3.8'
services:
  telegram-api:
    image: mugavri/telegram-rest-api:latest
    container_name: telegram-api
    restart: unless-stopped
    ports:
      - "8081:8081"
    volumes:
      - ./tdlib-data:/data
    environment:
      - TELEGRAM_API_ID=${TG_API_ID}
      - TELEGRAM_API_HASH=${TG_API_HASH}
```

### Step 3: Add Makefile targets

Add the targets from the Contracts section above.

### Step 4: Document in AGENTS.md

Add a new section to the project's AGENTS.md:

```markdown
### Channel Discovery (new)

```bash
# Full discovery pipeline
make discover-jobs

# Or manually:
tg-discover search-public-chats --query "IT вакансии" --limit 50 --toon
tg-discover discover-from --channel @careerspace --limit 50
tg-discover graph --seeds @careerspace,@myresume_ru --depth 2
```

**Prerequisites:**
- telegram-rest-api running: `make tdlib-up`
- Authenticated: open http://localhost:8081 in browser
```

### Step 5: Verify end-to-end

```bash
# Start TDLib service
make tdlib-up

# Wait for auth (first time needs interactive login)
# Open http://localhost:8081 in browser, scan QR or enter phone

# Run discovery
tg-discover search-public-chats --query "IT вакансии" --limit 5

# Check tg CLI still works independently
tg auth status
tg chat info @careerspace
```

## Acceptance Criteria

- [ ] `tg-discover` commands work alongside `tg` CLI commands
- [ ] Agent can execute the standard discovery workflow from `channel-discovery.md`
- [ ] Agent falls back to `tg` CLI when TDLib is unavailable
- [ ] Agent handles FLOOD_WAIT gracefully and reports progress
- [ ] `make tdlib-up` starts the Docker container successfully
- [ ] `make tdlib-check` reports status of both TDLib and tg CLI
- [ ] `AGENTS.md` documents the new discovery commands
- [ ] Skill reference file is accurate and executable

## Common Mistakes

- ❌ Do NOT remove `tg` CLI from the workflow — it's still the best tool for known channels
- ❌ Do NOT call `tg-discover` for channels the agent already knows
- ❌ Do NOT skip the pre-flight check (`make tdlib-check`) before discovery
- ❌ Do NOT run discovery on every user query — cache results for 1 hour

## Estimated Time

30 minutes for a junior agent.
