# Фаза 01: безопасная обёртка `tg`

## Outcome

Все прямые Makefile-вызовы `tg` получают credentials из `.env` в своём процессе, используют daemon для пакетных запросов и не содержат ключей в tracked-файлах.

## Prerequisites

- Нет. Это первая фаза.
- Владелец секретов должен ротировать уже раскрытые `TG_API_ID/TG_API_HASH`; исполнитель только удаляет значения из кода и документации.

## Anchor Context

- Discovery: `rg -n "TG_API|(^|[[:space:]])tg " Makefile tg-*.sh AGENTS.md tg-discover/src`
- Проверены: `Makefile` (`tg-status`, `tg-chats`, `tg-ozernaya`), `tg-login.sh`, `tg-sync*.sh`, `tg-discover/src/client/tdlib-client.ts::runTgJson`.
- Основной новый файл: `tools/tg.sh`; evaluator: `tests/blackbox/tg-wrapper.sh`.

## In scope

- `tools/tg.sh`: найти корень репозитория, прочитать `.env` без печати значений, проверить наличие двух переменных, затем `exec tg "$@"`.
- Для data-команд добавлять `--daemon`, только если вызывающий не передал `--daemon`; не запускать отдельный `tg daemon start`, потому что флаг умеет auto-start.
- Не навязывать `--fields`: Makefile-цель передаёт подходящий список явно.
- Перевести прямые Makefile-вызовы на обёртку и убрать литералы credentials из tracked-файлов.

## Out of scope

- Cache, denylist, `tg-discover`, смена Telegram identity, исправление стороннего текста `tg config set`.
- Очистка истории Git. Ротация секрета принадлежит владельцу.

## Gherkin acceptance (Pareto)

```gherkin
Feature: единая точка входа tg

  Scenario: credentials доступны только дочернему tg
    Given временный repo с .env и fake tg в PATH
    When выполняется tools/tg.sh chat list
    Then fake tg видит TG_API_ID и TG_API_HASH
    And stdout и stderr не содержат их значений

  Scenario: data-команда использует daemon ровно один раз
    Given fake tg записывает argv
    When wrapper вызывается с message history и затем с явным --daemon
    Then каждый argv содержит ровно один --daemon

  Scenario: tracked-файлы не содержат литералов credentials
    When выполняется secret scan по git ls-files
    Then старые значения TG_API_ID и TG_API_HASH не найдены
```

## Implementation steps

1. Создать POSIX/bash-обёртку с `set -euo pipefail`; не использовать `source .env`, а разобрать только `TG_API_ID` и `TG_API_HASH`, чтобы не исполнять произвольный shell-код.
2. Разделить команды, которым daemon полезен, и auth/daemon-команды, которым его добавлять нельзя.
3. Перевести `tg-status`, `tg-chats`, `tg-ozernaya` и прямые вызовы sync-скриптов; сохранить существующие форматы вывода.
4. Создать исполняемый `tests/blackbox/tg-wrapper.sh` с временной директорией и fake `tg`.
5. Обновить help-текст Makefile только при изменении пользовательской команды.

## Execution Contract

- Allowed: `tools/tg.sh`, `tests/blackbox/tg-wrapper.sh`, `Makefile`, прямые `tg`-вызовы в `tg-*.sh`, удаление опубликованных значений из `AGENTS.md`.
- Protected: `.env`, session-файлы, БД, `tg-discover/src/**`, cache и существующие данные.
- Implementation owner: исполнитель фазы. Acceptance/evaluator owner: другой агент или ревьюер.
- Переход к фазе 02 разрешён только после зелёного evaluator и diff-а без секретов.

## DOD Traceability

| DOD | Evaluator | Наблюдаемый результат |
|---|---|---|
| Env передан без утечки | `bash tests/blackbox/tg-wrapper.sh` | scenario 1 PASS |
| Daemon добавляется корректно | та же команда | scenario 2 PASS |
| Литералы удалены | та же команда | scenario 3 PASS |

## DOD

- Три Gherkin-сценария проходят без сети.
- Все перечисленные Makefile-входы используют wrapper.
- В allowed surface нет значений секретов и изменений защищённых файлов.

## Validation and rollback

```bash
bash -n tools/tg.sh tests/blackbox/tg-wrapper.sh
bash tests/blackbox/tg-wrapper.sh
git diff --check
```

Rollback: откатить только файлы allowed surface; `.env` и сессии не затрагивать. При невозможности безопасно разобрать `.env` — `BLOCKED` с примером строки, не возвращаться к hardcode.

Ready for implementation: yes
