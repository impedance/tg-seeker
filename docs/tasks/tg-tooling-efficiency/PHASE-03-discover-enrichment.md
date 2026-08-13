# Фаза 03: enrichment без потери каналов

## Outcome

`discover` сохраняет каждый исходный уникальный канал при полном, частичном или нулевом успехе enrichment и явно сообщает качество метаданных.

## Prerequisites

- Фаза 02 принята. Наличие кеша не меняет контракт этой фазы.

## Anchor Context

- Discovery: `rg -n "cmdDiscover|enrichBatch|searchPublicChatsTg|searchChannelsFts|subscriberCount" tg-discover/src`
- Проверены: `src/cli.ts::cmdDiscover`, `src/enrich/pipeline.ts`, `src/client/tdlib-client.ts::searchPublicChatsTg`, `src/storage/channels.ts`.
- Suggested: перечисленные production-файлы и `tests/blackbox/tg-discover-enrichment.sh`.

## In scope

- Merge enrichment по `channel.id`, а не замена исходного массива массивом успехов.
- Порядок и число уникальных исходных результатов сохраняются.
- Успешные непустые поля обогащения заменяют исходные; неуспех оставляет исходные поля.
- В machine-readable результате: `enrichmentStatus=complete|partial|unavailable`, attempted/succeeded/failed. `0` subscribers не подменяется `null` через truthy-оператор.
- `db index` либо обогащает найденные каналы перед сохранением, либо честно сохраняет `enrichmentStatus=unavailable`; выбор сделать по минимальному числу сетевых запросов и зафиксировать в README.

## Out of scope

- Изменение формулы scoring, новые источники поиска, массовый backfill всей БД, unit-тесты.

## Gherkin acceptance (Pareto)

```gherkin
Feature: cardinality-safe enrichment

  Scenario: частичный сбой не удаляет канал
    Given live search возвращает каналы A, B, C
    And enrichment успешен только для A и C
    When выполняется discover в JSON
    Then результат содержит A, B, C ровно по одному
    And enrichmentStatus равен partial с attempted=3 succeeded=2 failed=1

  Scenario: нулевое значение подписчиков сохраняется
    Given enrichment канала возвращает subscriberCount=0
    When выполняется discover в JSON
    Then subscriberCount равен 0, а не null

  Scenario: полный отказ сохраняет исходную выдачу
    Given поиск успешен, а enrichment недоступен
    When выполняется discover
    Then число и идентификаторы каналов совпадают с поиском
    And enrichmentStatus равен unavailable
```

## Implementation steps

1. Добавить hermetic seam для black-box запуска: fake TDLib HTTP или process-level fixture, выбираемый только через env evaluator-а.
2. Собрать `Map<id, enriched>` и пройти исходный список один раз; не сортировать и не фильтровать его внутри merge.
3. Исправить `full.subscriberCount || null` на null-aware преобразование.
4. Добавить summary metadata в JSON envelope и диагностический stderr/summary для TOON без изменения строк CHANNEL.
5. Определить поведение `db index`, документировать его и проверить одним сценарием внутри evaluator, если путь изменён.

## Execution Contract

- Allowed: discover/enrichment merge, нужные output types, DB metadata при необходимости, README и black-box evaluator.
- Protected: scoring weights, rate limits, cache semantics, реальные DB/session-файлы, существующие unit-тесты.
- Acceptance владеет отдельный ревьюер; исполнитель не ослабляет counts/ordered identity assertions.
- Фаза 04 начинается только при сохранении cardinality во всех трёх сценариях.

## DOD Traceability

| DOD | Evaluator | Результат |
|---|---|---|
| Partial не теряет B | `bash tests/blackbox/tg-discover-enrichment.sh` | ids = A,B,C; 3/2/1 |
| Ноль не становится null | та же команда | `subscriberCount: 0` |
| Полный отказ деградирует честно | та же команда | исходные ids; unavailable |

## DOD

- Три Gherkin-сценария проходят без Telegram-сети.
- При любом исходе enrichment сохраняются исходные уникальные ids и порядок.
- JSON сообщает статус и точные counts; scoring weights не менялись.

## Validation and rollback

```bash
cd tg-discover && npm run build
cd .. && bash tests/blackbox/tg-discover-enrichment.sh
cd tg-discover && npm run check
```

Rollback: вернуть только merge/output metadata; миграцию БД, если она понадобилась, делать additive и не понижать `user_version`. При отсутствии hermetic seam — `BLOCKED`, реальные Telegram-вызовы не использовать как acceptance.

Ready for implementation: yes
