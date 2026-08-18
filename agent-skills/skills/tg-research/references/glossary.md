# Glossary: Telegram ad-buying (закупка рекламы)

Domain terms of the ad-buying/seeding market. **Terms are domain-specific and may become stale** —
update meanings and phrasings from current messages, don't rely on this file as a constant.
Each term has an example query.

## Roles and entities

| Term | Meaning | Example query |
|---|---|---|
| закупщик / закупщица | media buyer who purchases placements in TG channels | `tg message search --query "закупщик" --chat @telemetr_chat` |
| владелец канала / админ | seller of ad inventory | `tg message search --query "админский чат"` |
| гарант / посредник | verifiable deal intermediary, escrow | `tg message search --query "гарант"` |
| ЖЦА | live target audience of a channel | `tg message search --query "ЖЦА"` |
| скам-база | public scam database (e.g. @metka_RO, @baza_scamoeda) | `tg chat info @metka_RO` |

## Economics and metrics

| Term | Meaning | Example query |
|---|---|---|
| пдп | cost per subscriber | `tg message search --query "сколько стоит подписчик"` |
| СПМ / CPM | cost per 1000 impressions | `tg message search --query "СПМ"` |
| фикс | fixed price per post | `tg message search --query "фикс"` |
| слив бюджета | budget loss on a low-quality channel | `tg message search --query "слил бюджет"` |
| окупаемость / ROMI | return on ad spend | `tg message search --query "окупаемость"` |
| CPL | cost per lead | `tg message search --query "CPL"` |
| канал под ключ | ready-made channel / full-cycle buy | `tg message search --query "под ключ"` |

## Channel quality and risks

| Term | Meaning | Example query |
|---|---|---|
| накрутка | artificially inflated subscribers/views | `tg message search --query "как проверить накрутку"` |
| перевёртыш | channel that changed its theme/history (deception) | `tg message search --query "перевёртыш"` |
| пересечение аудитории | subscriber overlap between channels | `tg message search --query "пересечение аудитории"` |
| атрибуция | understanding which channel a subscriber came from | `tg message search --query "откуда пришли подписчики"` |
| таблица закупа | manual buy tracking (Google Sheets/Excel) | `tg message search --query "таблица закупа"` |

## Processes and places

| Term | Meaning | Example query |
|---|---|---|
| посев | placing ads/content in channels | `tg message search --query "посевы телеграм"` |
| подбор каналов | building a channel list for a task | `tg message search --query "подобрать каналы"` |
| биржа рекламы | marketplace for placements (e.g. @birjaj) | `tg chat info @birjaj` |
| админские чаты | channel-owner communities (e.g. @idochat «Угодья») | `tg chat info @idochat` |
| чаты закупщиков | narrow media-buyer communities (e.g. @chatzakup) | `tg chat info @chatzakup` |
| закрытое комьюнити | paid/private chat of a course or agency | `tg chat invite-info "https://t.me/+..."` |

## Notes

- Examples use the wrapper syntax: every call actually goes through `tools/tg.sh` with `--toon`.
- Prices (пдп, СПМ, фикс) change with the market — take fresh numbers from messages, not this file.
- Route and command details — in [workflow.md](workflow.md).
