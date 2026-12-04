// @vitest-environment node
/**
 * Guards openspec/config.yaml against rules OpenSpec silently drops.
 *
 * Intent: a rule line containing an unquoted ": " parses as a YAML mapping, and OpenSpec
 * then ignores every rule for that artifact (it only warns on stderr). This runs the pinned
 * CLI against a scratch copy of the config and asserts every artifact's rules load.
 * Skipped when the CLI is not installed, except in CI, where `npm ci` must have provided it.
 */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";

const REPO = path.resolve(__dirname, "../..");
const CLI = path.join(REPO, "node_modules/.bin/openspec");
const ARTIFACTS = ["proposal", "specs", "design", "tasks"] as const;

const describeReal = fs.existsSync(CLI) || process.env.CI ? describe : describe.skip;

describeReal("openspec/config.yaml", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "openspec-config-"));
  afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

  const run = (...args: string[]) =>
    spawnSync(CLI, args, {
      cwd: dir,
      encoding: "utf8",
      timeout: 30_000,
      env: { ...process.env, OPENSPEC_TELEMETRY: "0" },
    });

  fs.mkdirSync(path.join(dir, "openspec"));
  fs.copyFileSync(
    path.join(REPO, "openspec/config.yaml"),
    path.join(dir, "openspec/config.yaml"),
  );

  it("creates a change with the spec-driven schema", () => {
    const res = run("new", "change", "config-check");
    expect(res.status).toBe(0);
    expect(res.stdout + res.stderr).toContain("spec-driven");
  });

  it.each(ARTIFACTS)("loads every %s rule without dropping any", (artifact) => {
    const res = run("instructions", artifact, "--change", "config-check");
    expect(res.status).toBe(0);
    const output = res.stdout + res.stderr;
    expect(output).not.toMatch(/ignoring this artifact's rules/i);
    expect(output).toContain("<rules>");
  });
});
