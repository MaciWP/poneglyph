import { describe, expect, it, setDefaultTimeout } from "bun:test";
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { AGY, checkDocBudget, docCutWarning, FREEHAND, hookPlan, hostLinks, shortDescription } from "../lib/agents-md-host";
import { buildCodexLinks, createLink, generatedContent, linkStatus } from "../sync-codex";
import { bunCommand, hookCommand } from "../lib/native-hooks";

setDefaultTimeout(60_000);

const ROOT = resolve(import.meta.dir, "../../..");
const ORCA = { "orca-status": { Stop: [{ type: "command", command: "orca-hook stop", timeout: 5 }] } };

describe("agy hook group", () => {
  it("adds the poneglyph group and keeps every other group", () => {
    const merged = AGY.mergeHooks(ORCA, ROOT);
    expect(merged["orca-status"]).toEqual(ORCA["orca-status"]);
    expect(merged.poneglyph).toEqual({
      PreToolUse: [{ matcher: "run_command|read_file|write_file|edit_file|invoke_subagent", hooks: [{ type: "command", command: hookCommand("agy", ROOT, "PreToolUse"), timeout: 15 }] }],
      PreInvocation: [{ type: "command", command: hookCommand("agy", ROOT, "PreInvocation"), timeout: 15 }],
      Stop: [{ type: "command", command: hookCommand("agy", ROOT, "Stop"), timeout: 15 }],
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

  it("agy gets the doctrine, the skills and each shared command as a /name skill", () => {
    const config = join(home, ".gemini", "config");
    const links = hostLinks(AGY, ROOT, home);
    expect(links.some((l) => l.dest === join(config, "AGENTS.md") && l.concatSources?.length)).toBe(true);
    expect(links.some((l) => l.dest.startsWith(join(config, "skills")) && l.type === "directory")).toBe(true);
    const commands = readdirSync(join(ROOT, ".claude", "commands")).filter((f) => f.endsWith(".md"));
    const wrappers = links.filter((l) => l.content !== undefined && l.dest.startsWith(join(config, "skills")));
    expect(wrappers.map((w) => w.dest).sort()).toEqual(commands.map((f) => join(config, "skills", f.slice(0, -3), "SKILL.md")).sort());
    for (const w of wrappers) {
      const name = basename(dirname(w.dest));
      expect(w.content).toStartWith(`---\nname: ${name}\ndescription: "`);
      expect(w.content).toContain(`after /${name} as the command arguments`);
      expect(w.content).not.toContain(`$${name}`);
    }
  });

  it("Codex keeps its $name wrappers; FreeHand gets no command wrappers", () => {
    const codex = buildCodexLinks(ROOT, home).filter((l) => l.content !== undefined);
    expect(codex.length).toBeGreaterThan(0);
    for (const w of codex) expect(w.content).toContain(`after $${basename(dirname(w.dest))} as the command arguments`);
    const freehand = hostLinks(FREEHAND, ROOT, home);
    expect(freehand.some((l) => l.content?.includes("as the command arguments"))).toBe(false);
  });

  it("FreeHand gets each core skill as a card: a description of 250 characters at most and a pointer to the source", () => {
    const skills = join(ROOT, ".claude", "skills");
    const cards = hostLinks(FREEHAND, ROOT, home).filter((l) => l.dest.startsWith(join(home, ".freehand", "skills")));
    const core = hostLinks(AGY, ROOT, home).filter((l) => l.type === "directory" && dirname(l.source) === skills).map((l) => basename(l.source)).sort();
    expect(core.length).toBeGreaterThan(0);
    expect(cards.map((c) => basename(dirname(c.dest))).sort()).toEqual(core);
    for (const c of cards) {
      const name = basename(dirname(c.dest));
      expect(c.source).toBe(join(skills, name, "SKILL.md"));
      const [, description] = c.content!.match(/^---\nname: [\w-]+\ndescription: '(.*)'\n---\n/)!;
      expect([...description.replaceAll("''", "'")].length).toBeLessThanOrEqual(250);
      expect(c.content).toContain(`Read ${c.source.replaceAll("\\", "/")} in full and follow that skill.`);
      expect(c.content).toContain("<!-- generated by sync-codex for FreeHand");
    }
  });

  it("cuts a description at the last sentence end that fits, or at a word with an ellipsis", () => {
    expect(shortDescription("Corta.  Cabe\n entera.", 250)).toBe("Corta. Cabe entera.");
    expect(shortDescription("Primera frase. Segunda frase larga.", 20)).toBe("Primera frase.");
    expect(shortDescription("una sola frase sin punto que no cabe", 20)).toBe("una sola frase sin…");
  });

  it("FreeHand also gets each shared command as a prompt that reads its source", () => {
    const commands = hostLinks(FREEHAND, ROOT, home).filter((l) => l.content !== undefined && l.dest.startsWith(join(home, ".freehand", "commands")));
    expect(commands.length).toBe(readdirSync(join(ROOT, ".claude", "commands")).filter((f) => f.endsWith(".md")).length);
    for (const c of commands) {
      expect(c.dest).toStartWith(join(home, ".freehand", "commands"));
      expect(c.content).toMatch(/^---\ndescription: ".+"\n---\n/);
      expect(c.content).toContain("$ARGUMENTS");
    }
  });

  it("FreeHand's AGENTS.md names the memory note command and the save rule; agy's leaves memory to its hook", () => {
    const doc = (host: typeof AGY) => generatedContent(hostLinks(host, ROOT, home).find((l) => l.concatSources?.length)!)!;
    const freehand = doc(FREEHAND);
    expect(freehand).toContain(`bun "${ROOT.replaceAll("\\", "/")}/.claude/hooks/lib/memory-note.ts"`);
    expect(freehand).toContain(`bun "${ROOT.replaceAll("\\", "/")}/.claude/scripts/memory.ts" add --title T`);
    expect(doc(AGY)).not.toContain("memory-note.ts");
    // Neither host resolves Claude's `@path` imports, so the global index line never reaches them.
    for (const text of [freehand, doc(AGY)]) expect(text).not.toMatch(/^@\S+/m);
  });

  it("fails past FreeHand's character cut and warns within 10 % of it", () => {
    const links = hostLinks(FREEHAND, ROOT, home);
    const chars = [...generatedContent(links.find((l) => l.concatSources?.length)!)!].length;
    expect(() => checkDocBudget({ ...FREEHAND, docCutChars: chars - 1 }, links)).toThrow(`past FreeHand's ${chars - 1}-character cut`);
    expect(docCutWarning({ ...FREEHAND, docCutChars: chars }, links)).toContain(`is ${chars} characters, near FreeHand's`);
    expect(docCutWarning(FREEHAND, links)).toBeNull();
    expect(() => checkDocBudget(FREEHAND, links)).not.toThrow();
  });

  it("installs multibyte FreeHand instructions within its character limit even over 32 KiB", () => {
    const dir = mkdtempSync(join(tmpdir(), "freehand-unicode-"));
    const doc = hostLinks(FREEHAND, ROOT, dir).find((l) => l.concatSources?.length)!;
    const link = { ...doc, dest: join(dir, "AGENTS.md"), append: "中".repeat(12_000) };
    const text = generatedContent(link)!;
    expect(Buffer.byteLength(text)).toBeGreaterThan(32 * 1024);
    expect([...text].length).toBeLessThan(40_000);
    const [checked] = checkDocBudget(FREEHAND, [link]);
    createLink(checked, false);
    expect(readFileSync(link.dest, "utf8")).toBe(text);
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
      stdin: "ignore", env: { ...process.env, LOCALAPPDATA: join(home, "backups"), FREEHAND_HOME: "", PONEGLYPH_MACHINE_OVERLAY: join(home, "no-overlay.json") },
    });

  it.skipIf(process.platform === "win32")("FreeHand never migrates a command folder as a skill", () => {
    const home = mkdtempSync(join(tmpdir(), "freehand-commands-"));
    const config = join(home, ".freehand");
    mkdirSync(config);
    const commands = join(config, "commands");
    symlinkSync(join(ROOT, ".claude", "commands"), commands);
    const result = run("freehand", home, "--execute", "--force");
    expect(result.exitCode).not.toBe(0);
    expect(lstatSync(commands).isSymbolicLink()).toBe(true);
    expect(existsSync(join(config, "AGENTS.md"))).toBe(false);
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
    expect(readFileSync(join(config, "skills", "sync-poneglyph", "SKILL.md"), "utf8")).toContain("after /sync-poneglyph");
    // No overlay, no addon skills: skills.json is never created.
    expect(existsSync(join(config, "skills.json"))).toBe(false);
    const status = run("agy", home, "--status").stdout.toString();
    expect(status).not.toMatch(/^(missing|stale|local|conflict)\s/m);
  });

  it("agy: usageIndicators, notifications and the status line are set when absent; the user's other settings need --backup and stay, and the user's own value wins", () => {
    const home = mkdtempSync(join(tmpdir(), "sync-agy-settings-"));
    const file = join(home, ".gemini", "antigravity-cli", "settings.json");
    expect(run("agy", home, "--status").stdout.toString()).toMatch(/^missing\s+\S*settings\.json \(usageIndicators, notifications, statusLine\)$/m);
    mkdirSync(join(file, ".."), { recursive: true });
    writeFileSync(file, JSON.stringify({ colorScheme: "dark", statusLine: { enabled: true } }));
    const refused = run("agy", home, "--execute", "--force");
    expect(refused.exitCode).toBe(1);
    expect(refused.stderr.toString()).toContain(`Changing ${file} requires --backup`);
    expect(run("agy", home, "--execute", "--force", "--backup").exitCode).toBe(0);
    const statusLine = { type: "command", command: bunCommand(ROOT, ".claude/scripts/agy-statusline.ts"), enabled: true, stack_with_default: true };
    // `/statusline` leaves an entry with no command: nothing of his to keep.
    expect(JSON.parse(readFileSync(file, "utf8"))).toEqual({ colorScheme: "dark", statusLine, notifications: true, usageIndicators: ["context", "quota", "reset"] });
    expect(run("agy", home, "--status").stdout.toString()).toMatch(/^linked\s+\S*settings\.json/m);
    // Turned off, or with a command of his own, it stays as he left it.
    for (const his of [{ enabled: false }, { command: "~/mine.sh" }]) {
      writeFileSync(file, JSON.stringify({ usageIndicators: [], notifications: false, statusLine: his }));
      expect(run("agy", home, "--execute", "--force").exitCode).toBe(0);
      expect(JSON.parse(readFileSync(file, "utf8"))).toEqual({ usageIndicators: [], notifications: false, statusLine: his });
    }
    writeFileSync(file, JSON.stringify({ usageIndicators: [], notifications: false, statusLine: { enabled: false } }));
    const again = run("agy", home, "--execute", "--force");
    expect(again.exitCode).toBe(0);
    expect(again.stdout.toString()).toMatch(/^linked\s+\S*settings\.json \(usageIndicators, notifications, statusLine\)$/m);
    expect(JSON.parse(readFileSync(file, "utf8"))).toEqual({ usageIndicators: [], notifications: false, statusLine: { enabled: false } });
  });

  it("agy: a settings.json with comments stops the sync with a fix the user can apply, and is left untouched", () => {
    const home = mkdtempSync(join(tmpdir(), "sync-agy-jsonc-"));
    const file = join(home, ".gemini", "antigravity-cli", "settings.json");
    mkdirSync(join(file, ".."), { recursive: true });
    const jsonc = '{\n  // mine\n  "colorScheme": "dark",\n}\n';
    writeFileSync(file, jsonc);
    const failed = run("agy", home, "--execute", "--force", "--backup");
    expect(failed.exitCode).toBe(1);
    expect(failed.stderr.toString()).toContain(`${file} is not plain JSON`);
    expect(failed.stderr.toString()).toContain('"usageIndicators": ["context","quota","reset"]');
    expect(readFileSync(file, "utf8")).toBe(jsonc);
  });

  it.skipIf(process.platform === "win32")("freehand: installs into a fresh home without a backup", () => {
    const home = mkdtempSync(join(tmpdir(), "sync-freehand-"));
    const done = run("freehand", home, "--execute", "--force");
    expect(done.exitCode).toBe(0);
    const settings = JSON.parse(readFileSync(join(home, ".freehand", "config.json"), "utf8"));
    expect(settings.hooks.pre_bash).toHaveLength(1);
    expect(existsSync(join(home, ".freehand", "AGENTS.md"))).toBe(true);
    expect(existsSync(join(home, ".freehand", "commands", "sync-poneglyph.md"))).toBe(true);
    expect(lstatSync(join(home, ".freehand", "skills", "dev-workflow")).isSymbolicLink()).toBe(false);
    expect(run("freehand", home, "--status").stdout.toString()).not.toMatch(/^(missing|stale|local|conflict)\s/m);
  });

  it.skipIf(process.platform === "win32")("freehand: replaces an earlier folder link with a card, without touching the source", () => {
    const home = mkdtempSync(join(tmpdir(), "sync-freehand-card-"));
    const skills = join(home, ".freehand", "skills");
    mkdirSync(skills, { recursive: true });
    const source = join(ROOT, ".claude", "skills", "dev-workflow");
    const before = readFileSync(join(source, "SKILL.md"), "utf8");
    symlinkSync(source, join(skills, "dev-workflow"));
    expect(run("freehand", home, "--status").stdout.toString()).toMatch(/^stale\s+\S*dev-workflow[\\/]SKILL\.md$/m);
    const done = run("freehand", home, "--execute", "--force");
    expect(done.exitCode).toBe(0);
    expect(done.stdout.toString()).toContain("now installs as a generated card");
    expect(lstatSync(join(skills, "dev-workflow")).isSymbolicLink()).toBe(false);
    expect(readFileSync(join(skills, "dev-workflow", "SKILL.md"), "utf8")).toContain(`Read ${join(source, "SKILL.md")}`);
    expect(readFileSync(join(source, "SKILL.md"), "utf8")).toBe(before);
    // A card whose skill left the source is removed on the next run.
    mkdirSync(join(skills, "gone"));
    writeFileSync(join(skills, "gone", "SKILL.md"), "<!-- generated by sync-codex for FreeHand; edit the skill source -->\n");
    // So is a command whose source is gone, but never one the user wrote.
    const commands = join(home, ".freehand", "commands");
    writeFileSync(join(commands, "gone.md"), "<!-- generated by sync-codex for FreeHand; edit the shared command source -->\n");
    writeFileSync(join(commands, "mine.md"), "my own command\n");
    expect(run("freehand", home, "--status").stdout.toString()).toMatch(/^stale\s+\S*commands[\\/]gone\.md \(generated wrapper/m);
    expect(run("freehand", home, "--execute", "--force").exitCode).toBe(0);
    expect(existsSync(join(skills, "gone"))).toBe(false);
    expect(readdirSync(commands).sort()).toEqual(["mine.md", "sync-poneglyph.md"]);
  });

  it.skipIf(process.platform === "win32")("agy: --status reports the link of a skill removed from the source", () => {
    const home = mkdtempSync(join(tmpdir(), "agy-stale-link-"));
    const skills = join(home, ".gemini", "config", "skills");
    mkdirSync(skills, { recursive: true });
    symlinkSync(join(ROOT, ".claude", "skills", "gone"), join(skills, "gone"));
    expect(run("agy", home, "--status").stdout.toString()).toMatch(/^stale\s+\S*skills[\\/]gone \(skill removed from the source\)$/m);
  });

  it("agy: an older wrapper is regenerated, a hand-made one needs --backup, a stale one is reported", () => {
    const home = mkdtempSync(join(tmpdir(), "sync-agy-upgrade-"));
    expect(run("agy", home, "--execute", "--force").exitCode).toBe(0);
    const config = join(home, ".gemini", "config");
    const wrapper = hostLinks(AGY, ROOT, home).find((l) => l.dest.endsWith(join("sync-poneglyph", "SKILL.md")))!;
    writeFileSync(wrapper.dest, `${wrapper.content!}older line\n`);
    expect(linkStatus(wrapper)).toBe("stale");
    writeFileSync(wrapper.dest, "---\nname: sync-poneglyph\n---\nmine\n");
    expect(linkStatus(wrapper)).toBe("local");
    // A wrapper whose command no longer exists.
    mkdirSync(join(config, "skills", "gone"), { recursive: true });
    writeFileSync(join(config, "skills", "gone", "SKILL.md"), "<!-- generated by sync-codex; edit the shared command source -->\n");
    const status = run("agy", home, "--status");
    expect(status.exitCode).toBe(0);
    expect(status.stdout.toString()).toMatch(/^stale\s+\S*gone[\\/]SKILL\.md \(generated wrapper/m);
    expect(status.stdout.toString()).toMatch(/^local\s+\S*sync-poneglyph[\\/]SKILL\.md$/m);
  });

  it.skipIf(process.platform === "win32")("agy: never writes a wrapper through a linked skill folder", () => {
    const home = mkdtempSync(join(tmpdir(), "sync-agy-link-"));
    const outside = mkdtempSync(join(tmpdir(), "outside-"));
    mkdirSync(join(home, ".gemini", "config", "skills"), { recursive: true });
    symlinkSync(outside, join(home, ".gemini", "config", "skills", "sync-poneglyph"));
    expect(run("agy", home, "--status").stdout.toString()).toMatch(/^conflict\s+\S*sync-poneglyph[\\/]SKILL\.md$/m);
    const proc = run("agy", home, "--execute", "--force", "--backup");
    expect(proc.exitCode).toBe(1);
    expect(proc.stderr.toString()).toContain("is a link to another folder");
    expect(readdirSync(outside)).toEqual([]);
  });

  it("refuses to install without a terminal unless forced", () => {
    const home = mkdtempSync(join(tmpdir(), "sync-tty-"));
    const proc = run("agy", home, "--execute");
    expect(proc.exitCode).toBe(1);
    expect(existsSync(join(home, ".gemini"))).toBe(false);
  });
});
