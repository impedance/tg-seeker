# Фаза 04: repo-skill `tg-research` и правила агента

## Outcome

Новый агент из доступных repo-инструкций выбирает wrapper/cache-first workflow, знает команды replies/invite-info и применяет предметный глоссарий без копирования generic Telegram CLI skill.

## Prerequisites

- Фазы 01–03 приняты; команды и флаги больше не меняются.

## Anchor Context

- Discovery: `rg -n "telegram-cli|cache-first|ad-buy|Telegram-запрос" AGENTS.md agent-skills docs`
- Проверены: `agent-skills/skills/telegram-cli/SKILL.md`, его `references/agent-patterns.md`, отчёты `docs/ad-buyer-*.md`, `AGENTS.md`.
- Suggested: `agent-skills/skills/tg-research/SKILL.md`, его узкие references, `AGENTS.md`, `tests/blackbox/tg-research-skill.sh`.

## In scope

- Узкий skill с триггерами Telegram community/ad-buying research.
- Ссылки на generic `telegram-cli`; не копировать его справочник.
- Workflow: local DB/cache → wrapper/harvest → live refresh только по необходимости → web как источник публичных invite-страниц, если задача это требует.
- Gotchas: `message replies`, `chat invite-info`, `--daemon`, осознанные поля вывода.
- Глоссарий вынести в reference с примерами запросов и пометкой, что термины предметные и могут устаревать.
- В `AGENTS.md` оставить 2–4 строки: вход через wrapper, cache-first, ссылка на skill.

## Out of scope

- Переписывание vendored `telegram-cli`, установка skill глобально, изменение production-кода, автоматический web-fetch, новые unit-тесты.

## Gherkin acceptance (Pareto)

```gherkin
Feature: самодостаточная навигация слабого агента

  Scenario: skill обнаружим и ведёт к правильному входу
    Given чистое чтение AGENTS.md и repo skill metadata
    When evaluator проверяет Telegram research workflow
    Then описание содержит trigger research/community/ad-buying
    And AGENTS.md указывает tools/tg.sh и cache-first

  Scenario: обязательные развилки описаны без дублирования справочника
    When evaluator читает SKILL.md и его прямые references
    Then найдены replies, invite-info, refresh, профиль фильтра и glossary
    And SKILL.md ссылается на generic telegram-cli как источник CLI-контракта
```

## Implementation steps

1. Создать минимальный `SKILL.md` с сильным description и маршрутизацией по references.
2. Создать только два reference: `workflow.md` и `glossary.md`; перенести проверенные знания из отчётов и текущих команд, не копировать отчёты целиком.
3. Добавить короткое правило и ссылку в `AGENTS.md`; не расширять общий файл runbook-деталями.
4. Создать статический black-box evaluator структуры/обязательных маршрутов. Он проверяет наблюдаемую discoverability, а не стиль текста.
5. В отдельной новой сессии убедиться, что repo skill появляется в available skills. Если механизм регистрации среды этого не поддерживает — зафиксировать `BLOCKED`; не создавать symlink за пределами repo.

## Execution Contract

- Allowed: новый repo-skill, 2 references, короткая секция `AGENTS.md`, black-box evaluator.
- Protected: generic vendored skill, production-код, пользовательские/global skill directories, отчёты и cache.
- Исполнитель создаёт материалы; независимый reviewer запускает evaluator и проверяет доступность в новой сессии.
- Завершение серии допускается только после evidence новой сессии либо честного BLOCKED по регистрации.

## DOD Traceability

| DOD | Evaluator | Результат |
|---|---|---|
| Навигация ведёт к wrapper/cache | `bash tests/blackbox/tg-research-skill.sh` | все обязательные маршруты PASS |
| CLI-справочник не дублирован | reviewer diff + evaluator links | generic skill referenced, unchanged |
| Skill доступен агенту | новая сессия: список available skills | присутствует `tg-research` |

## DOD

- Два Gherkin-сценария проходят.
- Generic Telegram skill и production-код не изменены.
- Новая сессия видит `tg-research`; иначе фаза завершена как `BLOCKED` с evidence, не как done.

## Validation and rollback

```bash
bash tests/blackbox/tg-research-skill.sh
git diff --check
git diff -- agent-skills/skills/telegram-cli
```

Rollback: удалить только новый skill/evaluator и короткую секцию `AGENTS.md`. Не менять глобальную конфигурацию для получения зелёной проверки.

Ready for implementation: yes
