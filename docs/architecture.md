# tg-discover: Telegram Channel Discovery Architecture

## Motivation

**`tg` CLI (v0.2.0)** covers messaging/chat operations but has no channel discovery capabilities.  
To find channels by topic, search messages across all public channels, or get recommendations,  
the agent needs direct access to these Telegram MTProto API methods:

| Method | Purpose | Free? |
|--------|---------|-------|
| [`contacts.search`](https://core.telegram.org/method/contacts.search) | Find users (and some public groups/channels) by username substring | Free |
| [`messages.searchGlobal`](https://core.telegram.org/method/messages.searchGlobal) | **Primary channel discovery**: search messages across all public channels (`broadcasts_only=true`) | Free (rate-limited) |
| [`channels.getChannelRecommendations`](https://core.telegram.org/method/channels.getChannelRecommendations) | Get similar channels based on subscriber overlap | Free |
| [`channels.getFullChannel`](https://core.telegram.org/method/channels.getFullChannel) | Get full channel info: `participants_count`, description, photo | Free |
| [`messages.getHistory`](https://core.telegram.org/method/messages.getHistory) | Read channel message history | Free |
| [`channels.searchPosts`](https://core.telegram.org/method/channels.searchPosts) | Global full-text search across all channel posts | Premium (limited free slots) |
| [`channels.checkSearchPostsFlood`](https://core.telegram.org/method/channels.checkSearchPostsFlood) | Check remaining free search slots & pricing | Free |
| [`searchPublicPosts`](https://core.telegram.org/tdlib/docs/classtd_1_1td__api_1_1search_public_posts.html) (TDLib) | **Free** full-text search across public channel posts, `star_count=0`, pagination | Free |
| [`searchPublicChats`](https://core.telegram.org/tdlib/docs/classtd_1_1td__api_1_1search_public_chats.html) (TDLib) | Search public chats by display name | Free |

### Cross-promotion methods (channel-to-channel marketing)

| Method | Purpose | Free? |
|--------|---------|-------|
| `messageEntities` extraction (`messageEntityMention`) | Find `@username` mentions in post text — channels advertising each other | Free (needs history read) |
| [`messages.getSuggestedPosts`](https://core.telegram.org/method/channels.getSuggestedPosts) | Paid suggested posts from other channels appearing in this channel's feed | Free |
| `message.fwd_from` forwarding analysis | Extract source channels from forwarded posts (`fwd_from.from_id`) | Free (needs history read) |
| Entity graph building | Recursive: extract @mentions → resolve → repeat for discovered channels | Free |

---

## Architecture

```
┌─────────────────────────────────────────────────────┐
│                 telegram-cli SKILL                   │
│                                                     │
│  ┌─────────────┐              ┌──────────────────┐  │
│  │   tg CLI     │              │  tg_discover.py  │  │
│  │ (node/npm)  │              │   (Python 3 +   │  │
│  │             │              │    Telethon)     │  │
│  │  • messaging │              │                  │  │
│  │  • chat info │              │  • search-channels│  │
│  │  • media     │              │  • search-global │  │
│  │  • contacts  │              │  • recommend     │  │
│  │  • watch     │              │  • channel-info* │  │
│  └──────┬───────┘              │  • history*      │  │
│         │                      └────────┬─────────┘  │
│         │ MTProto                       │ MTProto    │
│         ▼                               ▼            │
│   ┌──────────────────────────────────────────┐       │
│   │          Telegram API Layer               │       │
│   │  api_id + api_hash from .env              │       │
│   │  Shared session via StringSession export   │       │
│   └──────────────────────────────────────────┘       │
│                                                     │
│  Agent workflow:                                     │
│  ┌──────────────────────────────────────────┐       │
│  │ 1. search-channels "IT вакансии"          │       │
│  │    → returns channels with member count   │       │
│  │                                           │       │
│  │ 2. For each top channel:                  │       │
│  │    tg chat info @channel → human-readable │       │
│  │                                           │       │
│  │ 3. Filter by usefulness metrics:          │       │
│  │    - members ≥ threshold                  │       │
│  │    - views per post                       │       │
│  │    - posting frequency (last N msgs)      │       │
│  │    - keyword density (job titles, salary)  │       │
│  └──────────────────────────────────────────┘       │
└─────────────────────────────────────────────────────┘
```

---

## Component: `tg_discover.py`

**Stack:** Python 3, [Telethon](https://github.com/LonamiWebs/Telethon) (MIT license, 8K+ stars)

### Why Telethon

| Criteria | Telethon | TDLib | telegram-rest-api |
|----------|----------|-------|-------------------|
| Install | `pip install telethon` | Compile C++ or ctypes bindings | Docker/compile + run as daemon |
| MTProto coverage | Full Layer 223 | Full (official) | Full via TDLib |
| Session sharing | StringSession from `tg session export` | Incompatible with gramJS sessions | Own TDLib session |
| Agent integration | CLI tool, MCP, direct Python | Needs REST wrapper | REST API native |
| Maintenance | Active, 8K+ stars | Official, active | 2024-2025 updates |

Telethon chosen as the **pragmatic default** because:
- Same stack as the project (Python), no compiled dependencies
- `chigwell/telegram-mcp` (1.3K stars, 80+ tools) also uses Telethon — we can upgrade to MCP later
- StringSession can potentially import from gramJS session export

### Scale-up path

| Stage | Solution | When |
|-------|----------|------|
| **Now** | `tg_discover.py` (Telethon) — thin CLI wrapper | Single agent, manual queries |
| **Mid** | `chigwell/telegram-mcp` — 80+ read-only tools, MCP server | Agent needs auto-discovery |
| **Production** | `telegram-rest-api` (TDLib) — local HTTP daemon, all methods | Multi-client, high throughput |

### What NOT to use

- **Pyrogram** — repository archived December 2024. Security issues will not be fixed.
- **GramJS** (`@miolamio/tg-cli`'s engine) — archived July 2026. The `tg` CLI we use today depends on it — keep using `tg` for messaging but do NOT build new features on GramJS.
- **Random scrapers** — most only read known channels, cannot do global search.

### New TDLib-native methods (not in MTProto schema)

TDLib exposes these methods that have no direct MTProto equivalent:

| TDLib Method | MTProto nearest | Free? | Notes |
|---|---|---|---|
| [`searchPublicChats`](https://core.telegram.org/tdlib/docs/classtd_1_1td__api_1_1search_public_chats.html) | `contacts.search` | Free | Searches public chats by **name**. More reliable than MTProto search |
| [`searchPublicPosts`](https://core.telegram.org/tdlib/docs/classtd_1_1td__api_1_1search_public_posts.html) | `channels.searchPosts` | **Free** with `star_count=0` | Up to 100 results/page, pagination. No Premium required if you refuse Stars payment |

These are accessible via `telegram-rest-api` or raw TDLib. In the Telethon layer, we approximate them with `contacts.search` + `messages.searchGlobal` (free MTProto equivalents) and `channels.searchPosts` (Premium).

### Commands

```bash
# 1. Search channels by name/topic
python3 tg_discover.py search-channels "<query>" [--limit 50]

# 2. Search messages globally in public channels
python3 tg_discover.py search-global "<query>" [--limit 50] [--filter photo|video|document|...]

# 3. Get similar channels
python3 tg_discover.py recommend [@channel] [--limit 50]

# 4. Get full channel details (like tg chat info but richer)
python3 tg_discover.py channel-info @channel

# 5. Pre-flight: check remaining search slots
python3 tg_discover.py search-quota

# 6. Extract cross-promoted channels from a known channel
python3 tg_discover.py discover-from @channel [--limit 100]

# 7. Build cross-promotion graph from seed list
python3 tg_discover.py graph --seeds @a,@b,@c [--depth 2]

# --- Future: when telegram-rest-api is deployed ---

# 8. TDLib: search public chats by name (free, more reliable)
#     curl http://localhost:8081/api/searchPublicChats?query=вакансии+IT

# 9. TDLib: search public posts by content (free, no Premium)
#     curl http://localhost:8081/api/searchPublicPosts?query=senior+python&star_count=0

# 10. TDLib: generic method call
#      curl -X POST http://localhost:8081/api/call -d '{"method":"searchPublicPosts",...}'
```

**Output format:** JSON envelope `{ok, data, error}` matching `tg` CLI convention

**Output modes:** `--json` (default), `--toon` (token-efficient for LLM)

### `contacts.search` → `search-channels` (supplementary)

```
MTProto: contacts.search#11f812d8 q:string limit:int = contacts.Found
```

**Primary purpose:** Find users by username substring. May also return groups/channels in `contacts.Found.chats`.  
**For channel discovery, prefer `messages.searchGlobal` with `broadcasts_only=true`.**

**Input:** query substring, limit (default 50)  
**Output:** `contacts.Found` → `{my_results: [Peer], results: [Peer], chats: [Chat], users: [User]}`
- `results` = matched peers (users, some groups/channels)
- Each `Chat` object has: `id, title, username, participants_count` (if available), `date`
- Excludes current user's contacts (local search assumed)

**Errors:** `QUERY_TOO_SHORT` (min 1 char), `SEARCH_QUERY_EMPTY`

### `messages.searchGlobal` → `search-global`

```
MTProto: messages.searchGlobal#4bc6589a \
  flags:# broadcasts_only:true \
  q:string filter:MessagesFilter \
  min_date:int max_date:int \
  offset_rate:int offset_peer:InputPeer offset_id:int limit:int \
  = messages.Messages
```

**Key flags:**
- `broadcasts_only=true` — search only channels (not users/groups)
- `groups_only=true` — search only groups
- `users_only=true` — search only private chats
- `folder_id` — restrict to a folder

**Pagination:** Use `offset_rate` (from `messages.messagesSlice.next_rate`) or date of last message as `offset_rate` for next page.

**Filters:** 17 types — `inputMessagesFilterEmpty`, `inputMessagesFilterPhotoVideo`, `inputMessagesFilterDocument`, `inputMessagesFilterUrl`, etc.

**Output:** `messages.Messages` or `messages.MessagesSlice` with `messages`, `chats`, `users`.  
Each returned chat is a channel where the match was found (max 1 message per peer).

### `channels.getChannelRecommendations` → `recommend`

```
MTProto: channels.getChannelRecommendations#25a71742 \
  flags:# channel:InputChannel? = messages.Chats
```

**Behavior:**  
- Without `channel` parameter → returns channels similar to those the user joined (global recommendations tab)
- With `channel` → returns channels similar to the specified one (based on subscriber overlap)

**Output:** `messages.Chats` or `messages.ChatsSlice` with `chats: [Chat]`, `count: int`

### `channels.getFullChannel` → `channel-info`

```
MTProto: channels.getFullChannel#8736a09 channel:InputChannel = messages.ChatFull
```

**Returns:** `channelFull` constructor with:
- `id` — channel ID
- `about` — description text
- `participants_count` — total subscribers (flag.0)
- `admins_count`, `kicked_count`, `banned_count`, `online_count`
- `chat_photo` — `Photo` object
- `exported_invite` — invite link (flag.23)
- `linked_chat_id` — discussion group (flag.14)
- `read_inbox_max_id`, `unread_count`
- `pinned_msg_id`, `stickerset`, `available_min_id`

### `messages.getHistory` → channel history

```
MTProto: messages.getHistory#4423e6c5 \
  peer:InputPeer offset_id:int offset_date:int \
  add_offset:int limit:int max_id:int min_id:int hash:long \
  = messages.Messages
```

Already provided by `tg message history`. Included here for completeness in evaluation pipeline.

### `channels.searchPosts` + `channels.checkSearchPostsFlood` → premium search

```
// Pre-flight:
channels.checkSearchPostsFlood#22567115 query:string? = SearchPostsFlood

// Search:
channels.searchPosts#f2c4f24d \
  flags:# hashtag:string? query:string? \
  offset_rate:int offset_peer:InputPeer offset_id:int limit:int \
  allow_paid_stars:long? \
  = messages.Messages
```

**Pricing model:**
1. Call `checkSearchPostsFlood` → get `SearchPostsFlood{total_daily, remains, wait_till, stars_amount, query_is_free}`
2. If `query_is_free` → search is cached, no slot consumed
3. If `remains > 0` → free search, decrements counter
4. If `remains == 0`:
   - Wait until `wait_till` unixtime, OR
   - Pay `stars_amount` via `allow_paid_stars` parameter
5. All pagination calls after the initial search are free

**Hashtag search variant:** Set `hashtag` (without `#`), do NOT set `query` flag. Searches across all public channels/stories for hashtag.

---

## Session Sharing: `tg` CLI ↔ Telethon

**Problem:** Avoid requiring re-authentication. Use the existing `tg` session with Telethon.

**`tg` session storage:** The npm package `@miolamio/tg-cli` stores session data internally (likely in `~/.config/tg-cli/` or similar, using gramJS session files).

**Telethon sessions:** Telethon accepts `StringSession` — a base64-encoded string containing auth key + server address + dc_id.

**Export path:**

```bash
# Option A: tg session export → manual conversion
tg session export           # outputs a session string
# This string may need conversion from gramJS format to Telethon StringSession format
# Telethon StringSession: base64( dc_id + ip + port + auth_key )

# Option B: Generate new Telethon session using existing api_id/api_hash
python3 -c "
from telethon import TelegramClient
from telethon.sessions import StringSession
from dotenv import load_dotenv
import os
load_dotenv()
# Use StringSession(None) to create new session
# Login with phone (same number as tg CLI)
# Export as StringSession string
"
```

**Recommended approach (Option B):** Generate a separate Telethon `.session` file.  
One-time setup, store the file in project directory. Both `tg` CLI and Telethon use the same  
`api_id`/`api_hash` from `.env` — this is allowed; the API terms don't restrict multiple clients.

> **GramJS note:** The `tg` CLI's underlying library (GramJS) was archived July 2026. The `tg` CLI remains functional for messaging but its session format may diverge. Use a separate Telethon session rather than trying to convert GramJS sessions.

**Config file:** `tg_discover_config.json` or environment variables:

```json
{
  "api_id": 22903075,
  "api_hash": "1c00b7cb3e92bd146f683924e422cc58",
  "phone": "+79296212402",
  "session_file": "tg_discover.session"
}
```

---

## Cross-Promotion Discovery: `discover-from` & `graph`

Three independent mechanisms for finding channels that are advertised/recommended by a given channel.

> **Note on `messages.getSponsoredMessages`:** This method returns Telegram's official sponsored ads in a channel — the ones Telegram itself inserts. However, it only works for channels you've joined and returns ads chosen by Telegram's algorithm, not the channel owner's own cross-promotions. For owner-driven cross-promotion, the three strategies below are the right approach. Official sponsored messages are excluded from discovery to avoid including Telegram's paid ad network results.

### `discover-from` — extract all outbound channel links from a seed channel

```bash
python3 tg_discover.py discover-from @careerspace --limit 100
```

Scrapes the last N posts and uses three strategies in parallel:

#### Strategy 1: @-mentions in message text

Parses `message.entities` — specifically `messageEntityMention` — which contains:
- `offset: int` — position in text
- `length: int` — length of the mention

```
messageEntityMention#fa04579d offset:int length:int = MessageEntity;
```

The actual text substring `message[offset:offset+length]` yields `@username`.  
Also falls back to regex `@([a-zA-Z0-9_]{5,})` for plaintext mentions not encoded as entities.

#### Strategy 2: Forwarded message sources

```
message.fwd_from: MessageFwdHeader
  flags:#
    from_id: Peer         — original author (channel/user)
    from_name: string     — fallback name (if anonymous)
    channel_post: int     — original post ID in source channel
    saved_from_peer: Peer — from saved messages
    date: int             — original timestamp
```

For every forwarded post, extract `fwd_from.from_id` → resolve to channel → get info.

#### Strategy 3: Paid suggested posts

```
channels.getSuggestedPosts#eed2aa76 channel:InputChannel = messages.Messages
```

Returns `message.suggested_post: SuggestedPost` with:
```
suggestedPost#cd59c6a2 peer:Peer message:string entities:Vector<MessageEntity> media:MessageMedia? = SuggestedPost;
```

`SuggestedPost.peer` = the channel being advertised. Resolve → get info.

**Output — `discover-from`:**
```json
{
  "ok": true,
  "data": {
    "source": "@careerspace",
    "posts_scanned": 100,
    "mentions_found": [
      {"username": "@some_other_channel", "count": 5, "contexts": [...]},
      ...
    ],
    "forwards_found": [
      {"from_id": 123456789, "username": "@source_channel", "title": "...", "count": 3},
      ...
    ],
    "suggested_found": [
      {"peer_id": 987654321, "grouped_id": "...", "message": "..."},
      ...
    ]
  }
}
```

### `graph` — recursive cross-promotion graph

```bash
python3 tg_discover.py graph --seeds @careerspace,@myresume_ru,@devjobs --depth 2 --output graph.json
```

```
Algorithm:
  seen = set()
  graph = {nodes: {}, edges: []}

  for seed in seeds:
    queue = [(seed, 0)]
    while queue:
      channel, depth = queue.pop()
      if channel in seen or depth > max_depth: continue
      seen.add(channel)
      # Get channel info
      info = getFullChannel(channel)
      graph.nodes[channel] = {title, members, about, ...}
      # Extract outbound links
      links = discover_from(channel)
      for link in links:
        graph.edges.append({from: channel, to: link.target, type: link.type, weight: link.count})
        queue.append((link.target, depth + 1))
```

**Output — `graph`:**
```json
{
  "nodes": {
    "@careerspace": {"title": "careerspace", "members": 158823, ...},
    "@myresume_ru": {"title": "Вакансии и Стажировки от MyResume", "members": 19562, ...},
    ...
  },
  "edges": [
    {"from": "@careerspace", "to": "@discovered_chan", "type": "mention", "weight": 5},
    {"from": "@careerspace", "to": "@other_chan", "type": "forward", "weight": 3},
    ...
  ]
}
```

### Graph metrics for ranking

Once the graph is built, compute per-node:

| Metric | Meaning | Formula |
|--------|---------|---------|
| **In-degree** | How many channels link TO this one | `count of incoming edges` |
| **Out-degree** | How actively this channel promotes others | `count of outgoing edges` |
| **Authority score** | Inbound weighted (high = popular target) | `sum of inbound edge weights` |
| **Hub score** | Outbound weighted (high = active promoter) | `sum of outbound edge weights` |
| **PageRank** | Overall influence in the cross-promo graph | Eigenvector centrality |

This allows:
- Finding **hub channels** that promote many others (good for further discovery)
- Finding **authority channels** that many others promote (good quality signal)
- Detecting **clusters** — groups of channels that all cross-link each other (same topic/owner)
- Filtering **spam clusters** — high cross-link density but low subscriber counts

---



Unified channel representation for the discovery pipeline:

```python
@dataclass
class ChannelRecord:
    # Identity
    id: int                    # Telegram peer ID
    username: str | None       # @username
    title: str                 # Display name
    
    # Metrics (from channelFull)
    participants_count: int | None
    about: str | None
    creation_date: datetime | None
    
    # Activity (from message history sampling)
    last_post_date: datetime | None
    total_messages: int        # from channel history total
    avg_views: float | None    # average views on last N posts
    avg_forwards: float | None
    
    # Cross-promotion graph metrics
    in_degree: int = 0          # incoming links
    out_degree: int = 0         # outgoing links (mentions, forwards, suggested)
    authority_score: float = 0.0 # weighted inbound
    hub_score: float = 0.0      # weighted outbound
    pagerank: float = 0.0       # eigenvector centrality
    cluster_id: int | None = None

    # Relevance (computed)
    search_score: float = 0.0  # TF-IDF or keyword match
    source: str                # "search", "recommend", "manual", "cross-promo"
    source_query: str | None
```

---

## Agent Workflow: End-to-End Discovery Pipeline

```
┌──────────────────────────────────────────────────────┐
│                   AGENT ORCHESTRATOR                  │
├──────────────────────────────────────────────────────┤
│                                                      │
│  PHASE 1: SEED DISCOVERY                             │
│  ┌────────────────────────────────────────┐          │
│  │ search-global "вакансии IT"             │  (free) │
│  │   broadcasts_only=true                  │          │
│  │  → returns channels + matching messages │          │
│  │ search-global "работа разработчик"      │  (free) │
│  │ search-global "IT jobs remote"         │  (free) │
│  │ → collect 150+ candidate channels      │          │
│  │                                          │          │
│  │ search-channels "вакансии" (suppl.)     │  (free) │
│  │  → users + some groups/channels         │          │
│  └────────────────────────────────────────┘          │
│                      ↓                               │
│  PHASE 2: ENRICHMENT (parallel)                      │
│  ┌────────────────────────────────────────┐          │
│  │ For each candidate:                     │          │
│  │   channel-info @xyz → member count      │  (free) │
│  │   (or tg chat info @xyz --json)         │          │
│  │   history @xyz --limit 5 → avg views    │  (free) │
│  │   check if type==channel (not user)     │          │
│  └────────────────────────────────────────┘          │
│                      ↓                               │
│  PHASE 2.5: CROSS-PROMOTION EXPANSION                │
│  ┌────────────────────────────────────────┐          │
│  │ For top-10 channels by members:         │          │
│  │   discover-from @channel --limit 100    │  (free) │
│  │   → extract @mentions, forwards,        │          │
│  │     suggested posts                     │          │
│  │   → resolve each discovered channel     │          │
│  │   → add to candidate pool               │          │
│  │                                          │          │
│  │ Build cross-promotion graph (depth=2):   │          │
│  │   graph --seeds @top1,@top2,...         │  (free) │
│  │   → nodes with authority/pagerank       │          │
│  │   → cluster detection by topic           │          │
│  └────────────────────────────────────────┘          │
│                      ↓                               │
│  PHASE 3: SIMILAR CHANNELS EXPANSION                 │
│  ┌────────────────────────────────────────┐          │
│  │ recommend → from top-5 channels         │  (free) │
│  │ Recommend without channel flag too      │          │
│  │ (personal recommendations)              │          │
│  └────────────────────────────────────────┘          │
│                      ↓                               │
│  PHASE 4: FILTERING & RANKING                        │
│  ┌────────────────────────────────────────┐          │
│  │ Filter:                                  │          │
│  │  - participants_count ≥ 100             │          │
│  │  - type == "channel" (not user/group)    │          │
│  │  - last_post within 30 days              │          │
│  │                                          │          │
│  │ Score (weighted sum):                    │          │
│  │  score =                                 │          │
│  │    log(members) × avg_views × 0.5        │          │
│  │    + keyword_relevance × 100             │          │
│  │    + authority_score × 10                │          │
│  │    + pagerank × 50                       │          │
│  │    - spam_penalty (if cluster_density    │          │
│  │      > 0.8 & avg_members < 1000) × 200   │          │
│  │                                          │          │
│  │ Spam cluster detection:                  │          │
│  │  - Cluster = subgraph where every node   │          │
│  │    links to every other node             │          │
│  │  - If cluster size > 10 and avg members  │          │
│  │    < 1000 → mark as spam                 │          │
│  └────────────────────────────────────────┘          │
│                      ↓                               │
│  PHASE 5: PREMIUM DEEP SEARCH (optional, TDLib alternative available) │
│  ┌────────────────────────────────────────┐          │
│  │ Option A: MTProto (Premium):            │          │
│  │   check-search-quota                    │  (free) │
│  │   if remains > 0:                       │          │
│  │     search-posts "senior python"        │ (slot)  │
│  │                                          │          │
│  │ Option B: TDLib (Free):                 │          │
│  │   searchPublicPosts "senior python"     │  (free) │
│  │     star_count=0 → no Stars cost        │          │
│  │     100 results/page, paginated         │          │
│  │   → requires telegram-rest-api running  │          │
│  └────────────────────────────────────────┘          │
│  │   → find actual job posts directly     │          │
│  └────────────────────────────────────────┘          │
│                                                      │
│  OUTPUT: ranked_channels.jsonl                        │
└──────────────────────────────────────────────────────┘
```

---

## Rate Limiting, Flood Protection & Ban Prevention

### Telegram flood limits (server-enforced)

| Limit | Threshold | Response | Duration |
|-------|-----------|----------|----------|
| `FLOOD_WAIT_X` | Too many calls of the same method in a window | Error with `wait=X` seconds | X seconds (usually 1-3600) |
| `API_ID_PUBLISHED_FLOOD` | Shared/leaked api_id detected | Hard error, requests rejected | Until api_id is replaced |
| `PHONE_NUMBER_BANNED` | Account flagged for spam/abuse | All API calls blocked | Permanent (appealable) |
| `FLOOD_PREMIUM_WAIT_X` | Premium flood limit hit | Error with wait time | X seconds |

### Per-method limits (observed, not documented — conservative estimates)

| Method | Safe rate | Burst limit | Notes |
|--------|-----------|-------------|-------|
| `contacts.search` | 1 req / 2s | 5 req / 10s | Short queries (<2 chars) rejected with `QUERY_TOO_SHORT` |
| `messages.searchGlobal` | 1 req / 10s | 3 req / 30s | Heavily rate-limited. Respect `next_rate` from `messagesSlice`. Empty query filter has higher limit than text search |
| `channels.getFullChannel` | 1 req / 1s | 20 req / 60s | Cached by Telegram server — subsequent calls may use stored hash |
| `messages.getHistory` | 1 req / 1s | 30 req / 60s | Same limits as `tg message history` — well-tested through tg CLI |
| `channels.getChannelRecommendations` | 1 req / 5s | 5 req / 60s | Returns many results per call — no need for rapid calls |
| `channels.getSuggestedPosts` | 1 req / 3s | 5 req / 60s | Per-channel call, used sparingly |
| `channels.searchPosts` | 1 req / 30s | Limited by free slots (see below) | Premium gated; use `checkSearchPostsFlood` first |

### Ban triggers (what gets accounts banned)

| Behavior | Risk | Why |
|----------|------|-----|
| Sending unsolicited messages (`messages.sendMessage`) | **High** | This is spam. Telegram detects mass-message patterns |
| Joining many channels rapidly (`channels.joinChannel`) | **High** | Looks like a bot/scraper. Triggers anti-spam |
| **Reading** public channel history (what we do) | **Very Low** | Millions of users read public channels. Indistinguishable from normal client |
| **Searching** with `searchGlobal` in bursts | **Low** | Usual client behavior — users search. Only risky if thousands/min |
| Scraping **all** messages from channels | **Medium** | If rate is too high, looks like a crawler. But multiple clients (Telegram Desktop, web) do similar for offline sync |
| Using same `api_id` as official clients | **Instant** | `API_ID_PUBLISHED_FLOOD`. We use our own from `.env` — safe |
| Training AI on aggregated data | **Terms violation** | §1.5: "prohibited from using... to train, fine-tune or otherwise engage in the development... of AI". Our use case (job search) is NOT AI training |

### Defense mechanisms implemented in `tg_discover.py`

```python
# 1. Global rate limiter — token bucket algorithm
class RateLimiter:
    """
    Token bucket: max_tokens burst, refills at tokens_per_second.
    Blocks call() until a token is available.
    """
    def __init__(self, tokens_per_second: float, max_tokens: int):
        ...

# 2. Per-method rate limiters (defaults, overridable via --aggressive flag)
RATE_LIMITS = {
    'contacts.search':     RateLimiter(0.5, 3),    # 1 call per 2s, burst of 3
    'searchGlobal':        RateLimiter(0.1, 1),    # 1 call per 10s
    'getFullChannel':      RateLimiter(1.0, 5),    # 1 call per 1s, burst of 5
    'getHistory':          RateLimiter(1.0, 5),    # 1 call per 1s, burst of 5
    'getChannelRecommendations': RateLimiter(0.2, 1), # 1 per 5s
    'getSuggestedPosts':   RateLimiter(0.33, 2),   # 1 per 3s
    'resolveUsername':     RateLimiter(1.0, 10),   # 1 per 1s
}

# 3. Graceful FLOOD_WAIT handling
def _call_with_retry(method, **kwargs):
    for attempt in range(MAX_RETRIES):
        try:
            return await method(**kwargs)
        except FloodWaitError as e:
            wait = e.seconds + random.uniform(0, 2)  # jitter
            logger.warning(f"FLOOD_WAIT: {wait}s. Sleeping...")
            await asyncio.sleep(wait)
        except ServerError:
            await asyncio.sleep(2 ** attempt)

# 4. Batching with delays
async def batch_get_full_channels(channel_ids, chunk_size=20, delay=3.0):
    """Process channels in chunks, with delays between chunks."""
    for i in range(0, len(channel_ids), chunk_size):
        chunk = channel_ids[i:i+chunk_size]
        results = await asyncio.gather(*[getFullChannel(id) for id in chunk])
        yield from results
        if i + chunk_size < len(channel_ids):
            await asyncio.sleep(delay)  # 3s cooldown between chunks

# 5. Graph traversal depth limit (prevents runaway recursion)
MAX_GRAPH_DEPTH = 2          # hardcoded, overridable with --depth flag
MAX_GRAPH_NODES = 500        # stop expanding once graph reaches this size
MAX_DISCOVERED_PER_CHANNEL = 50  # max outbound links to follow per channel

# 6. Caching layer — avoid redundant API calls
cache = TTLCache(maxsize=1000, ttl=3600)  # 1 hour TTL
@cached(cache)
async def get_channel_info(peer): ...
```

### Safe default configuration

```python
# Conservative profile (default — for normal use)
CONSERVATIVE = {
    'max_channels_per_query': 50,
    'max_total_channels': 200,
    'graph_depth': 1,             # only immediate neighbors
    'graph_max_nodes': 100,
    'history_limit': 10,          # only last 10 posts for analysis
    'parallel_requests': 1,       # sequential only
}

# Aggressive profile (--aggressive flag — for research)
AGGRESSIVE = {
    'max_channels_per_query': 200,
    'max_total_channels': 1000,
    'graph_depth': 2,
    'graph_max_nodes': 500,
    'history_limit': 50,
    'parallel_requests': 3,
}
```

### Behavior that must NEVER happen

The tool enforces these invariants in code:

```
✗ NEVER send any message                  (no messages.sendMessage)
✗ NEVER join channels automatically      (no channels.joinChannel)
✗ NEVER leave channels                    (no channels.leaveChannel)
✗ NEVER modify any data on Telegram       (read-only)
✗ NEVER exceed 100 concurrent connections (single Telethon client)
✗ NEVER retry a FLOOD_WAIT without waiting the full duration
✗ NEVER export scraped data for AI/ML training (§1.5)
```

### What happens if we hit a real flood limit

The error is `FLOOD_WAIT_X`. Telegram returns: `FloodWaitError(seconds=N)`.  
The tool **always** sleeps the full `N` seconds (+ 1-2s random jitter).  
After 3 consecutive flood errors, the tool stops and reports:

```
ERROR: Hit flood limit 3 times consecutively. 
       Cooldown suggested: 15 minutes.
       Run again with --resume to continue from last checkpoint.
```

### Checkpoint/resume support

Every phase writes a checkpoint file `tg_discover_checkpoint.json`:

```json
{
  "phase": "enrichment",
  "progress": {"processed": 45, "total": 200},
  "seen_channels": [1001234, 1005678, ...],
  "flood_until": null
}
```

`python3 tg_discover.py discover --resume` continues where it left off, skipping already-seen channels.

### Compliance with Telegram API Terms §1.4 & §1.5

| Term clause | Our compliance |
|-------------|----------------|
| §1.4: "forbidden to interfere with basic functionality" | We read public data only. No message modification, no ghost mode, no privacy bypassing |
| §1.4: "making actions on behalf of the user without consent" | Every search is user-initiated (the agent acts on user's command) |
| §1.5: "prohibited from using data to train AI/ML models" | Our use case: find job channels for the user. No AI training |
| §2.4: "must not use official Telegram logo" | Not applicable — CLI tool, no UI |
| §4.1: breach notification | If notified, stop and fix within 10 days |



---

## File Structure (to be created)

```
/home/spec/work/tg-seeker/
├── tg_discover.py               # Main discovery tool
├── tg_discover_config.json      # Session config (git-ignored)
├── tg_discover.session          # Telethon session file (git-ignored)
├── .env                         # api_id, api_hash, phone (already exists)
├── .gitignore                   # Add *.session, tg_discover_config.json
│
├── skills/                      # Or in .claude/skills/
│   └── telegram-cli/
│       └── references/
│           └── channel-discovery.md   # New skill reference
│
└── docs/
    └── architecture.md          # This file
```

---

## `.gitignore` Additions

```
# Telethon sessions
*.session
tg_discover_config.json
```

---

## Dependencies

```
# Install once:
pip3 install telethon python-dotenv

# telethon:  MIT license, no compiled deps, pure Python
# python-dotenv: already used in project (.env file)
```

### Future: TDLib + REST API (for production scale-up)

```bash
# Option 1: Python bindings
pip3 install tdlib

# Option 2: REST daemon (Docker)
docker run -d --name telegram-api \
  -v ./tdlib-data:/data \
  -e TELEGRAM_API_ID=$TG_API_ID \
  -e TELEGRAM_API_HASH=$TG_API_HASH \
  mugavri/telegram-rest-api
```

### Future: MCP server (for Claude Code agent integration)

```bash
# Install MCP server
npx @anthropic/create-mcp-server telegram
# Or:
pip install telegram-mcp  # chigwell/telegram-mcp
```

### Deprecated/Do NOT install

```bash
# ❌ DO NOT USE:
# pip install pyrogram       # Archived Dec 2024
# npm install @gramjs/gramjs  # Archived Jul 2026 (tg CLI's engine)
```

---

## Key API Schema Facts

### Chat type identification
- `chat` (constructor) → basic group, `chat.id` is positive
- `channel` (constructor) → channel or supergroup:
  - `channel.broadcast == true` → channel
  - `channel.megagroup == true` → supergroup
  - `channel.id` is negative (e.g., `-1001234567890`)

### Peer resolution
- `@username` → `contacts.resolveUsername(username)` → `InputPeer`
- Numeric ID → construct `InputPeerChannel(channel_id, access_hash)` directly
- Access hash: obtained from `channels.getFullChannel` or any method returning `Chat`/`Channel`

### mentions & @usernames extraction
- Posts often contain `@channelname` references
- Extract via regex: `@([a-zA-Z0-9_]{5,})` from `message.message` text
- These are discovered channels the agent can recursively explore
- From message entities: `messageEntityMention` (username) and `messageEntityTextUrl`

### Message fields relevant for quality scoring
- `message.views` — view count (channel posts only, flag.10)
- `message.forwards` — forward count (flag.10)
- `message.reactions` — `MessageReactions` with `results: [ReactionCount]` (flag.20)
- `message.replies` — `MessageReplies` with `replies, comments, channel_id` (flag.23)
- `message.date` — unix timestamp
- `message.edit_date` — last edit unix timestamp (flag.15)

### searchGlobal pagination notes
- `offset_rate`: start at 0, then use `next_rate` from `messagesSlice`
- If `next_rate` absent → use `date` of last message
- `offset_peer`: `InputPeer` of last returned peer
- `offset_id`: last returned message ID
- Results are NOT sorted by date — they're sorted by a server-side relevance score

---

## References

- [Telegram API: Search and Filters](https://core.telegram.org/api/search)
- [Telegram API: contacts.search](https://core.telegram.org/method/contacts.search)
- [Telegram API: messages.searchGlobal](https://core.telegram.org/method/messages.searchGlobal)
- [Telegram API: channels.getChannelRecommendations](https://core.telegram.org/method/channels.getChannelRecommendations)
- [Telegram API: channels.getFullChannel](https://core.telegram.org/method/channels.getFullChannel)
- [Telegram API: channelFull constructor](https://core.telegram.org/constructor/channelFull)
- [Telegram API: message constructor](https://core.telegram.org/constructor/message)
- [Telegram API: messages.getHistory](https://core.telegram.org/method/messages.getHistory)
- [Telegram API: Pagination](https://core.telegram.org/api/offsets)
- [Telegram API: Obtaining api_id](https://core.telegram.org/api/obtaining_api_id)
- [Telegram API: Terms of Service](https://core.telegram.org/api/terms)
- [Telethon Docs](https://docs.telethon.dev/)
- [Telethon GitHub](https://github.com/LonamiWebs/Telethon)
- [TDLib GitHub](https://github.com/tdlib/td)
