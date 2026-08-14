# Per-chat notes

## Андрей Шишкин про B2B лидген

- **Chat ID:** -1001828150072
- **Type:** Channel
- **Username:** @andrew_shishkin
- **Subscribers:** 17.6K
- **Focus:** B2B cold outreach, lead generation, AI automation
- **Key topics:** холодные письма, лидген, аутрич, ICP, ЛПР, оффер, Clay, LinkedIn, GTM
- **Sync frequency:** Weekly (or on demand)

```bash
make tg-sync-shishkin          # Incremental sync
make tg-sync-shishkin-full     # Full re-sync
make db-search-shishkin QUERY="холодные письма"
make db-stats-shishkin
```

**Knowledge base:** `outreach-knowledge/COLD-OUTREACH-KNOWLEDGE-BASE.md` (72KB, 946 lines)

## ЖК Страна Озерная. Закрытый чат

- **Chat ID:** -1001816391704
- **Type:** Supergroup (closed)
- **Focus:** Construction updates, legal discussions
- **Key topics:** ЗОС, РНВЭ, неустойка, суды
- **Sync frequency:** Daily during active construction

### Known lawyers (from poll msg #19622 and recommendations)

| # | Lawyer | Contact | Pricing | Notes |
|---|--------|---------|---------|-------|
| 1 | **Андрей** | `+7-905-131-98-41` (TG) | ~10-15% of recovered amount | say "от Чупана" |
| 2 | **Алексей** | — | 10-15% discount | acceptance + legal support, 500+ cases |
| 3 | **Ольга** | `+7-916-033-64-26` | fixed (half before, half after) | — |
| 4 | **Наталья Полякова** | `@polyakova_n_urist` | 35 000₽ fixed "под ключ" | penalty claims, most mentioned |
| 5 | **Илья Перунов** | `+7-916-739-8662` | 45 000₽ fixed upfront | verified, has writs of execution |
| 6 | **Андрей Филин** | `+7-916-423-1984` | — | PhD in law, DDU experience |
| 7 | **Ирина** | — | — | penalty specialist, Nikulinsky court |

```bash
make db-lawyers              # List lawyers with mention stats
make db-search QUERY="юрист" # Search mentions in the chat
python3 tg_legal.py extract  # Extract lawyer data from messages
```

### Adding new construction chats

1. Get the Chat ID via `make tg-chats`
2. Create `tg-sync-<chat_name>.sh` (see `tg-sync-chat.sh` as a template)
3. Add a Makefile target
4. Document key topics here
