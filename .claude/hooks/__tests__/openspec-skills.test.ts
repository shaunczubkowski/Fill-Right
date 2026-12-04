// @vitest-environment node
/**
 * Tests for the OpenSpec SessionStart hooks (.claude/hooks/openspec-skills.sh and the
 * session-start.sh wrapper that calls it).
 *
 * Intent: the hook must never leave a skill with broader tool grants than the reviewed
 * read-only set, never block a session, and never put anything but the pinned CLI wrapper
 * on PATH. Most cases use a fake `openspec` CLI so they run offline; the last case runs the
 * real pinned CLI from node_modules (present after `npm ci` in CI) against the committed
 * checksums, so an OpenSpec bump without a reviewed checksum update fails here.
 *
 * Ported from the Buyer Slate (proamort) repo, where the hook was first reviewed.
 */
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";

const REPO = path.resolve(__dirname, "../../..");
const HOOK = path.join(REPO, ".claude/hooks/openspec-skills.sh");
const SESSION_START = path.join(REPO, ".claude/hooks/session-start.sh");
const ALLOWLIST = path.join(REPO, ".claude/hooks/openspec-skills.sha256");
const READ_ONLY =
  "allowed-tools: Bash(openspec status:*), Bash(openspec instructions:*), Bash(openspec list:*), Bash(openspec show:*), Bash(openspec validate:*), Bash(openspec context --json), Bash(openspec schemas:*), Bash(openspec store list:*)";
const FAKE_VERSION = "9.9.9";
const BASE_PATH = `${path.dirname(process.execPath)}:/usr/bin:/bin`;

const broadSkill = (name: string, grant = "allowed-tools: Bash(openspec:*)") =>
  `---\nname: ${name}\ndescription: test skill\n${grant}\nlicense: MIT\n---\n\nBody text.\n`;
const narrowedSkill = (name: string) => broadSkill(name, READ_ONLY);
const sha256 = (text: string) => createHash("sha256").update(text).digest("hex");

interface Sandbox {
  dir: string;
  envFile: string;
  /** Touched by the decoy npx, so a test can prove the registry was never reached. */
  npxMarker: string;
  /** Touched by the decoy npm, so a test can prove no install ran. */
  npmMarker: string;
}

/** A throwaway project with both hooks, a pinned version and a fake CLI in node_modules. */
function makeSandbox(opts: { fakeCli?: boolean; allow?: string[] } = {}): Sandbox {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "openspec-hook-"));
  fs.mkdirSync(path.join(dir, ".claude/hooks"), { recursive: true });
  for (const hook of [HOOK, SESSION_START]) {
    const dest = path.join(dir, ".claude/hooks", path.basename(hook));
    fs.copyFileSync(hook, dest);
    fs.chmodSync(dest, 0o755);
  }
  fs.writeFileSync(
    path.join(dir, "package.json"),
    JSON.stringify({ devDependencies: { "@fission-ai/openspec": FAKE_VERSION } }),
  );
  const allow = opts.allow ?? ["openspec-demo"];
  fs.writeFileSync(
    path.join(dir, ".claude/hooks/openspec-skills.sha256"),
    allow.map((n) => `${sha256(narrowedSkill(n))}  ${n}`).join("\n") + "\n",
  );
  if (opts.fakeCli !== false) {
    // Fake CLI: reports FAKE_VERSION; `init ... <path>` writes FAKE_SKILL_BODY for each name
    // in FAKE_SKILLS under <path>/.agents/skills, then exits FAKE_INIT_EXIT. Like OpenSpec
    // 2.3.0, it writes to $HOME/.agents/skills instead unless given `--scope project`, and it
    // records the HOME it saw in FAKE_HOME_LOG.
    const bin = path.join(dir, "node_modules/.bin");
    fs.mkdirSync(bin, { recursive: true });
    fs.writeFileSync(
      path.join(bin, "openspec"),
      `#!/bin/bash
if [ "$1" = "--version" ]; then echo ${FAKE_VERSION}; exit 0; fi
[ -n "\${FAKE_HOME_LOG:-}" ] && echo "$HOME" > "$FAKE_HOME_LOG"
target="\${@: -1}"
skills_root="$HOME"
case " $* " in *" --scope project "*) skills_root="$target" ;; esac
for n in \${FAKE_SKILLS:-openspec-demo}; do
  mkdir -p "$target/.agents/skills/$n" "$skills_root/.agents/skills/$n"
  printf '%s' "\${FAKE_SKILL_BODY//__NAME__/$n}" > "$skills_root/.agents/skills/$n/SKILL.md"
done
mkdir -p "$target/.claude/commands/opsx" && echo broad > "$target/.claude/commands/opsx/x.md"
exit \${FAKE_INIT_EXIT:-0}
`,
      { mode: 0o755 },
    );
  }
  // Decoy npx and npm record any call, so tests can prove what the hooks never reach.
  const decoy = path.join(dir, "decoy-bin");
  fs.mkdirSync(decoy);
  const npxMarker = path.join(dir, "npx-called");
  const npmMarker = path.join(dir, "npm-called");
  fs.writeFileSync(path.join(decoy, "npx"), `#!/bin/bash\ntouch "${npxMarker}"\nexit 1\n`, {
    mode: 0o755,
  });
  fs.writeFileSync(path.join(decoy, "npm"), `#!/bin/bash\ntouch "${npmMarker}"\nexit 0\n`, {
    mode: 0o755,
  });
  const envFile = path.join(dir, "env-file");
  fs.writeFileSync(envFile, "");
  return { dir, envFile, npxMarker, npmMarker };
}

