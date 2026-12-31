import { afterAll, beforeAll, describe, expect, it, setDefaultTimeout } from "bun:test";
import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import * as path from "node:path";
import { claudeLinks, classifySettingsValidation, formatSettingsValidationLine, generateRouterAgent, generateSettings, generateSpTwin, leftovers, mergeHookEvents, statusExitCode, stripFrontmatter } from "../sync-claude";
import { statusFromSyncOutput } from "../doctor";
import { SPAWN_TEST_TIMEOUT_MS } from "../../hooks/__tests__/spawn-timeout";

setDefaultTimeout(SPAWN_TEST_TIMEOUT_MS);

const REPO = path.resolve(import.meta.dir, "..", "..", "..");
const temp = () => realpathSync.native(mkdtempSync(path.join(tmpdir(), "sync-claude-")));

// Backups go under LOCALAPPDATA when it is set, so the user's own backup folder stays untouched.
const backups = temp();
const realAppData = process.env.LOCALAPPDATA;
beforeAll(() => { process.env.LOCALAPPDATA = backups; });
afterAll(() => {
  if (realAppData === undefined) delete process.env.LOCALAPPDATA;
  else process.env.LOCALAPPDATA = realAppData;
});
const savedCopies = () => {
  const root = path.join(backups, "Poneglyph", "installation-backups");
  return existsSync(root) ? readdirSync(root).flatMap((d) => readdirSync(path.join(root, d)).filter((f) => f !== "origin.json").map((f) => path.join(root, d, f))) : [];
};

/** A repo and a home of its own, with the given files (paths relative to each .claude/). */
function fixture(repoFiles: Record<string, string> = {}, homeFiles: Record<string, string> = {}) {
  const root = temp();
  const [repo, home] = [path.join(root, "repo"), path.join(root, "home")];
  for (const [base, files] of [[repo, repoFiles], [home, homeFiles]] as const) {
    mkdirSync(path.join(base, ".claude"), { recursive: true });
    for (const [file, text] of Object.entries(files)) {
      mkdirSync(path.dirname(path.join(base, ".claude", file)), { recursive: true });
      writeFileSync(path.join(base, ".claude", file), text);
    }
  }
  return { root, repo, home, installed: () => JSON.parse(readFileSync(path.join(home, ".claude", "settings.json"), "utf8")) };
}

function sync(home: string, ...args: string[]) {
  const run = Bun.spawnSync([process.execPath, path.join(import.meta.dir, "..", "sync-claude.ts"), ...args, "--no-validate"], {
    env: { ...process.env, HOME: home, USERPROFILE: home, CLAUDE_CONFIG_DIR: "" }, stdin: "ignore",
  });
  return { code: run.exitCode, out: run.stdout.toString() + run.stderr.toString() };
}

