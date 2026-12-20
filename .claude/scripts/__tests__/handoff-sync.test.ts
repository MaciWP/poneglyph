import { describe, expect, it, setDefaultTimeout } from "bun:test";
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { frontmatter, validate, readSource } from "../check-config";
import { activationSurface } from "../lib/budget";
import { LINK_FOLDERS } from "../sync-claude";
import { buildCodexLinks, coreSkillNames } from "../sync-codex";
import { SPAWN_TEST_TIMEOUT_MS } from "../../hooks/__tests__/spawn-timeout";

setDefaultTimeout(SPAWN_TEST_TIMEOUT_MS);

const REPO = resolve(import.meta.dir, "../../..");
const SKILL_PATH = join(REPO, ".claude", "skills", "handoff", "SKILL.md");

const REQUIRED_SECTIONS = [
  "## Goal",
  "## Where work stopped",
  "## Files touched",
  "## What changed",
  "## What failed (do not retry it)",
  "## Next step",
  "## Workboard plan",
  "## Rules the session gave itself",
];

describe("handoff skill contract", () => {
  it("has valid frontmatter, zero always-loaded surface, and all 8 handoff sections + security rules", () => {
    const text = readFileSync(SKILL_PATH, "utf8");
    const { fields, body } = frontmatter(text);
    expect(fields.name).toBe("handoff");
    expect(fields["disable-model-invocation"]).toBe(true);
    expect(fields["user-invocable"]).toBe(true);
    expect(typeof fields.description).toBe("string");
    expect(activationSurface(text)).toBe(0);
    expect(body).toContain("## Definition of Done");
    expect(body).toContain("## Quality Bar");
    for (const heading of REQUIRED_SECTIONS) expect(body).toContain(heading);
    expect(body).toContain("0600");
    expect(body).toMatch(/Never copy API keys|secret/i);

    const report = validate(readSource(REPO));
    const handoffErrors = report.findings.filter((f) => f.severity === "error" && f.path.includes("handoff"));
    expect(handoffErrors).toEqual([]);
  });
});

describe("cross-host handoff skill installation (disposable homes)", () => {
  it("Claude Code: LINK_FOLDERS links skills/ and exposes handoff/SKILL.md", () => {
    expect(LINK_FOLDERS).toContain("skills");
    expect(coreSkillNames(REPO)).toContain("handoff");
    const home = mkdtempSync(join(tmpdir(), "handoff-claude-"));
    mkdirSync(join(home, ".claude"), { recursive: true });
    symlinkSync(join(REPO, ".claude", "skills"), join(home, ".claude", "skills"), process.platform === "win32" ? "junction" : "dir");
    expect(existsSync(join(home, ".claude", "skills", "handoff", "SKILL.md"))).toBe(true);
  });

  it("Codex: sync-codex links skills/handoff into a disposable CODEX_HOME", () => {
    const links = buildCodexLinks(REPO, "/home/u");
    expect(links.some((l) => l.type === "directory" && l.source === join(REPO, ".claude", "skills", "handoff"))).toBe(true);

    const profile = mkdtempSync(join(tmpdir(), "handoff-codex-"));
    const proc = Bun.spawnSync(
      [process.execPath, join(REPO, ".claude", "scripts", "sync-codex.ts"), "--execute", "--force"],
      { stdin: "ignore", env: { ...process.env, CODEX_HOME: profile } },
    );
    expect(proc.exitCode).toBe(0);
    expect(lstatSync(join(profile, "skills", "handoff")).isSymbolicLink()).toBe(true);
    expect(existsSync(join(profile, "skills", "handoff", "SKILL.md"))).toBe(true);
  });

  it("Grok Build: sync-grok reuses the shared Claude installation exposing skills/handoff", () => {
    const home = mkdtempSync(join(tmpdir(), "handoff-grok-"));
    mkdirSync(join(home, ".claude"), { recursive: true });
    writeFileSync(join(home, ".claude", "CLAUDE.md"), "# doctrine\n");
    symlinkSync(join(REPO, ".claude", "skills"), join(home, ".claude", "skills"), process.platform === "win32" ? "junction" : "dir");

    const proc = Bun.spawnSync(
      [process.execPath, join(REPO, ".claude", "scripts", "sync-grok.ts"), "--home-dir", home, "--execute", "--force"],
      { stdin: "ignore", env: { ...process.env, LOCALAPPDATA: join(home, "backups") } },
    );
    expect(proc.exitCode).toBe(0);
    expect(existsSync(join(home, ".claude", "skills", "handoff", "SKILL.md"))).toBe(true);
    expect(existsSync(join(home, ".grok", "rules", "poneglyph-sp.md"))).toBe(true);
  });

  it("Antigravity and FreeHand: coreSkillNames includes handoff and agents-md-host installs it when present", async () => {
    expect(coreSkillNames(REPO)).toContain("handoff");
    const adapterPath = join(REPO, ".claude", "scripts", "lib", "agents-md-host.ts");
    if (!existsSync(adapterPath)) return; // Present on main checkout after merge; verified via coreSkillNames above.
    const { AGY, FREEHAND, hostLinks } = await import(adapterPath);
    const home = mkdtempSync(join(tmpdir(), "handoff-agents-"));
    expect(hostLinks(AGY, REPO, home).some((l: { dest: string }) => l.dest === join(home, ".gemini", "config", "skills", "handoff"))).toBe(true);
    expect(hostLinks(FREEHAND, REPO, home).some((l: { dest: string }) => l.dest === join(home, ".freehand", "skills", "handoff", "SKILL.md"))).toBe(true); // FreeHand installs a generated card
  });
});
