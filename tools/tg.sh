#!/usr/bin/env bash
# tools/tg.sh — single entry point for the `tg` CLI.
#
# Loads TG_API_ID / TG_API_HASH from the repo-root `.env` into its own process
# (without executing arbitrary shell code), and for data commands adds a single
# `--daemon` flag when the caller did not pass one. Credential values are never
# printed to stdout/stderr.
#
# Usage: tools/tg.sh <command> [args...]
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
ENV_FILE="$REPO_ROOT/.env"

load_env_value() {
    local key="$1"
    grep -E "^[[:space:]]*(export[[:space:]]+)?${key}=" "$ENV_FILE" 2>/dev/null \
        | tail -n 1 \
        | cut -d= -f2- \
        | sed -e 's/^[[:space:]]*//' -e 's/[[:space:]]*$//' \
              -e 's/^"//' -e 's/"$//' \
              -e "s/^'//" -e "s/'$//" \
        || true
}

if [ -f "$ENV_FILE" ]; then
    if [ -z "${TG_API_ID:-}" ]; then
        TG_API_ID="$(load_env_value TG_API_ID)"
        [ -n "$TG_API_ID" ] && export TG_API_ID
    fi
    if [ -z "${TG_API_HASH:-}" ]; then
        TG_API_HASH="$(load_env_value TG_API_HASH)"
        [ -n "$TG_API_HASH" ] && export TG_API_HASH
    fi
fi

if [ -z "${TG_API_ID:-}" ] || [ -z "${TG_API_HASH:-}" ]; then
    echo "tools/tg.sh: TG_API_ID and TG_API_HASH must be set in $ENV_FILE" >&2
    exit 1
fi

# First positional argument is the top-level tg command.
TG_CMD="${1:-}"
# Second positional argument is the tg subcommand (e.g. `chat list`, `message history`).
TG_SUBCMD="${2:-}"

# Data commands benefit from a persistent daemon connection; auth/daemon/session
# and other service commands must not receive --daemon.
DATA_COMMANDS="chat message user media contact"

# Read commands default to --toon (token-efficient, LLM-optimized) unless the
# caller explicitly passes --json / --human / --jsonl / --fields.
READ_COMMANDS="history get pinned replies search list members profile"

ADD_DAEMON=no
case " $DATA_COMMANDS " in
    *" $TG_CMD "*) ADD_DAEMON=yes ;;
esac

if [ "$ADD_DAEMON" = "yes" ]; then
    HAS_DAEMON=no
    for arg in "$@"; do
        [ "$arg" = "--daemon" ] && HAS_DAEMON=yes && break
    done
    if [ "$HAS_DAEMON" = "no" ]; then
        set -- --daemon "$@"
    fi
fi

ADD_TOON=no
case " $READ_COMMANDS " in
    *" $TG_SUBCMD "*) ADD_TOON=yes ;;
esac

if [ "$ADD_TOON" = "yes" ]; then
    HAS_OUTPUT_MODE=no
    for arg in "$@"; do
        case "$arg" in
            --toon|--json|--human|--jsonl|--fields) HAS_OUTPUT_MODE=yes; break ;;
        esac
    done
    if [ "$HAS_OUTPUT_MODE" = "no" ]; then
        set -- --toon "$@"
    fi
fi

exec tg "$@"