describe("the command, on a disposable home", () => {
  it("installs, reports itself complete, and shows a later change of the settings", () => {
    const { home } = fixture();
    expect(statusFromSyncOutput(sync(home, "--status").out, 2)).toBe("🔴");
    expect(sync(home, "--execute", "--force").code).toBe(2); // 2 = installed, acceptance not checked
    const done = sync(home, "--status");
    expect(done.out).toContain("🟢 settings.json: matches");
    expect(done.out).not.toMatch(/^(?:🔴|missing|stale|local|conflict)/m);
    expect(readFileSync(path.join(home, ".claude", "CLAUDE.md"), "utf8")).toBe(readFileSync(path.join(REPO, "CLAUDE.md"), "utf8"));
    expect(existsSync(path.join(home, ".claude", "agents", "prompt-router.md"))).toBe(true);
    writeFileSync(path.join(home, ".claude", "settings.json"), "{}");
    expect(sync(home, "--status").out).toContain("🟡 settings.json: differs");
  });

  it("without --backup, stops before touching a folder or a file of the user's", () => {
    for (const file of ["skills/mine/SKILL.md", "CLAUDE.md"]) {
      const { home } = fixture({}, { [file]: "mine" });
      const run = sync(home, "--execute", "--force");
      expect(run.code).toBe(1);
      expect(run.out).toContain("Add --backup");
      expect(readFileSync(path.join(home, ".claude", file), "utf8")).toBe("mine");
      expect(existsSync(path.join(home, ".claude", "settings.json"))).toBe(false);
    }
  });

  it("changes nothing when a generated file cannot be written", () => {
    const { home, installed } = fixture({}, { "agents/prompt-router.md": "my own agent", "settings.json": '{"model":"mine"}' });
    const run = sync(home, "--execute", "--force");
    expect(run.code).toBe(1);
    expect(run.out).toContain("Nothing was changed");
    expect(installed()).toEqual({ model: "mine" });
    expect(existsSync(path.join(home, ".claude", "skills"))).toBe(false);
  });

  it("shows a linked settings.json as broken, and saves the link before replacing it", () => {
    const { root, home } = fixture();
    const [target, file] = [path.join(root, "mine.json"), path.join(home, ".claude", "settings.json")];
    writeFileSync(target, "{}");
    symlinkSync(target, file);
    expect(statusFromSyncOutput(sync(home, "--status").out, 2)).toBe("🔴");
    expect(sync(home, "--execute", "--force").code).toBe(2);
    expect(lstatSync(file).isSymbolicLink()).toBe(false);
    expect(readFileSync(target, "utf8")).toBe("{}");
    expect(savedCopies().some((f) => lstatSync(f).isSymbolicLink() && realpathSync.native(f) === target)).toBe(true);
  });

  // The fake CLI is a shell script, which Windows does not run by name.
  it.skipIf(process.platform === "win32")("puts the previous settings back when claude doctor rejects the new ones", () => {
    const { root, home, installed } = fixture({}, { "settings.json": '{"model":"mine"}' });
    const bin = path.join(root, "bin");
    mkdirSync(bin);
    writeFileSync(path.join(bin, "claude"), '#!/bin/sh\nprintf "Invalid settings\\n- $HOME/.claude/settings.json > model: wrong\\n\\n"\n');
    chmodSync(path.join(bin, "claude"), 0o755);
    const run = Bun.spawnSync([process.execPath, path.join(import.meta.dir, "..", "sync-claude.ts"), "--execute", "--force"], {
      env: { ...process.env, HOME: home, CLAUDE_CONFIG_DIR: "", PATH: `${bin}${path.delimiter}${process.env.PATH}` }, stdin: "ignore",
    });
    expect(run.exitCode).toBe(1);
    expect(run.stdout.toString()).toContain("REJECTED");
    expect(installed()).toEqual({ model: "mine" });
  });

  it("with --backup, saves what was in the way", () => {
    const { home } = fixture({}, { "CLAUDE.md": "my doctrine", "settings.json": '{"model":"mine"}' });
    expect(sync(home, "--execute", "--backup", "--force").code).toBe(2);
    const saved = savedCopies().map((f) => readFileSync(f, "utf8"));
    expect(saved).toContain("my doctrine");
    expect(saved).toContain('{"model":"mine"}');
  });
});

