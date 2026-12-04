#!/bin/bash
# SessionStart hook: builds OpenSpec's Claude Code skills each session, so the generated
# skills are not committed (.claude/skills/openspec-* is gitignored).
#
# Safety model:
# - OpenSpec generates into a scratch directory, never into the repo, with
#   `--scope project` and a throwaway HOME so nothing lands in ~/.agents/skills.
# - Each skill's allowed-tools is rewritten to read-only `openspec` subcommands, because
#   OpenSpec hard-codes `Bash(openspec:*)`. `openspec context` is granted only as the
#   exact `openspec context --json`, because `context --code-workspace <path> --force`
#   writes files. Write commands (new, archive, init, update) still run, but through the
#   normal permission prompt. This hook was carried over from Buyer Slate, where Vesper
#   reviewed it for OpenSpec 2.0.0 (https://github.com/shaunczubkowski/proamort/pull/155).
#   Here, a /security-review narrowed the context grant (c657cec), and the 2.3.0 bump
#   added the project scope and throwaway HOME, so the checksums differ from Buyer Slate's.
# - A narrowed skill is installed only if its SHA-256 is listed in openspec-skills.sha256,
#   which is committed and reviewed. Anything else is not installed, and a stale copy is
#   removed (fail closed). Bumping OpenSpec therefore needs a reviewed checksum update:
#     OPENSPEC_SKILLS_PRINT_SUMS=1 OPENSPEC_SKILLS_DUMP_DIR=/tmp/openspec-review \
#       .claude/hooks/openspec-skills.sh > .claude/hooks/openspec-skills.sha256
#   The bump PR must include the narrowed SKILL.md text from the dump dir (or its diff), so
#   the security review sees what the new hashes approve.
# - Every failure exits 0, so the session still starts, just without the OpenSpec skills.
set -uo pipefail

repo="${CLAUDE_PROJECT_DIR:-$(cd "$(dirname "$0")/../.." && pwd)}"
cd "$repo" || exit 0
export OPENSPEC_TELEMETRY=0
print_sums="${OPENSPEC_SKILLS_PRINT_SUMS:-}"

say() { echo "openspec-skills: $*" >&2; }

# The version comes from package.json, so the hook and the devDependency cannot drift.
VERSION=$(node -p "require('./package.json').devDependencies['@fission-ai/openspec'] || ''" 2>/dev/null)
if ! [[ "$VERSION" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]]; then
  say "no exact @fission-ai/openspec version in package.json; skills not built"
  exit 0
fi

READ_ONLY='Bash(openspec status:*), Bash(openspec instructions:*), Bash(openspec list:*), Bash(openspec show:*), Bash(openspec validate:*), Bash(openspec context --json), Bash(openspec schemas:*), Bash(openspec store list:*)'

sha256() { if command -v sha256sum >/dev/null 2>&1; then sha256sum "$1"; else shasum -a 256 "$1"; fi | cut -d' ' -f1; }
version_of() { "$1" --version 2>/dev/null; }

# Find the pinned CLI. In order:
# 1. node_modules/.bin/openspec, verified against package-lock.json by `npm ci`/`npm install`.
# 2. An `openspec` already on PATH, for example from a cloud environment setup script running
#    `npm i -g @fission-ai/openspec@<version>`. Accepted on its --version output only; it is
#    not lockfile-verified.
# 3. Opt-in only (OPENSPEC_ALLOW_NPX=1): npx, with install scripts disabled. Its dependencies
#    resolve from the registry without a lockfile, so it is off by default.
openspec_bin=""
if [ "$(version_of "$repo/node_modules/.bin/openspec")" = "$VERSION" ]; then
  openspec_bin="$repo/node_modules/.bin/openspec"
elif candidate=$(command -v openspec 2>/dev/null) && [ "$(version_of "$candidate")" = "$VERSION" ]; then
  openspec_bin="$candidate"
elif [ "${OPENSPEC_ALLOW_NPX:-}" = "1" ]; then
  candidate=$(npm_config_ignore_scripts=true npm_config_fetch_retries=0 npx -y -p "@fission-ai/openspec@$VERSION" \
    -c 'command -v openspec' 2>/dev/null </dev/null)
  if [ -n "$candidate" ] && [ "$(version_of "$candidate")" = "$VERSION" ]; then
    openspec_bin="$candidate"
  fi
