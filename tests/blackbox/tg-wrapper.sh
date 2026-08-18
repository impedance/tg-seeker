#!/usr/bin/env bash
# Blackbox evaluator for tools/tg.sh (Phase 01: safe `tg` wrapper).
#
# Three Gherkin scenarios, no network:
#   1. credentials are available only to the child tg (not in stdout/stderr)
#   2. a data command uses daemon exactly once
#   3. tracked files do not contain credential literals
#
# Usage: bash tests/blackbox/tg-wrapper.sh
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
WRAPPER="$REPO_ROOT/tools/tg.sh"

# Keep fixture values out of the self-scan as contiguous literals.
OLD_ID="22903""075"
OLD_HASH="1c00b7cb3e92bd14""6f683924e422cc58"

PASS=0
FAIL=0

ok()   { PASS=$((PASS + 1)); printf 'PASS: %s\n' "$1"; }
fail() { FAIL=$((FAIL + 1)); printf 'FAIL: %s\n' "$1"; }

# ─── helpers ────────────────────────────────────────────────────────────────
make_fake_tg() {
    local log="$1"
    cat > "$TMP/bin/tg" <<'FAKE_EOF'
#!/usr/bin/env bash
echo "ARGV: $*" >> "$FAKE_TG_LOG"
echo "TG_API_ID=$TG_API_ID" >> "$FAKE_TG_LOG"
echo "TG_API_HASH=$TG_API_HASH" >> "$FAKE_TG_LOG"
exit 0
FAKE_EOF
    chmod +x "$TMP/bin/tg"
    export FAKE_TG_LOG="$log"
}

setup_tmp_repo() {
    TMP="$(mktemp -d)"
    mkdir -p "$TMP/tools" "$TMP/bin"
    cp "$WRAPPER" "$TMP/tools/tg.sh"
    chmod +x "$TMP/tools/tg.sh"
    printf 'TG_API_ID=TEST_API_ID_98765\nTG_API_HASH=TEST_API_HASH_abcde\nTG_PHONE=+70000000000\n' > "$TMP/.env"
}

# ─── Scenario 1: credentials reach only the child tg ────────────────────────
printf '== Scenario 1: credentials reach only the child tg ==\n'
setup_tmp_repo
make_fake_tg "$TMP/scenario1.log"

OUT_STDOUT="$TMP/scenario1.stdout"
OUT_STDERR="$TMP/scenario1.stderr"

if (cd "$TMP" && PATH="$TMP/bin:$PATH" "$TMP/tools/tg.sh" chat list --limit 5 \
        >"$OUT_STDOUT" 2>"$OUT_STDERR"); then
    ok "tools/tg.sh chat list exited cleanly"
else
    fail "tools/tg.sh chat list failed"
fi

if grep -q "TG_API_ID=TEST_API_ID_98765" "$TMP/scenario1.log"; then
    ok "child tg sees TG_API_ID"
else
    fail "child tg does not see TG_API_ID"
fi

if grep -q "TG_API_HASH=TEST_API_HASH_abcde" "$TMP/scenario1.log"; then
    ok "child tg sees TG_API_HASH"
else
    fail "child tg does not see TG_API_HASH"
fi

if ! grep -q "TEST_API_ID_98765" "$OUT_STDOUT" "$OUT_STDERR"; then
    ok "TG_API_ID value did not leak into stdout/stderr"
else
    fail "TG_API_ID value leaked into stdout/stderr"
fi

if ! grep -q "TEST_API_HASH_abcde" "$OUT_STDOUT" "$OUT_STDERR"; then
    ok "TG_API_HASH value did not leak into stdout/stderr"
else
    fail "TG_API_HASH value leaked into stdout/stderr"
fi

rm -rf "$TMP"

# ─── Scenario 2: data command uses daemon exactly once ─────────────────────
printf '== Scenario 2: data command uses daemon exactly once ==\n'
setup_tmp_repo
make_fake_tg "$TMP/scenario2.log"

if (cd "$TMP" && PATH="$TMP/bin:$PATH" "$TMP/tools/tg.sh" message history -1001234567890 >/dev/null 2>&1); then
    ok "wrapper: message history ran"
else
    fail "wrapper: message history failed"
fi
if (cd "$TMP" && PATH="$TMP/bin:$PATH" "$TMP/tools/tg.sh" message history -1001234567890 --daemon >/dev/null 2>&1); then
    ok "wrapper: message history with explicit --daemon ran"
else
    fail "wrapper: message history with explicit --daemon failed"
fi

DAEMON_COUNTS=$(grep '^ARGV:' "$TMP/scenario2.log" | grep -o '\-\-daemon' | wc -l)
ARGV_LINES=$(grep -c '^ARGV:' "$TMP/scenario2.log")

if [ "$ARGV_LINES" -eq 2 ]; then
    ok "two tg invocations recorded"
else
    fail "expected 2 tg invocations, recorded: $ARGV_LINES"
fi

if [ "$DAEMON_COUNTS" -eq 2 ]; then
    ok "two --daemon total (one per invocation)"
else
    fail "--daemon total: $DAEMON_COUNTS (expected 2)"
fi

while IFS= read -r line; do
    case "$line" in
        ARGV:*)
            n=$(printf '%s' "$line" | grep -o '\-\-daemon' | wc -l)
            if [ "$n" -eq 1 ]; then
                ok "argv contains exactly one --daemon: $line"
            else
                fail "argv contains $n --daemon (expected 1): $line"
            fi
            ;;
    esac
done < "$TMP/scenario2.log"

rm -rf "$TMP"

# ─── Scenario 3: tracked files do not contain credential literals ──────────
printf '== Scenario 3: tracked files do not contain credential literals ==\n'

if [ ! -d "$REPO_ROOT/.git" ]; then
    fail "not a git repo, scenario 3 skipped: $REPO_ROOT"
else
    TRACKED_FILES=$(cd "$REPO_ROOT" && git ls-files | grep -v '^\.env$' || true)

    candidates="$OLD_ID
$OLD_HASH"

    if [ -f "$REPO_ROOT/.env" ]; then
        while IFS='=' read -r k v; do
            case "$k" in
                TG_API_ID|TG_API_HASH)
                    [ -n "$v" ] && candidates="$candidates
$v"
                    ;;
            esac
        done < "$REPO_ROOT/.env"
    fi

    leak_found=0
    while IFS= read -r cand; do
        [ -z "$cand" ] && continue
        # Search all tracked files, skipping binaries.
        leak=$(printf '%s\n' "$TRACKED_FILES" | while IFS= read -r f; do
            if [ -f "$REPO_ROOT/$f" ]; then
                grep -aIl -- "$cand" "$REPO_ROOT/$f" 2>/dev/null || true
            fi
        done | sort -u)
        if [ -n "$leak" ]; then
            leak_found=1
            fail "value '$cand' found in tracked files: $(printf '%s' "$leak" | tr '\n' ' ')"
        fi
    done < <(printf '%s\n' "$candidates" | sort -u)

    [ "$leak_found" -eq 0 ] && ok "old TG_API_ID/TG_API_HASH values not found in git ls-files"
fi

# ─── summary ────────────────────────────────────────────────────────────────
printf '\nResults: %d passed, %d failed\n' "$PASS" "$FAIL"
[ "$FAIL" -eq 0 ]