describe("links", () => {
  const entries = (links: { dest: string; type: string }[], home: string) => links.map((l) => `${path.relative(path.join(home, ".claude"), l.dest).replaceAll("\\", "/")}:${l.type}`).sort();

  it("links folders whole, rules and docs entry by entry, and never the project-only rules, dotfiles, plans or agents", () => {
    const { repo, home } = fixture({ "skills/a/SKILL.md": "x", "plans/p.md": "x", "agents/a.md": "x", "rules/live.md": "x", "rules/paths/hooks.md": "x", "docs/d.md": "x", "docs/.DS_Store": "x" });
    expect(entries(claudeLinks(repo, home), home)).toEqual(["docs/d.md:file", "rules/live.md:file", "skills:directory"]);
  });

  it("finds the links of an earlier install, keeps live and foreign ones, and only reports plain files", () => {
    const { root, repo, home } = fixture({ "rules/live.md": "x", "rules/paths/hooks.md": "x", "evals/a.md": "x" }, { "rules/old-copy.md": "x", "docs/d.md": "x", "agents/prompt-router.md": "x", "settings.json": "{}", "loop.md": "x", "plans/mine.md": "x" });
    writeFileSync(path.join(root, "foreign.md"), "x");
    const link = (from: string, name: string) => symlinkSync(from, path.join(home, ".claude", name));
    const own = (name: string) => path.join(repo, ".claude", name);
    link(own("rules/live.md"), "rules/live.md");
    link(own("rules/retired.md"), "rules/retired.md"); // dangling
    link(own("rules/paths"), "rules/paths");
    link(path.join(root, "foreign.md"), "rules/foreign.md");
    link(own("agents/critic.md"), "agents/critic.md");
    link(own("workflows"), "workflows");
    link(own("evals"), "my-evals"); // the user's own link to something that still exists
    link(own("plans/templates"), "plans/templates");
    const found = leftovers(repo, home);
    const names = (list: string[]) => list.map((p) => path.relative(path.join(home, ".claude"), p).replaceAll("\\", "/")).sort();
    expect(names(found.remove)).toEqual(["agents/critic.md", "plans/templates", "rules/paths", "rules/retired.md", "workflows"]);
    expect(names(found.report)).toEqual(["docs/d.md", "loop.md", "rules/old-copy.md"]);
  });

  // Writing through a folder link would create the entry links inside the repo, over their own source.
  it("replaces a folder link into the repo and refuses one to another folder", () => {
    const { root, home } = fixture();
    const docs = path.join(home, ".claude", "docs");
    symlinkSync(path.join(REPO, ".claude", "docs"), docs, "junction");
    expect(sync(home, "--execute", "--force").code).toBe(2);
    expect(lstatSync(docs).isDirectory()).toBe(true);
    expect(lstatSync(path.join(REPO, ".claude", "docs", "harness-runtime.md")).isFile()).toBe(true);
    rmSync(docs, { recursive: true });
    mkdirSync(path.join(root, "mine"));
    symlinkSync(path.join(root, "mine"), docs, "junction");
    expect(sync(home, "--execute", "--force", "--backup").code).toBe(1);
    expect(readdirSync(path.join(root, "mine"))).toEqual([]);
  });
});

describe("style twin", () => {
  const style = "---\nname: Poneglyph\n# a comment\n---\n\n# Poneglyph\n\nLaw body here.\n";
  const file = "output-styles/poneglyph.md";

  it("is the body of the style, the same from CRLF (git on Windows) and LF", () => {
    expect(stripFrontmatter(style)).toBe("# Poneglyph\n\nLaw body here.\n");
    expect(stripFrontmatter(style.replace(/\n/g, "\r\n"))).toBe(stripFrontmatter(style));
    expect(stripFrontmatter("# Solo cuerpo\n")).toBe("# Solo cuerpo\n");
  });

  it("previews without writing, writes on execute, and errors without a style", () => {
    const { repo } = fixture({ [file]: style, "system-prompts/poneglyph-sp.md": "old\n" });
    const twin = path.join(repo, ".claude", "system-prompts", "poneglyph-sp.md");
    expect(generateSpTwin(repo, false).status).toBe("preview");
    expect(readFileSync(twin, "utf8")).toBe("old\n");
    expect(generateSpTwin(repo, true).status).toBe("written");
    expect(generateSpTwin(repo, false).status).toBe("up-to-date");
    writeFileSync(twin, readFileSync(twin, "utf8").replace(/\n/g, "\r\n"));
    expect(generateSpTwin(repo, false).status).toBe("up-to-date");
    expect(generateSpTwin(fixture().repo, false).status).toBe("error");
  });

  // A style edit shipped without its twin twice (PR #20, PR #39).
  // Codex and Grok read the twin, so a stale copy serves them the old doctrine.
  it("the committed twin matches the committed style", () => {
    expect(generateSpTwin(REPO, false).status).toBe("up-to-date");
  });
});

