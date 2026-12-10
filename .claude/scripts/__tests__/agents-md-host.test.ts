import { describe, expect, it, setDefaultTimeout } from "bun:test";
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { AGY, checkDocBudget, FREEHAND, hookPlan, hostLinks } from "../lib/agents-md-host";
import { hookCommand, loopGuardCommand } from "../lib/native-hooks";

setDefaultTimeout(60_000);

const ROOT = resolve(import.meta.dir, "../../..");
const ORCA = { "orca-status": { Stop: [{ type: "command", command: "orca-hook stop", timeout: 5 }] } };

describe("agy hook group", () => {
  it("adds the poneglyph group and keeps every other group", () => {
    const merged = AGY.mergeHooks(ORCA, ROOT);
    expect(merged["orca-status"]).toEqual(ORCA["orca-status"]);
    expect(merged.poneglyph).toEqual({
      PreToolUse: [{ matcher: "run_command", hooks: [{ type: "command", command: hookCommand("agy", ROOT, "PreToolUse"), timeout: 10 }] }],
      PostToolUse: [{ matcher: "*", hooks: [{ type: "command", command: loopGuardCommand("agy", ROOT, "PostToolUse"), timeout: 5 }] }],
      PreInvocation: [{ type: "command", command: hookCommand("agy", ROOT, "PreInvocation"), timeout: 10 }],
    });
  });

  it("reads missing, stale and linked from the file", () => {
    const dir = mkdtempSync(join(tmpdir(), "agy-plan-"));
    const file = join(dir, "hooks.json");
    expect(hookPlan(AGY, file, ROOT).status).toBe("missing");
    writeFileSync(file, JSON.stringify(ORCA));
    const plan = hookPlan(AGY, file, ROOT);
    expect(plan.status).toBe("stale");
    writeFileSync(file, plan.content);
    expect(hookPlan(AGY, file, ROOT).status).toBe("linked");
    writeFileSync(file, "[]");
    expect(() => hookPlan(AGY, file, ROOT)).toThrow("expected an object");
  });
});

describe("FreeHand pre_bash entry", () => {
  const own = { command: hookCommand("freehand", ROOT, "pre_bash"), timeout_s: 10 };

  it("adds its one entry and keeps the other settings and hooks", () => {
    const settings = { model: "gpt-6.1-sol", hooks: { pre_bash: ["./mine.sh"], post_turn: [{ command: "say done" }] } };
    expect(FREEHAND.mergeHooks(settings, ROOT)).toEqual({
      model: "gpt-6.1-sol",
      hooks: { pre_bash: ["./mine.sh", own], post_turn: [{ command: "say done" }] },
    });
    // Run again, it stays one entry.
    expect(FREEHAND.mergeHooks(FREEHAND.mergeHooks(settings, ROOT), ROOT)).toEqual(FREEHAND.mergeHooks(settings, ROOT));
    expect(FREEHAND.mergeHooks(null, ROOT)).toEqual({ hooks: { pre_bash: [own] } });
  });

  it("refuses to replace another checkout's hook", () => {
    const other = { hooks: { pre_bash: [{ command: 'bun "/elsewhere/.claude/hooks/native-hook.ts" --host freehand --event pre_bash' }] } };
    expect(() => FREEHAND.mergeHooks(other, ROOT)).toThrow("different Poneglyph native hook");
    expect(() => FREEHAND.mergeHooks({ hooks: [] }, ROOT)).toThrow("FreeHand hooks");
  });

  it("agy refuses to replace another checkout's group too, and keeps its own", () => {
    const other = { poneglyph: { PreToolUse: [{ matcher: "run_command", hooks: [{ type: "command", command: 'bun "/elsewhere/.claude/hooks/native-hook.ts" --host agy --event PreToolUse' }] }] } };
    expect(() => AGY.mergeHooks(other, ROOT)).toThrow("different Poneglyph native hook");
    const merged = AGY.mergeHooks(ORCA, ROOT);
    expect(AGY.mergeHooks(merged, ROOT)).toEqual(merged);
  });

  it("is not offered on native Windows", () => {
    expect(FREEHAND.unsupported?.("win32")).toContain("WSL2");
    expect(FREEHAND.unsupported?.("linux")).toBeNull();
  });
});

