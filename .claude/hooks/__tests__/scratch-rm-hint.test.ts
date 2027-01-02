import { afterEach, beforeEach, describe, expect, it, setDefaultTimeout } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { HINT, recursiveTargets, shouldHint } from "../scratch-rm-hint";
import { SPAWN_TEST_TIMEOUT_MS } from "./spawn-timeout";

setDefaultTimeout(SPAWN_TEST_TIMEOUT_MS);

let base: string;
let root: string;
let pad: string;
let repo: string;

beforeEach(() => {
  base = realpathSync.native(mkdtempSync(join(tmpdir(), "scratch-rm-hint-")));
  root = join(base, "claude");
  pad = join(root, "s", "1", "scratchpad");
  repo = join(base, "repo");
  mkdirSync(join(pad, "old"), { recursive: true });
  for (const folder of ["build", "src"]) mkdirSync(join(repo, folder), { recursive: true });
  writeFileSync(join(repo, ".gitignore"), "build/\n");
  spawnSync("git", ["init", "-q"], { cwd: repo });
});
afterEach(() => rmSync(base, { recursive: true, force: true }));

const hints = (command: string) => shouldHint(command, repo, root);

describe("scratch-rm-hint: speaks when the script would delete every target", () => {
  const commands: Array<[string, () => string]> = [
    ["a variable set in the command", () => `S=${pad}; rm -rf $S/old; mkdir -p $S/old`],
    ["the same one quoted", () => `S="${pad}"\nrm -rf "$S/old" 2>/dev/null`],
    ["braces", () => `S=${pad}; rm -rf \${S}/old "\${S:?}/b" 2>&1 | tail -1`],
    ["a variable built from another", () => `S=${pad}; T=$S/t; rm -r -f -- $T/a $S/old < /dev/null`],
    ["a literal path after a cd", () => `cd ${repo} && rm -rf ${pad}/old`],
    ["a target that is not there yet", () => `S=${pad}; if [ -d x ]; then rm -rf $S/new; fi`],
    ["ignored build output", () => "rm -rf build && ls"],
  ];
  for (const [name, command] of commands) it(name, () => expect(hints(command())).toBe(true));
});

describe("scratch-rm-hint: leaves the rest to the prompt", () => {
  const commands: Array<[string, () => string]> = [
    ["one target outside", () => `S=${pad}; rm -rf $S/old ${repo}/src`],
    ["a second rm outside", () => `S=${pad}; rm -rf $S/old; rm -rf src`],
    ["a folder of the repository", () => "rm -rf src"],
    ["a target outside that is not there", () => "rm -rf nothing"],
    ["the scratchpad itself", () => `rm -rf ${pad}`],
    ["an unset variable", () => "rm -rf $S/old"],
    ["a variable with two values", () => `S=${repo}; [ -d x ] || S=${pad}; rm -rf $S/old`],
    ["a loop variable", () => `S=${pad}; for S in a b; do rm -rf $S/old; done`],
    ["a substitution", () => `S=$(pwd); rm -rf $S/old`],
    ["a parent folder", () => `rm -rf ${pad}/old/../../x`],
    ["the home folder", () => "rm -rf ~/old"],
    ["a wildcard", () => `rm -rf ${pad}/*`],
    ["a relative path after a cd", () => `cd ${base} && rm -rf build`],
    ["no target", () => "rm -rf 2>/dev/null"],
    ["text in a heredoc", () => `cat > notes.md <<'E'\nrm -rf ${pad}/old\nE`],
    ["text in quotes", () => `echo "rm -rf ${pad}/old"`],
    ["an rm that is not recursive", () => `rm -f ${pad}/old`],
  ];
  for (const [name, command] of commands) it(name, () => expect(hints(command())).toBe(false));

  it("a worktree in the scratchpad, which the script refuses", () => {
    writeFileSync(join(pad, "old", ".git"), "gitdir: elsewhere\n");
    expect(hints(`rm -rf ${pad}/old`)).toBe(false);
  });
});

describe("scratch-rm-hint: as the host runs it", () => {
  const run = (stdin: string) => {
    const done = Bun.spawnSync([process.execPath, join(import.meta.dir, "..", "scratch-rm-hint.ts")], { stdin: Buffer.from(stdin), stdout: "pipe", stderr: "pipe" });
    return { code: done.exitCode, out: done.stdout.toString(), err: done.stderr.toString() };
  };
  const call = (command: string, tool_name = "Bash") => JSON.stringify({ hook_event_name: "PreToolUse", tool_name, cwd: repo, tool_input: { command } });

  it("blocks with the hint, which names no target", () => {
    expect(run(call("rm -rf build"))).toEqual({ code: 2, out: "", err: HINT + "\n" });
    expect(HINT).not.toContain("/private");
  });

  it("lets through what it does not judge, and a payload it cannot read", () => {
    for (const stdin of [call("rm -rf src"), call("rm -rf build", "Monitor"), "not json", ""]) {
      expect(run(stdin)).toEqual({ code: 0, out: "", err: "" });
    }
  });
});

it("reads the targets as the command names them", () => {
  expect(recursiveTargets("S=/a; rm -rf $S/b c")).toEqual(["/a/b", "c"]);
});