// Sample = real `claude doctor` output captured 2026-09-03 (2.1.259): attribution booleans made
// Claude Code drop the whole profile, and doctor exits 0 even then, so only the text counts.
describe("acceptance by claude doctor", () => {
  const DOCTOR_OUTPUT = [
    "Claude Code doctor",
    "",
    "Running: native (2.1.259)",
    "Search: OK (bundled)",
    "Managed settings (remote): checking… (fetch in progress; re-run in a moment)",
    "",
    "Invalid settings",
    "- C:\\Users\\Oriol\\.claude\\settings.json › attribution.commit: Expected string, but received boolean",
    "- C:\\Users\\Oriol\\.claude\\settings.json › attribution.pr: Expected string, but received boolean",
    "",
    "Remote Control",
    "Remote Control is disabled by your organization's policy.",
    "",
    "No installation issues found.",
  ].join("\n");
  const FILE = "c:/users/oriol/.claude/settings.json";

  it("rejects when the generated file is named, in any case, separator or line ending", () => {
    for (const output of [DOCTOR_OUTPUT, DOCTOR_OUTPUT.replace(/\n/g, "\r\n")]) {
      const verdict = classifySettingsValidation(output, 0, FILE);
      expect(verdict.ok).toBe(false);
      expect(verdict.problems).toHaveLength(2);
      expect(verdict.problems[0]).toStartWith("C:\\Users\\Oriol\\.claude\\settings.json › attribution.commit");
      expect(statusExitCode(verdict)).toBe(1);
      expect(statusFromSyncOutput(formatSettingsValidationLine(verdict), 1)).toBe("🔴");
    }
  });

  it("accepts a clean run and another file's problems", () => {
    for (const verdict of [classifySettingsValidation("Claude Code doctor\n", 0, FILE), classifySettingsValidation(DOCTOR_OUTPUT, 0, "D:\\repo\\.claude\\settings.json")]) {
      expect(statusExitCode(verdict)).toBe(0);
      expect(formatSettingsValidationLine(verdict)).toStartWith("🟢");
    }
  });

  it("a doctor that failed proves nothing: exit 2, yellow for the callers", () => {
    const verdict = classifySettingsValidation("unexpected CLI failure", 7, FILE);
    expect(statusExitCode(verdict)).toBe(2);
    expect(statusFromSyncOutput(`linked   x\n${formatSettingsValidationLine(verdict)}`, 2)).toBe("🟡");
  });
});

// The machine overlay used to REPLACE a whole hooks.<event> array, masking every
// base handler for that event (bash-output-shaper vanished on 2026-09-09). Now: union per
// event, base groups first, handlers de-duplicated by `command` (first occurrence wins).
const handler = (command: string, timeout = 10) => ({ type: "command", command, timeout });
const GATE = "bun $HOME/.claude/hooks/headless-model-gate.ts";
const SHAPER = "bun $HOME/.claude/hooks/bash-output-shaper.ts";
const FOREIGN = "powershell -File C:/vendor/hook.ps1";
const BASE_HOOKS = {
  PreToolUse: [{ matcher: "Bash", hooks: [handler(GATE, 5), handler(SHAPER, 5)] }],
  InstructionsLoaded: [{ hooks: [{ ...handler("bun $HOME/.claude/hooks/instructions-loaded.ts"), async: true }] }],
};
const OVERLAY_HOOKS = {
  PreToolUse: [
    { matcher: "Bash", hooks: [handler(GATE)] },
    { matcher: "*", hooks: [handler(FOREIGN)] },
  ],
  SubagentStart: [{ hooks: [handler(FOREIGN)] }],
};
const commands = (groups: unknown) =>
  (groups as Array<{ hooks: Array<{ command: string }> }>).flatMap((g) => g.hooks.map((h) => h.command));

