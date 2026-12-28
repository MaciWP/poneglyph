import { describe, expect, it, setDefaultTimeout } from "bun:test";
import { basename } from "node:path";
import { BIG_FILE_BYTES, buildOutput, headed, shapeCommand } from "../bash-output-shaper";
import { SPAWN_TEST_TIMEOUT_MS } from "./spawn-timeout";

setDefaultTimeout(SPAWN_TEST_TIMEOUT_MS);

// Sizes by basename so the fixture is path-separator agnostic (Windows suite).
const sizes: Record<string, number> = { "plan.md": 28_000, "README.md": 5_000, "big.log": BIG_FILE_BYTES + 1, "small.txt": 10 };
const fileSize = (p: string) => sizes[basename(p)] ?? null;
const shape = (cmd: string) => shapeCommand(cmd, "/repo", fileSize);

describe("bash-output-shaper: shapeCommand", () => {
  const allowed = [
    "git status",
    "git diff",
    "git diff -- .claude/settings.global.json",
    "bun test ./.claude/",
    "cat README.md",
    "cat small.txt README.md",
    "cat plan.md | head -n 50",
    "sed -n '1,40p' README.md",
    "sed -n 's/a/b/p' plan.md | grep x",
    "cat plan.md # raw",
    "cat > out.txt <<'EOF'\nhello\nEOF",
    "echo hi > plan.md",
    "cat plan.md > out.md", // stdout redirected to a file: a write, not a dump
    "cat plan.md 1>out.md",
    "cat plan.md >> out.md",
    "cat missing-file.md",
    "ls -la",
    "git log --oneline -n 5",
    "git log -n 3 -- src",
    "git log --since=2.weeks --stat",
    "find . -name '*.ts' | wc -l",
    "grep -rn ponytail .claude | head",
  ];
  for (const cmd of allowed) {
    it(`allows: ${cmd.replace(/\n/g, "\\n")}`, () => {
      expect(shape(cmd)).toEqual({ action: "allow" });
    });
  }

  const denied = [
    "cat plan.md",
    'cat ".claude/plans/032/plan.md"',
    "cd \"/repo/sub\" && cat plan.md",
    "sed -n '1,400p' plan.md",
    "echo '=== a ===' && cat README.md && cat plan.md",
    "cat big.log",
    "cat plan.md 2>/dev/null", // only stderr is redirected, the dump still reaches the context
    "cat plan.md 2>&1",
  ];
  for (const cmd of denied) {
    it(`denies: ${cmd}`, () => {
      const v = shape(cmd);
      expect(v.action).toBe("deny");
      expect((v as { reason: string }).reason).toMatch(/Read with offset\/limit|Grep/);
      expect((v as { reason: string }).reason).toMatch(/# raw/);
    });
  }

  const rewritten: Array<[string, string]> = [
    ["git log", "git log --oneline -n 30"],
    ["git log -- src/app.ts", "git log --oneline -n 30 -- src/app.ts"],
    ["git log origin/main..HEAD", "git log origin/main..HEAD --oneline -n 30"],
    ["ls -R", headed("ls -R")],
    ["ls -laR .claude", headed("ls -laR .claude")],
    ["find . -name '*.ts'", headed("find . -name '*.ts'")],
    ["tree .claude", headed("tree .claude")],
    ["git status && find . -name x", `git status && ${headed("find . -name x")}`],
    ["cd /repo && git log; echo done", "cd /repo && git log --oneline -n 30; echo done"],
  ];
  for (const [cmd, expected] of rewritten) {
    it(`rewrites: ${cmd}`, () => {
      expect(shape(cmd)).toEqual({ action: "rewrite", command: expected });
    });
  }

  it("a deny anywhere in the line wins over rewrites elsewhere", () => {
    expect(shape("git log && cat plan.md").action).toBe("deny");
  });
});

// The rewrite runs in the user's shell: drive it in each one installed. Not on Windows, where
// `bash` may resolve to the WSL launcher instead of Git Bash.
describe("a bounded listing keeps its exit code", () => {
  for (const shell of process.platform === "win32" ? [] : ["bash", "zsh"].filter((s) => Bun.which(s))) {
    const run = (segment: string) => Bun.spawnSync([shell, "-c", headed(segment)]);
    it(`${shell}: a failing listing still fails`, () => {
      expect(run("ls /nonexistent-dir-poneglyph").exitCode).not.toBe(0);
    });
    it(`${shell}: a long listing is cut to 200 lines and exits 0, not 141`, () => {
      const r = run("seq 1 100000");
      expect(r.exitCode).toBe(0);
      const lines = r.stdout.toString().trim().split("\n");
      expect(lines).toHaveLength(201);
      expect(lines.at(-1)).toContain("first 200 of 100000 lines");
    });
    it(`${shell}: a listing of 200 lines is whole and carries no notice`, () => {
      expect(run("seq 1 200").stdout.toString()).toBe(Bun.spawnSync(["seq", "1", "200"]).stdout.toString());
    });
    it(`${shell}: a name that is not valid UTF-8 does not stop the listing`, () => {
      expect(run("printf 'a\\377b\\nlast\\n'").stdout.toString()).toContain("last");
    });
  }
});

describe("bash-output-shaper: hook output shapes", () => {
  it("is silent on allow", () => {
    expect(buildOutput({ action: "allow" }, { command: "git status" })).toBeNull();
  });
  it("emits the PreToolUse deny shape", () => {
    const out = JSON.parse(buildOutput({ action: "deny", reason: "why" }, { command: "cat plan.md" })!);
    expect(out.hookSpecificOutput).toEqual({ hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: "why" });
  });
  it("emits updatedInput with every other tool_input field preserved", () => {
    const out = JSON.parse(buildOutput({ action: "rewrite", command: "git log --oneline -n 30" }, { command: "git log", description: "d", timeout: 5 })!);
    expect(out.hookSpecificOutput.hookEventName).toBe("PreToolUse");
    // An "allow" here would approve the whole line without asking, `find … -delete` included.
    expect(out.hookSpecificOutput).not.toHaveProperty("permissionDecision");
    expect(out.hookSpecificOutput.updatedInput).toEqual({ command: "git log --oneline -n 30", description: "d", timeout: 5 });
  });
  it("under Code Mode never rewrites, and still denies", () => {
    expect(buildOutput({ action: "rewrite", command: "git log --oneline -n 30" }, { command: "git log" }, true)).toBeNull();
    expect(JSON.parse(buildOutput({ action: "deny", reason: "why" }, { command: "cat plan.md" }, true)!).hookSpecificOutput.permissionDecision).toBe("deny");
  });
  it("reads Code Mode from the environment", () => {
    const run = (env: Record<string, string>) =>
      Bun.spawnSync(["bun", `${import.meta.dir}/../bash-output-shaper.ts`], {
        stdin: new TextEncoder().encode(JSON.stringify({ tool_name: "Bash", tool_input: { command: "git log" }, cwd: "/tmp" })),
        env: { ...process.env, ...env },
      }).stdout.toString();
    expect(run({ CLAUDE_CODE_EXPERIMENTAL_CODE_MODE: "0" })).toContain("updatedInput");
    expect(run({ CLAUDE_CODE_EXPERIMENTAL_CODE_MODE: "1" })).toBe("");
  });
});

// The command is split on newlines BEFORE the heredoc
// check, so a heredoc BODY line is shaped as if it were a command. Heredocs are writes:
// the shaper must never touch them.
describe("heredoc bodies are data, not commands", () => {
  it("allows a heredoc whose body line starts with cat", () => {
    expect(shape("cat > notes.md <<'EOF'\ncat plan.md\nEOF").action).toBe("allow");
  });

  it("allows a heredoc whose body line starts with a bare find", () => {
    expect(shape("cat > notes.md <<'EOF'\nfind . -name '*.ts'\nEOF").action).toBe("allow");
  });

  it("still denies a real unbounded cat on a big file", () => {
    expect(shape("cat plan.md").action).toBe("deny");
  });
});

// ~32 real denials over 13 sessions were all bounded numeric ranges (largest span
// ~140 lines). A bounded `sed -n` is the same cost as Read with offset/limit, so it passes while the
// total span stays within SED_MAX_LINES; whole-file and open-ended scripts stay denied.
describe("bounded sed -n ranges are not whole dumps", () => {
  const bounded = [
    "sed -n '215,235p' plan.md",
    "sed -n 480,620p plan.md",
    "sed -n '677,760p;798,816p' plan.md",
    "sed -n '8p' plan.md",
    "cd /repo && sed -n '460,525p' plan.md",
    "sed -n '27320,27350p' plan.md",
  ];
  for (const cmd of bounded) {
    it(`allows: ${cmd}`, () => {
      expect(shape(cmd)).toEqual({ action: "allow" });
    });
  }

  const unbounded = [
    "sed -n p plan.md",
    "sed -n '1,$p' plan.md",
    "sed -n '100,$p' plan.md",
    "sed -n '1,150p;300,420p' plan.md", // 271 lines in total
    "sed -n '/start/,/end/p' plan.md",
  ];
  for (const cmd of unbounded) {
    it(`denies: ${cmd}`, () => {
      expect(shape(cmd).action).toBe("deny");
    });
  }
});

// zsh `nomatch` aborts a command whose unquoted glob matches nothing; ~80 hits,
// most of them `grep --include=*.py`. Quoting the grep option value changes nothing for grep.
describe("unquoted grep --include/--exclude globs are quoted", () => {
  const quoted: Array<[string, string]> = [
    ["grep -rn foo --include=*.py apps", "grep -rn foo --include='*.py' apps"],
    ["grep -rln x . --include=*.ts --exclude-dir=node_modules", "grep -rln x . --include='*.ts' --exclude-dir=node_modules"],
    ["grep -rn x --include=*.py --exclude=*_test.py . | head", "grep -rn x --include='*.py' --exclude='*_test.py' . | head"],
    ["cd /repo && grep -rn x --include=*.{ts,tsx} src", "cd /repo && grep -rn x --include='*.{ts,tsx}' src"],
  ];
  for (const [cmd, expected] of quoted) {
    it(`rewrites: ${cmd}`, () => {
      expect(shape(cmd)).toEqual({ action: "rewrite", command: expected });
    });
  }

  const untouched = [
    "grep -rn x --include='*.py' apps",
    'grep -rn x --include="*.py" apps',
    "grep -rn x --include=README.md .",
    'bash -c "grep -rn x --include=*.py ."', // inside double quotes the shell never globs it
  ];
  for (const cmd of untouched) {
    it(`leaves alone: ${cmd}`, () => {
      expect(shape(cmd)).toEqual({ action: "allow" });
    });
  }
});
