#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
if [[ "${1:-}" == "--help" || "${1:-}" == "-h" ]]; then
  cat <<'USAGE'
tg-agent — local-first Telegram search

Usage: tools/tg-agent.sh [search] <query> [options]

Options:
  --mode local|live       local is the default; local mode makes zero live calls
  --allow-live --refresh  both are required before any live request
  --budget N              maximum live calls (default 1)
  --scope S               all|archive|discovery|channels|posts
  --chat-id ID            exact chat scope for message search
  --limit N               result/row bound (maximum 200)
  --format json|toon       JSON is canonical machine output

Diagnostics are written to stderr; credentials and upstream payloads are never
part of the response.
USAGE
  exit 0
fi
if [[ "${1:-}" == "search" ]]; then
  shift
fi
exec node "$REPO_ROOT/tg-discover/dist/cli.js" agent-search "$@"