fi
if [ -z "$openspec_bin" ]; then
  say "OpenSpec $VERSION not found; run npm ci (or install it globally) to get the OpenSpec skills"
  exit 0
fi

tmp=$(mktemp -d 2>/dev/null) || exit 0
trap 'rm -rf "$tmp"' EXIT

# `--scope project` keeps the skills in the scratch project; without it OpenSpec 2.3+ writes
# them, with their broad grant, to ~/.agents/skills for every project on the machine. A
# throwaway HOME also catches anything else init writes there, such as its project registry.
mkdir -p "$tmp/home" || exit 0
if ! HOME="$tmp/home" XDG_CONFIG_HOME="$tmp/home/.config" XDG_DATA_HOME="$tmp/home/.local/share" \
  "$openspec_bin" init --tools claude --profile core --scope project --no-animation "$tmp/project" \
  </dev/null >/dev/null 2>&1; then
  say "openspec init failed; skills not built"
  exit 0
fi

allowlist="$repo/.claude/hooks/openspec-skills.sha256"
installed=" "
mkdir -p "$repo/.claude/skills"

shopt -s nullglob
for src in "$tmp"/project/.agents/skills/openspec-*/SKILL.md; do
  name=$(basename "$(dirname "$src")")
  narrowed="$tmp/$name.md"

  # Replace allowed-tools (and any indented continuation lines) inside the frontmatter only.
  awk -v grant="allowed-tools: $READ_ONLY" '
    NR == 1 && $0 == "---" { fm = 1; print; next }
    fm && $0 == "---"      { fm = 0; skip = 0; print; next }
    fm && /^allowed-tools:/ { print grant; skip = 1; next }
    fm && skip && /^[[:space:]]/ { next }
    { skip = 0; print }
  ' "$src" >"$narrowed" || continue

  sum=$(sha256 "$narrowed")
  if [ -n "$print_sums" ]; then
    echo "$sum  $name"
    if [ -n "${OPENSPEC_SKILLS_DUMP_DIR:-}" ]; then
      mkdir -p "$OPENSPEC_SKILLS_DUMP_DIR/$name" && cp "$narrowed" "$OPENSPEC_SKILLS_DUMP_DIR/$name/SKILL.md"
    fi
    continue
  fi
  if ! grep -qxF "$sum  $name" "$allowlist" 2>/dev/null; then
    say "$name does not match a reviewed checksum; not installed"
    continue
  fi

  dest="$repo/.claude/skills/$name"
  # Older layouts linked these into .agents/skills; replace a link instead of writing through it.
  if [ -L "$dest" ]; then rm -f "$dest"; fi
  mkdir -p "$dest" && cp "$narrowed" "$dest/.SKILL.md.$$" && mv -f "$dest/.SKILL.md.$$" "$dest/SKILL.md" &&
    installed="$installed$name "
done
[ -n "$print_sums" ] && exit 0

# Remove skills this hook manages (names in the checksum list) that were not installed this
# run: an old version or unreviewed output. Other skills in .claude/skills are left alone.
while read -r _ name; do
  [[ "$name" =~ ^openspec-[a-z0-9-]+$ ]] || continue
  case "$installed" in *" $name "*) ;; *) rm -rf "$repo/.claude/skills/$name" ;; esac
done <"$allowlist"

# The skills call a bare `openspec`. Expose only a wrapper for it, in a fresh directory
# outside the working tree, so nothing else can be planted on the session's PATH.
if [ "$installed" != " " ] && [ -n "${CLAUDE_ENV_FILE:-}" ]; then
  bin_dir=$(mktemp -d "${TMPDIR:-/tmp}/openspec-bin.XXXXXX" 2>/dev/null) || exit 0
  printf '#!/bin/bash\nexport OPENSPEC_TELEMETRY=0\nexec %q "$@"\n' "$openspec_bin" >"$bin_dir/openspec" &&
    chmod 755 "$bin_dir/openspec" &&
    printf 'export PATH=%q:"$PATH"\n' "$bin_dir" >>"$CLAUDE_ENV_FILE"
fi

exit 0
