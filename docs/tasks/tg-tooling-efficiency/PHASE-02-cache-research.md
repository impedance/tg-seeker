# Фаза 02: cache-first для harvest/research

## Outcome

Повтор одного и того же harvest-запроса с теми же параметрами читает валидный кеш без Telegram-вызова; принудительное обновление и предметная фильтрация управляются явно.

## Prerequisites

- Фаза 01 принята.

## Anchor Context

- Discovery: `rg -n "runHarvest|cacheDir|writeFileSync|research|deny|filter" tg-discover/src Makefile`
- Проверены: `tg-discover/src/commands/harvest.ts`, `tg-discover/src/cli.ts` (опции `harvest`), Makefile `tg-discover-harvest`.
- Suggested: `tg-discover/src/commands/harvest.ts`, `tg-discover/src/cli.ts`, `tg-discover/src/config/research-profile.ts`, `tests/blackbox/tg-discover-cache.sh`.

## In scope

- Ключ кеша включает нормализованный query/channel, limit и версию схемы.
- Запись атомарная: временный файл в том же каталоге, затем rename.
- TTL задаётся CLI; `--refresh` всегда идёт в live. В результате видны `source=cache|live`, возраст кеша и число отфильтрованных сообщений.
- Профиль вакансий — опциональный конфиг research/harvest, не глобальный фильтр wrapper. Сырой кеш сохраняется; фильтрация применяется при чтении/выводе.

## Out of scope

- Автоматическая семантическая классификация, удаление старого кеша, изменение scoring/enrichment, web-поиск.

## Gherkin acceptance (Pareto)

```gherkin
Feature: повторяемый cache-first harvest

  Scenario: свежий кеш исключает второй live-вызов
    Given fake tg считает вызовы и возвращает одну запись
    When одинаковый harvest запускается дважды внутри TTL
    Then fake tg вызван один раз
    And второй результат сообщает source=cache

  Scenario: refresh обходит кеш без его повреждения
    Given валидный кеш первой выдачи
    When harvest запускается с --refresh и fake tg возвращает вторую выдачу
    Then fake tg вызван повторно
    And последующее чтение возвращает вторую выдачу

  Scenario: профиль шума не уничтожает сырой результат
    Given запись из denylist-канала и обычная запись
    When включён research-профиль vacancies-noise
    Then вывод содержит обычную запись и filteredCount=1
    And raw cache содержит обе записи
```

## Implementation steps

1. Зафиксировать manifest рядом с JSONL: schema version, параметры, `createdAt`, source; не считать старые sprint2-файлы валидным новым кешем без manifest.
2. Вынести cache lookup/write в небольшой production-модуль, но не создавать unit-тесты.
3. Добавить CLI-параметры `--cache-ttl`, `--refresh`, `--profile`; defaults документировать в `--help`/README.
4. Перенести denylist в именованный конфиг; в отчёте показывать фильтрацию.
5. Создать black-box evaluator через собранный `dist/cli.js` и fake `tg`.

## Execution Contract

- Allowed: harvest/cache production code, CLI plumbing, Makefile/README, один профиль конфигурации, black-box evaluator.
- Protected: `cache/sprint2/**`, реальные БД, `.env`, wrapper фазы 01, scoring/enrichment.
- Implementation owner и acceptance owner различны. Изменение Gherkin требует ревью.
- Фаза 03 начинается после доказанного cache hit и refresh.

## DOD Traceability

| DOD | Evaluator | Результат |
|---|---|---|
| Второй запуск без live | `bash tests/blackbox/tg-discover-cache.sh` | live call count = 1 |
| Refresh обновляет атомарно | та же команда | новое содержимое и валидный manifest |
| Фильтр объясним и обратим | та же команда | `filteredCount=1`, raw count = 2 |

## DOD

- Три Gherkin-сценария проходят через собранный CLI без сети.
- Cache manifest, TTL, refresh и source отражены в CLI help/README.
- Существующий `cache/sprint2/**` не изменён.

## Validation and rollback

```bash
cd tg-discover && npm run build
cd .. && bash tests/blackbox/tg-discover-cache.sh
cd tg-discover && npm run check
```

Rollback: удалить только новую cache-механику/флаги; созданные evaluator-временные файлы живут в `mktemp`. Реальный cache не мигрировать и не удалять.

Ready for implementation: yes
