#!/usr/bin/env bash
# Hermetic Phase 03 planner gate: no Telegram credentials, network or
# operational databases are needed. The Vitest fixture uses a fake clock and
# fake upstream and asserts cache, dedupe, ledger and circuit behavior.
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$REPO_ROOT/tg-discover"
npm run build >/dev/null
npx vitest run tests/application/query-planner.test.ts
printf 'PASS: tg-discover planner blackbox\n'