describe("links", () => {
  const home = resolve("/home/u");

  it("agy gets the doctrine and the skills, no command wrappers", () => {
    const links = hostLinks(AGY, ROOT, home);
    expect(links.some((l) => l.dest === join(home, ".gemini", "config", "AGENTS.md") && l.concatSources?.length)).toBe(true);
    expect(links.some((l) => l.dest.startsWith(join(home, ".gemini", "config", "skills")))).toBe(true);
    expect(links.every((l) => l.content === undefined)).toBe(true);
  });

  it("FreeHand also gets each shared command as a prompt that reads its source", () => {
    const commands = hostLinks(FREEHAND, ROOT, home).filter((l) => l.content !== undefined);
    expect(commands.length).toBe(readdirSync(join(ROOT, ".claude", "commands")).filter((f) => f.endsWith(".md")).length);
    for (const c of commands) {
      expect(c.dest).toStartWith(join(home, ".freehand", "commands"));
      expect(c.content).toMatch(/^---\ndescription: ".+"\n---\n/);
      expect(c.content).toContain("$ARGUMENTS");
    }
  });

  it("fails before writing when the doctrine is past agy's limit", () => {
    expect(() => checkDocBudget({ ...AGY, docBudget: 10 }, hostLinks(AGY, ROOT, home))).toThrow("over Antigravity's 10-byte limit");
    expect(() => checkDocBudget(AGY, hostLinks(AGY, ROOT, home))).not.toThrow();
  });
});

describe("sync-agy and sync-freehand on a temporary home", () => {
  // Backups go under LOCALAPPDATA when it is set, so the user's own backup folder stays untouched.
  const run = (host: string, home: string, ...flags: string[]) =>
    Bun.spawnSync([process.execPath, join(ROOT, ".claude", "scripts", `sync-${host}.ts`), "--home-dir", home, ...flags], {
      stdin: "ignore", env: { ...process.env, LOCALAPPDATA: join(home, "backups"), FREEHAND_HOME: "" },
    });

  it("agy: a changed hooks.json needs --backup, then keeps Orca's group and backs the old file up", () => {
    const home = mkdtempSync(join(tmpdir(), "sync-agy-"));
    const config = join(home, ".gemini", "config");
    mkdirSync(config, { recursive: true });
    writeFileSync(join(config, "hooks.json"), JSON.stringify(ORCA));
    const refused = run("agy", home, "--execute", "--force");
    expect(refused.exitCode).toBe(1);
    expect(refused.stderr.toString()).toContain("requires --backup");
    expect(existsSync(join(config, "AGENTS.md"))).toBe(false);
    const done = run("agy", home, "--execute", "--force", "--backup");
    expect(done.exitCode).toBe(0);
    const hooks = JSON.parse(readFileSync(join(config, "hooks.json"), "utf8"));
    expect(Object.keys(hooks).sort()).toEqual(["orca-status", "poneglyph"]);
    const [backup] = readdirSync(join(home, "backups", "Poneglyph", "installation-backups"));
    expect(JSON.parse(readFileSync(join(home, "backups", "Poneglyph", "installation-backups", backup, "hooks.json"), "utf8"))).toEqual(ORCA);
    expect(lstatSync(join(config, "skills", "dev-workflow")).isSymbolicLink()).toBe(true);
    const status = run("agy", home, "--status").stdout.toString();
    expect(status).not.toMatch(/^(missing|stale|local|conflict)\s/m);
  });

  it.skipIf(process.platform === "win32")("freehand: installs into a fresh home without a backup", () => {
    const home = mkdtempSync(join(tmpdir(), "sync-freehand-"));
    const done = run("freehand", home, "--execute", "--force");
    expect(done.exitCode).toBe(0);
    const settings = JSON.parse(readFileSync(join(home, ".freehand", "config.json"), "utf8"));
    expect(settings.hooks.pre_bash).toHaveLength(1);
    expect(existsSync(join(home, ".freehand", "AGENTS.md"))).toBe(true);
    expect(existsSync(join(home, ".freehand", "commands", "sync-poneglyph.md"))).toBe(true);
    expect(run("freehand", home, "--status").stdout.toString()).not.toMatch(/^(missing|stale|local|conflict)\s/m);
  });

  it("refuses to install without a terminal unless forced", () => {
    const home = mkdtempSync(join(tmpdir(), "sync-tty-"));
    const proc = run("freehand", home, "--execute");
    expect(proc.exitCode).toBe(1);
    expect(existsSync(join(home, ".freehand"))).toBe(false);
  });
});
