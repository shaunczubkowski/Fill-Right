#!/bin/bash
# SessionStart hook. Two steps, in order:
# 1. In a Claude Code on the web session, install dependencies so tests and linters
#    are runnable the moment the session begins. Local sessions manage their own
#    node_modules, so this step is skipped outside the remote environment.
# 2. Everywhere, build the OpenSpec skills from the pinned CLI in node_modules
#    (.claude/hooks/openspec-skills.sh). It runs after step 1 because it needs that
#    CLI, which is why both live in one hook rather than two hooks that could race.
set -euo pipefail

cd "${CLAUDE_PROJECT_DIR:-$(dirname "$0")/../..}"

if [ "${CLAUDE_CODE_REMOTE:-}" = "true" ]; then
  # npm install (not npm ci) so the cached container image can reuse an existing
  # node_modules; the committed package-lock.json still pins every version.
  # --no-save keeps npm from rewriting package.json/package-lock.json, so a
  # session never starts with a dirty tree that could be committed by accident.
  npm install --no-save --no-audit --no-fund
fi

# The OpenSpec step never blocks a session: it exits 0 on every failure.
.claude/hooks/openspec-skills.sh || true
