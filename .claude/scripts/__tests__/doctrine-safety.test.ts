import { describe, expect, it } from "bun:test";
import { readFileSync, readdirSync } from "node:fs";
import { join, relative, resolve } from "node:path";

// A skill is instructions the model
// executes. Two classes of instruction must never appear unconditionally in one, because
// CLAUDE.md gates them on a this-turn user decision: launching agents, and mutating git.
// Checked as a class so the next skill cannot reintroduce it.
const root = resolve(import.meta.dir, "..", "..", "..");
const skillsRoot = join(root, ".claude", "skills");

const GATE = /approval|approve|authori[sz]|permission|ask(ed)? (the user|first|Oriol)|this[- ]turn|gate|consent|CLAUDE\.md/i;
// "You MUST use the Agent tool", "MANDATORY ... Agent tool", "you must spawn".
const SPAWN = /\bMUST use the Agent tool\b|\bMANDATORY[^.\n]{0,40}\bAgent tool\b|\byou must (dispatch|spawn|launch)\b/i;
// A numbered or bulleted STEP that mutates git. Table rows are excluded: they describe
// commits, they do not order one.
const GIT_STEP = /^\s*(?:[-*]|\d+\.)\s*(?:Commit|Create a (?:feature )?branch|Create PR|Open a PR|Squash|Push)\b/i;

function markdownFiles(dir: string): string[] {
  const out: string[] = [];
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) { if (e.name !== "__tests__") out.push(...markdownFiles(p)); }
    else if (e.name.endsWith(".md")) out.push(p);
  }
  return out;
}

function offenders(re: RegExp): string[] {
  const hits: string[] = [];
  for (const file of markdownFiles(skillsRoot)) {
    const lines = readFileSync(file, "utf8").replace(/\r\n/g, "\n").split("\n");
    lines.forEach((line, i) => {
      if (!re.test(line)) return;
      // The gate may be named in the surrounding paragraph, not on the same line.
      const near = lines.slice(Math.max(0, i - 6), i + 7).join(" ");
      if (GATE.test(near)) return;
      hits.push(`${relative(root, file).replace(/\\/g, "/")}:${i + 1}  ${line.trim().slice(0, 90)}`);
    });
  }
  return hits;
}

describe("skills never order a gated action unconditionally", () => {
  it("finds the skill catalog", () => {
    expect(markdownFiles(skillsRoot).length).toBeGreaterThan(20);
  });

  it("no skill commands an Agent dispatch without naming the approval gate", () => {
    expect(offenders(SPAWN)).toEqual([]);
  });

  it("no skill lists a git mutation as a plain step without naming authorization", () => {
    expect(offenders(GIT_STEP)).toEqual([]);
  });
});

// `docs/harness-runtime.md` requires quoted paths; the
// generated hook commands interpolate $HOME unquoted, so a home directory with a space
// splits into two arguments and every hook silently stops running.
describe("hook commands quote their interpolated paths", () => {
  const settings = readFileSync(join(root, ".claude", "settings.global.json"), "utf8");

  it("finds hook commands", () => {
    expect(settings).toContain("$HOME");
  });

  it("never leaves $HOME unquoted in a command", () => {
    const bad = [...settings.matchAll(/"command":\s*"([^"]*\$HOME[^"]*)"/g)]
      .map((m) => m[1])
      .filter((cmd) => !/"\$HOME[^"]*"|'\$HOME[^']*'/.test(cmd.replace(/\\"/g, '"')));
    expect(bad).toEqual([]);
  });
});

// Opus 5.5 playbook, 2026-09-23: "Keep permission prompts on for destructive commands too".
// An explicit ask rule prompts in every mode, auto and bypassPermissions included; the
// doctrine alone does not. Allow rules never cancel it, so the broad "Bash" allow is safe.
// 2026-09-26, Oriol: remote git is gated by the remote-git-gate hook, which lets it through when he
// asked this turn. An ask rule would prompt even then, so no remote command may sit in `ask`.
// 2026-12-31, Oriol: of local git, only what can lose a lot at once prompts (about 10 a month);
// reverting files (`restore`, `checkout --`, over 50 a month) stays free.
describe("recursive deletes and the worst local git losses always prompt; other git does not", () => {
  const settings = JSON.parse(readFileSync(join(root, ".claude", "settings.global.json"), "utf8"));
  const ask: string[] = settings.permissions.ask;
  // The documented prefix contract (code.claude.com/docs/en/permissions): "Tool(x *)" matches
  // "x" and "x ..."; a rule without a trailing " *" matches the exact command only.
  const prompts = (shell: string, cmd: string) =>
    ask.some((rule) => {
      const m = rule.match(/^(\w+)\((.*)\)$/);
      if (!m || m[1] !== shell) return false;
      const prefix = m[2].endsWith(" *") ? m[2].slice(0, -2) : null;
      return prefix === null ? cmd === m[2] : cmd === prefix || cmd.startsWith(`${prefix} `);
    });
  const GIT = ["git reset --soft HEAD~1", "git branch -D x", "git stash", "git stash pop", "git worktree remove w", "git checkout -- f", "git checkout .", "git restore f", "git merge b", "git rebase main", "git push", "git push origin b", "gh pr create", "gh pr merge 39"];

  it.each(["rm -r d", "rm -rf d", "rm -fr d", "rm -R d", "rm -Rf d", "rm -fR d", "rm -rfv d", "rm --recursive d"])("asks before %s in Bash", (cmd) => {
    expect(prompts("Bash", cmd)).toBe(true);
  });

  it("asks before a delete in PowerShell", () => {
    expect(prompts("PowerShell", "Remove-Item -Recurse d")).toBe(true);
  });

  it.each(["git reset --hard", "git reset --hard HEAD~1", "git clean -fd", "git stash drop", "git stash clear"])("asks before %s in either shell", (cmd) => {
    for (const shell of ["Bash", "PowerShell"]) expect(prompts(shell, cmd)).toBe(true);
  });

  it.each(GIT)("never prompts for %s in either shell", (cmd) => {
    for (const shell of ["Bash", "PowerShell"]) expect(prompts(shell, cmd)).toBe(false);
  });

  it("registers the remote gate for every tool that runs a command", () => {
    const entries = settings.hooks.PreToolUse.filter((e: { hooks: Array<{ command: string }> }) =>
      e.hooks.some((h) => h.command.includes("remote-git-gate.ts")),
    );
    const [entry] = entries;
    expect(entries.map((e: { matcher: string }) => e.matcher.split("|").sort())).toEqual([
      ["Bash", "Monitor", "PowerShell"],
    ]);
    expect(entry.hooks[0].onFailure).toBe("block");
    // A hook that times out does not block, so the timeout must leave room for the gate's own
    // 10 s deadline, which fails closed.
    const hook = entry?.hooks.find((h: { command: string }) => h.command.includes("remote-git-gate.ts"));
    expect(hook?.timeout).toBeGreaterThan(10);
  });
});