describe("settings.json = base + machine overlay", () => {
  const write = (repo: string, name: string, value: unknown) => writeFileSync(path.join(repo, ".claude", `settings.${name}.json`), JSON.stringify(value));

  it("unites hooks per event, base first; the same matcher and command counts once", () => {
    const merged = mergeHookEvents(BASE_HOOKS, OVERLAY_HOOKS) as Record<string, any[]>;
    expect(commands(merged.PreToolUse)).toEqual([GATE, SHAPER, FOREIGN]);
    expect(merged.PreToolUse.map((g) => g.matcher)).toEqual(["Bash", "*"]);
    expect(merged.PreToolUse[0].hooks[0].timeout).toBe(5); // the base copy wins
    expect(merged.SubagentStart).toEqual(OVERLAY_HOOKS.SubagentStart);
    expect(merged.InstructionsLoaded).toEqual(BASE_HOOKS.InstructionsLoaded);
    expect(mergeHookEvents(BASE_HOOKS, undefined)).toEqual(BASE_HOOKS);
    // One script under two matchers is two hooks: de-duplicating on the command alone dropped one.
    const two = mergeHookEvents({ PreToolUse: [{ matcher: "Bash", hooks: [handler(GATE)] }] }, { PreToolUse: [{ matcher: "Write", hooks: [handler(GATE)] }] }) as Record<string, any[]>;
    expect(two.PreToolUse.map((g) => g.matcher)).toEqual(["Bash", "Write"]);
  });

  it("merges objects by key, replaces lists, and never drops a base ask or deny rule", () => {
    const { repo, home, installed } = fixture();
    write(repo, "global", { env: { SHARED: "kept" }, enabledPlugins: { pub: true }, permissions: { allow: ["Read"], ask: ["Bash(git push *)"], deny: ["Bash(rm -rf /)"] }, hooks: BASE_HOOKS });
    expect(generateSettings(repo, home, true).status).toBe("written");
    expect(installed().enabledPlugins).toEqual({ pub: true });
    write(repo, "machine", { env: { MACHINE: "kept" }, enabledPlugins: { priv: true }, permissions: { allow: ["Bash(bun *)"], ask: ["Bash(git push *)", "Bash(npm publish *)"], deny: ["Read(.env)"] }, hooks: OVERLAY_HOOKS });
    expect(generateSettings(repo, home, true).status).toBe("written");
    expect(generateSettings(repo, home, true).status).toBe("up-to-date");
    expect(installed().env).toEqual({ SHARED: "kept", MACHINE: "kept" });
    expect(installed().enabledPlugins).toEqual({ pub: true, priv: true });
    expect(installed().permissions).toEqual({ allow: ["Bash(bun *)"], ask: ["Bash(git push *)", "Bash(npm publish *)"], deny: ["Bash(rm -rf /)", "Read(.env)"] });
    expect(commands(installed().hooks.PreToolUse)).toEqual([GATE, SHAPER, FOREIGN]);
  });

  it("hands back the text it replaced, replaces an old link without writing through it, and errors on a broken source", () => {
    const { repo, home, installed } = fixture({ "settings.global.json": '{"model":"opus"}' }, { "settings.json": '{"mine":1}' });
    expect(generateSettings(repo, home, false).status).toBe("preview");
    expect(generateSettings(repo, home, true).previous).toBe('{"mine":1}');
    const file = path.join(home, ".claude", "settings.json");
    const target = path.join(repo, ".claude", "settings.json");
    writeFileSync(target, "{}");
    rmSync(file);
    symlinkSync(target, file);
    expect(generateSettings(repo, home, true).status).toBe("written");
    expect(lstatSync(file).isSymbolicLink()).toBe(false);
    expect(installed()).toEqual({ model: "opus" });
    expect(readFileSync(target, "utf8")).toBe("{}");
    writeFileSync(path.join(repo, ".claude", "settings.machine.json"), "{broken");
    expect(generateSettings(repo, home, true).status).toBe("error");
    expect(installed()).toEqual({ model: "opus" });
  });
});

