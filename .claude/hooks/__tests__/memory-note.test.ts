import { afterEach, describe, expect, it } from "bun:test";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { slugOf } from "../../scripts/lib/memory-estate";
import { MEMORY_COMMAND, memoryNote, repoMemoryDir, takeMemoryNote } from "../lib/memory-note";
import { handleNativeHook } from "../native-hook";

const git = (cwd: string, ...args: string[]) =>
  spawnSync("git", ["-C", cwd, "-c", "user.name=t", "-c", "user.email=t@example.com", ...args], { encoding: "utf8" });

// Git names a folder by its long path; Windows' tmpdir() can be the 8.3 short one (RUNNER~1).
const gitTop = (cwd: string) => git(cwd, "rev-parse", "--show-toplevel").stdout.trim();

function estate(dir: string, line: string): void {
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "MEMORY.md"), `${line}\n`);
}

const saved = { config: process.env.CLAUDE_CONFIG_DIR, off: process.env.PONEGLYPH_MEMORY_NOTE, delegate: process.env.PONEGLYPH_DELEGATE };
afterEach(() => {
  for (const [key, value] of [["CLAUDE_CONFIG_DIR", saved.config], ["PONEGLYPH_MEMORY_NOTE", saved.off], ["PONEGLYPH_DELEGATE", saved.delegate]] as const) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

describe("repoMemoryDir", () => {
  it("gives a linked worktree the estate of its repository, as Claude does", () => {
    const repo = realpathSync(mkdtempSync(join(tmpdir(), "mem-repo-")));
    git(repo, "init", "-q");
    git(repo, "commit", "-q", "--allow-empty", "-m", "init");
    const tree = join(realpathSync(tmpdir()), `mem-tree-${process.pid}-${Date.now()}`);
    git(repo, "worktree", "add", "-q", tree);
    const config = mkdtempSync(join(tmpdir(), "mem-config-"));
    expect(repoMemoryDir(tree, config)).toBe(join(config, "projects", slugOf(gitTop(repo)), "memory"));
    expect(repoMemoryDir(repo, config)).toBe(repoMemoryDir(tree, config));
  });

  it("resolves a relative folder, and slugs every non-alphanumeric character as Claude does", () => {
    const dir = realpathSync(mkdtempSync(join(tmpdir(), "mem.rel_")));
    const prev = process.cwd();
    process.chdir(dir);
    try { expect(repoMemoryDir(".", "/cfg")).toBe(join("/cfg", "projects", dir.replace(/[^a-zA-Z0-9]/g, "-"), "memory")); }
    finally { process.chdir(prev); }
    expect(slugOf("/Users/me/caseria/.claude/worktrees/a_b")).toBe("-Users-me-caseria--claude-worktrees-a-b");
  });

  it("falls back to the folder itself outside git", () => {
    const dir = realpathSync(mkdtempSync(join(tmpdir(), "mem-plain-")));
    expect(repoMemoryDir(dir, "/cfg")).toBe(join("/cfg", "projects", slugOf(dir), "memory"));
  });
});

describe("memoryNote", () => {
  it("names the folder each index's links resolve in, repository first", () => {
    const root = mkdtempSync(join(tmpdir(), "mem-note-"));
    estate(join(root, "repo"), "- [A](a.md) — repo hook");
    estate(join(root, "global"), "- [G](g.md) — global hook");
    const note = memoryNote(join(root, "repo"), join(root, "global"));
    expect(note).toStartWith("<poneglyph-memory>");
    expect(note).toContain(`Repository memory (files in ${join(root, "repo")}):\n- [A](a.md) — repo hook`);
    expect(note).toContain(`Global memory, for every repository (files in ${join(root, "global")}):\n- [G](g.md) — global hook`);
    expect(note.indexOf("repo hook")).toBeLessThan(note.indexOf("global hook"));
  });

  it("with no index still says how to save, and carries whichever index exists", () => {
    const root = mkdtempSync(join(tmpdir(), "mem-none-"));
    const empty = memoryNote(join(root, "repo"), join(root, "global"));
    expect(empty).toContain(`bun "${MEMORY_COMMAND}" add`);
    expect(existsSync(MEMORY_COMMAND)).toBe(true);
    expect(empty).not.toContain("Repository memory");
    estate(join(root, "global"), "- [G](g.md) — only global");
    expect(memoryNote(join(root, "repo"), join(root, "global"))).toContain("only global");
  });
});

describe("memory-note.ts as a command", () => {
  it("prints the note for the folder it is given, for a host with no hook that can inject it", () => {
    const config = mkdtempSync(join(tmpdir(), "mem-cmd-"));
    const repo = realpathSync(mkdtempSync(join(tmpdir(), "mem-cmd-repo-")));
    estate(join(config, "projects", slugOf(repo), "memory"), "- [C](c.md) — command hook");
    const run = spawnSync("bun", [join(import.meta.dir, "..", "lib", "memory-note.ts"), repo], { encoding: "utf8", env: { ...process.env, CLAUDE_CONFIG_DIR: config } });
    expect(run.status).toBe(0);
    expect(run.stdout).toStartWith("<poneglyph-memory>");
    expect(run.stdout).toContain("- [C](c.md) — command hook");
    expect(run.stdout).toContain(`bun "${MEMORY_COMMAND}" add`);
  });
});

describe("takeMemoryNote", () => {
  it("delivers once per host and session, never to a delegate worker or when turned off", () => {
    delete process.env.PONEGLYPH_MEMORY_NOTE;
    delete process.env.PONEGLYPH_DELEGATE;
    const config = mkdtempSync(join(tmpdir(), "mem-cfg-"));
    process.env.CLAUDE_CONFIG_DIR = config;
    const cwd = realpathSync(mkdtempSync(join(tmpdir(), "mem-cwd-")));
    estate(join(config, "projects", slugOf(cwd), "memory"), "- [A](a.md) — once");
    const marks = mkdtempSync(join(tmpdir(), "mem-marks-"));
    expect(takeMemoryNote("codex", "s1", cwd, marks)).toContain("once");
    expect(takeMemoryNote("codex", "s1", cwd, marks)).toBeNull();
    expect(takeMemoryNote("grok", "s1", cwd, marks)).toContain("once");
    expect(takeMemoryNote("codex", null, cwd, marks)).toBeNull();
    process.env.PONEGLYPH_DELEGATE = "1";
    expect(takeMemoryNote("codex", "s2", cwd, marks)).toBeNull();
    delete process.env.PONEGLYPH_DELEGATE;
    process.env.PONEGLYPH_MEMORY_NOTE = "0";
    expect(takeMemoryNote("codex", "s3", cwd, marks)).toBeNull();
    delete process.env.PONEGLYPH_MEMORY_NOTE;
    // A marker folder that cannot be created costs the note, never the hook: a file sits where the folder goes.
    const blocked = join(marks, "codex-s1-file");
    writeFileSync(blocked, "");
    expect(takeMemoryNote("codex", "s4", cwd, join(blocked, "sub"))).toBeNull();
  });
});

describe("native hosts get the repository index on their first turn", () => {
  function setup() {
    delete process.env.PONEGLYPH_MEMORY_NOTE;
    delete process.env.PONEGLYPH_DELEGATE;
    const config = mkdtempSync(join(tmpdir(), "mem-host-cfg-"));
    process.env.CLAUDE_CONFIG_DIR = config;
    const cwd = realpathSync(mkdtempSync(join(tmpdir(), "mem-host-cwd-")));
    estate(join(config, "projects", slugOf(cwd), "memory"), "- [A](a.md) — host hook");
    return { cwd, session: `mem-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}` };
  }

  it("Codex: the first UserPromptSubmit, a $skill prompt included", async () => {
    const { cwd, session } = setup();
    const first = await handleNativeHook("codex", "UserPromptSubmit", { session_id: session, cwd, prompt: "$ideas ok" });
    expect(first?.hookSpecificOutput?.additionalContext).toContain("host hook");
    const second = await handleNativeHook("codex", "UserPromptSubmit", { session_id: session, cwd, prompt: "$ideas ok" });
    expect(second).toBeNull();
  });

  it("Grok: the first tool call that runs", async () => {
    const { cwd, session } = setup();
    const first = await handleNativeHook("grok", "PreToolUse", { sessionId: session, cwd, toolName: "read_file", toolInput: { path: "a.ts" } });
    expect(first?.hookSpecificOutput?.additionalContext).toContain("host hook");
    expect(await handleNativeHook("grok", "PreToolUse", { sessionId: session, cwd, toolName: "read_file", toolInput: { path: "a.ts" } })).toBeNull();
  });

  it("Antigravity: the first PreInvocation of a conversation", async () => {
    const { cwd, session } = setup();
    git(cwd, "init", "-q"); // agy's turn also runs the modified-file secret scan, which needs git
    estate(join(process.env.CLAUDE_CONFIG_DIR!, "projects", slugOf(gitTop(cwd)), "memory"), "- [A](a.md) — host hook");
    const first = await handleNativeHook("agy", "PreInvocation", { conversationId: session, cwd, lastUserInput: "hola" });
    expect(first?.injectSteps?.[0]?.systemMessage.systemMessage).toContain("host hook");
    const next = await handleNativeHook("agy", "PreInvocation", { conversationId: session, cwd, lastUserInput: "otra cosa" });
    expect(JSON.stringify(next ?? {})).not.toContain("host hook");
  });
});