function runScript(sb: Sandbox, script: string, env: Record<string, string> = {}) {
  const tmp = path.join(sb.dir, "tmp");
  fs.mkdirSync(tmp, { recursive: true });
  return spawnSync(path.join(sb.dir, ".claude/hooks", script), [], {
    cwd: sb.dir,
    encoding: "utf8",
    timeout: 30_000,
    env: {
      PATH: `${path.join(sb.dir, "decoy-bin")}:${BASE_PATH}`,
      HOME: sb.dir,
      TMPDIR: tmp,
      CLAUDE_PROJECT_DIR: sb.dir,
      CLAUDE_ENV_FILE: sb.envFile,
      NODE_ENV: "test",
      FAKE_SKILL_BODY: broadSkill("__NAME__"),
      ...env,
    },
  });
}

const runHook = (sb: Sandbox, env: Record<string, string> = {}) =>
  runScript(sb, "openspec-skills.sh", env);

const skillPath = (sb: Sandbox, name: string) =>
  path.join(sb.dir, ".claude/skills", name, "SKILL.md");

describe("openspec-skills SessionStart hook", () => {
  const sandboxes: string[] = [];
  const sandbox = (opts?: Parameters<typeof makeSandbox>[0]) => {
    const sb = makeSandbox(opts);
    sandboxes.push(sb.dir);
    return sb;
  };
  afterAll(() => sandboxes.forEach((d) => fs.rmSync(d, { recursive: true, force: true })));

  it("installs a reviewed skill with only the read-only grant", () => {
    const sb = sandbox();
    const res = runHook(sb);
    expect(res.status).toBe(0);
    expect(fs.readFileSync(skillPath(sb, "openspec-demo"), "utf8")).toBe(
      narrowedSkill("openspec-demo"),
    );
    // Generated commands and broad originals never reach the project.
    expect(fs.existsSync(path.join(sb.dir, ".claude/commands"))).toBe(false);
    expect(fs.existsSync(path.join(sb.dir, ".agents"))).toBe(false);
    expect(fs.existsSync(sb.npxMarker)).toBe(false);
  });

  it("keeps OpenSpec's init out of the real home directory", () => {
    // OpenSpec 2.3.0 writes skills to ~/.agents/skills, for every project on the machine,
    // unless told `--scope project`, and keeps a project registry under ~/.local/share.
    const sb = sandbox();
    const homeLog = path.join(sb.dir, "home-seen");
    expect(runHook(sb, { FAKE_HOME_LOG: homeLog }).status).toBe(0);
    expect(fs.existsSync(path.join(sb.dir, ".claude/skills/openspec-demo/SKILL.md"))).toBe(true);
    expect(fs.existsSync(path.join(sb.dir, ".agents"))).toBe(false);
    const seenHome = fs.readFileSync(homeLog, "utf8").trim();
    expect(seenHome).not.toBe(sb.dir);
    expect(fs.existsSync(seenHome)).toBe(false);
  });

  it("grants `openspec context` only as an exact command, since --code-workspace writes files", () => {
    // `openspec context --code-workspace <path> --force` overwrites any file it can reach,
    // so a `Bash(openspec context:*)` prefix rule would approve writes with no prompt.
    const sb = sandbox();
    expect(runHook(sb).status).toBe(0);
    const installed = fs.readFileSync(skillPath(sb, "openspec-demo"), "utf8");
    expect(installed).not.toContain("Bash(openspec context:*)");
    expect(installed).toContain("Bash(openspec context --json)");
  });

  it("drops multi-line allowed-tools continuations before checking the checksum", () => {
    const sb = sandbox();
    const body = broadSkill("__NAME__", "allowed-tools:\n  - Bash(openspec:*)\n  - Bash(rm:*)");
    expect(runHook(sb, { FAKE_SKILL_BODY: body }).status).toBe(0);
    const installed = fs.readFileSync(skillPath(sb, "openspec-demo"), "utf8");
    expect(installed).toBe(narrowedSkill("openspec-demo"));
    expect(installed).not.toContain("openspec:*");
  });

  it("fails closed on a checksum mismatch and removes the stale copy, but keeps other skills", () => {
    const sb = sandbox();
    expect(runHook(sb).status).toBe(0);
    fs.mkdirSync(path.join(sb.dir, ".claude/skills/openspec-mine"));
    fs.writeFileSync(skillPath(sb, "openspec-mine"), "my own skill\n");

    const res = runHook(sb, { FAKE_SKILL_BODY: broadSkill("__NAME__") + "New text.\n" });
    expect(res.status).toBe(0);
    expect(res.stderr).toContain("does not match a reviewed checksum");
    expect(fs.existsSync(skillPath(sb, "openspec-demo"))).toBe(false);
    expect(fs.readFileSync(skillPath(sb, "openspec-mine"), "utf8")).toBe("my own skill\n");
  });

  it("does not install skills that are missing from the checksum list", () => {
    const sb = sandbox();
    const res = runHook(sb, { FAKE_SKILLS: "openspec-demo openspec-extra" });
    expect(res.status).toBe(0);
    expect(fs.existsSync(skillPath(sb, "openspec-demo"))).toBe(true);
    expect(fs.existsSync(skillPath(sb, "openspec-extra"))).toBe(false);
  });

  it("leaves nothing broad behind when init fails after writing skills", () => {
    const sb = sandbox();
    const res = runHook(sb, { FAKE_INIT_EXIT: "1" });
    expect(res.status).toBe(0);
    expect(fs.existsSync(path.join(sb.dir, ".claude/skills"))).toBe(false);
    expect(fs.existsSync(path.join(sb.dir, ".agents"))).toBe(false);
    expect(fs.readFileSync(sb.envFile, "utf8")).toBe("");
  });

  it("exits 0 quickly without touching npx when no pinned CLI is installed", () => {
    const sb = sandbox({ fakeCli: false });
    const started = Date.now();
    const res = runHook(sb);
    expect(res.status).toBe(0);
    expect(Date.now() - started).toBeLessThan(10_000);
    expect(res.stderr).toContain("not found");
    expect(fs.existsSync(sb.npxMarker)).toBe(false);
    expect(fs.existsSync(path.join(sb.dir, ".claude/skills/openspec-demo"))).toBe(false);
  });

  it("puts only a telemetry-off wrapper, outside the project, on PATH", () => {
    const sb = sandbox();
    expect(runHook(sb).status).toBe(0);
    const lines = fs.readFileSync(sb.envFile, "utf8").trim().split("\n");
    expect(lines).toHaveLength(1);
    const match = lines[0].match(/^export PATH=(\S+):"\$PATH"$/);
    expect(match).not.toBeNull();
    const binDir = match![1];
    expect(path.isAbsolute(binDir)).toBe(true);
    expect(binDir.startsWith(path.join(sb.dir, "tmp"))).toBe(true);
    expect(fs.readdirSync(binDir)).toEqual(["openspec"]);
    const wrapper = fs.readFileSync(path.join(binDir, "openspec"), "utf8");
    expect(wrapper).toContain("export OPENSPEC_TELEMETRY=0");
    expect(wrapper).toContain("node_modules/.bin/openspec");
  });

  it("replaces a leftover symlink instead of writing through it", () => {
    const sb = sandbox();
    const outside = path.join(sb.dir, ".agents/skills/openspec-demo");
    fs.mkdirSync(outside, { recursive: true });
    fs.mkdirSync(path.join(sb.dir, ".claude/skills"), { recursive: true });
    fs.symlinkSync(outside, path.join(sb.dir, ".claude/skills/openspec-demo"));
    expect(runHook(sb).status).toBe(0);
    expect(fs.lstatSync(path.join(sb.dir, ".claude/skills/openspec-demo")).isDirectory()).toBe(true);
    expect(fs.existsSync(path.join(outside, "SKILL.md"))).toBe(false);
  });

  it("rejects an openspec on PATH that is not the pinned version", () => {
    const sb = sandbox({ fakeCli: false });
    const other = path.join(sb.dir, "other-bin");
    fs.mkdirSync(other);
    fs.writeFileSync(path.join(other, "openspec"), "#!/bin/bash\necho 1.0.0\n", { mode: 0o755 });
    const res = runHook(sb, { PATH: `${other}:${path.join(sb.dir, "decoy-bin")}:${BASE_PATH}` });
    expect(res.status).toBe(0);
    expect(res.stderr).toContain("not found");
    expect(fs.existsSync(skillPath(sb, "openspec-demo"))).toBe(false);
  });

  it("skips without a PATH change when CLAUDE_ENV_FILE is unset", () => {
    const sb = sandbox();
    const res = runHook(sb, { CLAUDE_ENV_FILE: "" });
    expect(res.status).toBe(0);
    expect(fs.existsSync(skillPath(sb, "openspec-demo"))).toBe(true);
  });

  describe("session-start.sh", () => {
    it("builds the OpenSpec skills in a local session without running npm", () => {
      const sb = sandbox();
      const res = runScript(sb, "session-start.sh", { CLAUDE_CODE_REMOTE: "" });
      expect(res.status).toBe(0);
      expect(fs.existsSync(sb.npmMarker)).toBe(false);
      expect(fs.readFileSync(skillPath(sb, "openspec-demo"), "utf8")).toBe(
        narrowedSkill("openspec-demo"),
      );
    });

    it("installs dependencies first, then builds the skills, in a remote session", () => {
      const sb = sandbox();
      const res = runScript(sb, "session-start.sh", { CLAUDE_CODE_REMOTE: "true" });
      expect(res.status).toBe(0);
      expect(fs.existsSync(sb.npmMarker)).toBe(true);
      expect(fs.existsSync(skillPath(sb, "openspec-demo"))).toBe(true);
    });

    it("still exits 0 when the OpenSpec step cannot run", () => {
      const sb = sandbox({ fakeCli: false });
      const res = runScript(sb, "session-start.sh", { CLAUDE_CODE_REMOTE: "" });
      expect(res.status).toBe(0);
      expect(fs.existsSync(path.join(sb.dir, ".claude/skills"))).toBe(false);
    });
  });

  const realCli = path.join(REPO, "node_modules/.bin/openspec");
  // In CI (after npm ci) the pinned CLI must exist, so a broken install fails instead of skipping.
  const itReal = fs.existsSync(realCli) || process.env.CI ? it : it.skip;

  itReal(
    "installs every skill from the pinned OpenSpec CLI against the committed checksums",
    () => {
      const sb = sandbox({ fakeCli: false });
      fs.copyFileSync(path.join(REPO, "package.json"), path.join(sb.dir, "package.json"));
      fs.copyFileSync(ALLOWLIST, path.join(sb.dir, ".claude/hooks/openspec-skills.sha256"));
      fs.symlinkSync(path.join(REPO, "node_modules"), path.join(sb.dir, "node_modules"));

      const res = runHook(sb);
      expect(res.status).toBe(0);
      expect(res.stderr).toBe("");
      const expected = fs
        .readFileSync(ALLOWLIST, "utf8")
        .trim()
        .split("\n")
        .map((l) => l.split(/\s+/)[1]);
      for (const name of expected) {
        const text = fs.readFileSync(skillPath(sb, name), "utf8");
        expect(text).toContain(`\n${READ_ONLY}\n`);
        expect(text).not.toContain("openspec:*");
      }
    },
    60_000,
  );
});