describe("router agent", () => {
  const skill = (description: string) => `---\nname: alpha\ndescription: ${description}\n---\n`;
  const make = (homeFiles: Record<string, string> = {}) => {
    const f = fixture({ "hooks/router/prompt-router.md": "---\nname: prompt-router\nmodel: haiku\n---\n\nRoute it.\n" }, { "skills/alpha/SKILL.md": skill("does alpha"), ...homeFiles });
    return { ...f, dest: path.join(f.home, ".claude", "agents", "prompt-router.md") };
  };

  it("writes the source with the user-level catalog, and again when a description changes", async () => {
    const { repo, home, dest } = make();
    expect((await generateRouterAgent(repo, home, false)).status).toBe("preview");
    expect(existsSync(dest)).toBe(false);
    expect((await generateRouterAgent(repo, home, true)).status).toBe("written");
    const text = readFileSync(dest, "utf8");
    expect(text).toStartWith("---\nname: prompt-router\nmodel: haiku\n---\n\nRoute it.\n\nGlossary");
    expect(text).toContain("Catalog (name: description):\n- alpha: does alpha");
    expect((await generateRouterAgent(repo, home, true)).status).toBe("up-to-date");
    writeFileSync(path.join(home, ".claude", "skills", "alpha", "SKILL.md"), skill("changed"));
    expect((await generateRouterAgent(repo, home, true)).status).toBe("written"); // ours: no --backup needed
  });

  it("replaces a hand-made agent only with --backup, and saves it", async () => {
    const { repo, home, dest } = make({ "agents/prompt-router.md": "my own agent\n" });
    expect((await generateRouterAgent(repo, home, true)).status).toBe("error");
    expect(readFileSync(dest, "utf8")).toBe("my own agent\n");
    expect((await generateRouterAgent(repo, home, true, true)).status).toBe("written");
    expect(savedCopies().map((f) => readFileSync(f, "utf8"))).toContain("my own agent\n");
  });

  it("never writes through a link, of the file or of its folder", async () => {
    const file = make();
    mkdirSync(path.dirname(file.dest));
    writeFileSync(path.join(file.root, "real.md"), "keep");
    symlinkSync(path.join(file.root, "real.md"), file.dest);
    expect((await generateRouterAgent(file.repo, file.home, true, true)).status).toBe("error");
    expect(readFileSync(path.join(file.root, "real.md"), "utf8")).toBe("keep");
    const folder = make();
    mkdirSync(path.join(folder.root, "elsewhere"));
    symlinkSync(path.join(folder.root, "elsewhere"), path.dirname(folder.dest), "junction");
    expect((await generateRouterAgent(folder.repo, folder.home, true, true)).status).toBe("error");
    expect(readdirSync(path.join(folder.root, "elsewhere"))).toEqual([]);
  });
});

it("sync-grok installs over the Claude layer and is then complete", () => {
  const { home } = fixture({}, { "CLAUDE.md": "doctrine" });
  const grok = (...args: string[]) => Bun.spawnSync([process.execPath, path.join(import.meta.dir, "..", "sync-grok.ts"), "--home-dir", home, ...args], { stdin: "ignore" });
  expect(grok("--execute", "--force").exitCode).toBe(0);
  expect(existsSync(path.join(home, ".grok", "rules", "poneglyph-sp.md"))).toBe(true);
  const status = grok("--status");
  expect(statusFromSyncOutput(status.stdout.toString(), status.exitCode)).toBe("🟢");
});
