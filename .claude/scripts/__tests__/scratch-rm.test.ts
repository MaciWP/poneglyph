import { afterEach, beforeEach, describe, expect, it, spyOn } from "bun:test";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { judge, run } from "../scratch-rm";

let base: string; // stands for the world: `claude` is the temporary root, `repo` a repository
let typedBase: string; // the same folder as the system names it: a link on macOS, a short name on Windows
let root: string;
let pad: string;
let repo: string;
let mute: Array<{ mockRestore(): void }>;

const file = (path: string, text = "x") => {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
  return path;
};
const git = (cwd: string, ...args: string[]) => {
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith("GIT_")));
  const done = spawnSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd, env, encoding: "utf8" });
  if (done.status !== 0) throw new Error(done.stderr);
};
const refusal = (path: string, cwd = repo) => {
  const result = judge(path, cwd, root);
  return "refusal" in result ? result.refusal : null;
};

beforeEach(() => {
  typedBase = mkdtempSync(join(tmpdir(), "scratch-rm-"));
  base = realpathSync.native(typedBase);
  root = join(base, "claude");
  pad = join(root, "s", "1", "scratchpad");
  repo = join(base, "repo");
  mkdirSync(pad, { recursive: true });
  file(join(repo, ".gitignore"), "dist/\n__pycache__/\nnotes/\nnode_modules\n");
  git(repo, "init", "-q");
  mute = [spyOn(console, "log").mockImplementation(() => {}), spyOn(console, "error").mockImplementation(() => {})];
});
afterEach(() => {
  for (const spy of mute) spy.mockRestore();
  rmSync(base, { recursive: true, force: true });
});

describe("scratch-rm: the scratchpad", () => {
  it("deletes folders, files and clones below it", () => {
    file(join(pad, "a", "b", "c.txt"));
    file(join(pad, "one.txt"));
    mkdirSync(join(pad, "clone", ".git"), { recursive: true });
    expect(run([join(pad, "a"), join(pad, "one.txt"), join(pad, "clone/")], repo, root)).toBe(0);
    expect(["a", "one.txt", "clone"].some((name) => existsSync(join(pad, name)))).toBe(false);
    expect(existsSync(pad)).toBe(true);
  });

  it("accepts a relative path, one that is not there, and a path inside another it deletes", () => {
    file(join(pad, "a", "f"));
    expect(run(["a", "a/f", "missing", "no/parent"], pad, root)).toBe(0);
    expect(existsSync(join(pad, "a"))).toBe(false);
  });

  it("refuses the scratchpad itself and everything beside it", () => {
    file(join(root, "s", "1", "tasks", "out"));
    file(join(root, "s", "1", "other", "x"));
    file(join(base, "cc-socks", "x"));
    for (const path of [pad, `${pad}/`, `${pad}/.`, join(root, "s"), join(root, "s", "1"), join(root, "s", "1", "tasks", "out"), join(root, "s", "1", "other", "x"), root, join(base, "cc-socks"), "/", base]) {
      expect([path, refusal(path)]).toEqual([path, expect.any(String)]);
    }
  });

  it("refuses a scratchpad of another root, or with no known root", () => {
    const fake = file(join(base, "elsewhere", "s", "1", "scratchpad", "x"));
    expect(refusal(fake)).toBeString();
    expect(refusal(file(join(base, "elsewhere", "scratchpad", "x")))).toBeString();
    file(join(pad, "x"));
    expect("refusal" in judge(join(pad, "x"), repo, null)).toBe(true);
  });

  it("deletes a link and never what it points to, with or without the trailing slash", () => {
    const canary = file(join(base, "outside", "canary"));
    for (const typed of ["link", "link/"]) {
      symlinkSync(join(base, "outside"), join(pad, "link"));
      expect(run([typed], pad, root)).toBe(0);
      expect(existsSync(join(pad, "link"))).toBe(false);
    }
    mkdirSync(join(pad, "tree"));
    symlinkSync(join(base, "outside"), join(pad, "tree", "link"));
    expect(run(["tree"], pad, root)).toBe(0);
    expect(existsSync(canary)).toBe(true);
  });

  it("refuses a path that leaves through a link", () => {
    file(join(base, "outside", "canary"));
    symlinkSync(join(base, "outside"), join(pad, "link"));
    expect(refusal(join(pad, "link", "canary"))).toBeString();
  });

  it("refuses a Git worktree, which may hold uncommitted work", () => {
    file(join(pad, "tree", ".git"), "gitdir: /x");
    expect(refusal(join(pad, "tree"))).toContain("worktree");
    file(join(pad, "parent", "deep", "tree", ".git"), "gitdir: /x");
    expect(refusal(join(pad, "parent"))).toContain("worktree");
  });
});

describe("scratch-rm: arguments", () => {
  it.each(["", " ", "-rf", "--force"])("refuses %j", (typed) => {
    expect(refusal(typed, pad)).toBeString();
  });

  it("refuses `..`, even when it ends inside", () => {
    file(join(pad, "a", "f"));
    file(join(pad, "b", "f"));
    expect(refusal(`${pad}/a/../b`)).toContain("..");
  });

  it("deletes nothing when one path is refused", () => {
    file(join(pad, "good", "f"));
    const bad = file(join(repo, "src", "f"));
    expect(run([join(pad, "good"), bad], repo, root)).toBe(1);
    expect(existsSync(join(pad, "good", "f"))).toBe(true);
    expect(existsSync(bad)).toBe(true);
    expect(run([], repo, root)).toBe(1);
  });
});

describe("scratch-rm: build output", () => {
  const settings = (name: string, text: string) => file(join(repo, ".claude", name), text);

  it("deletes what Git ignores, at any depth", () => {
    file(join(repo, "dist", "f"));
    file(join(repo, "pkg", "__pycache__", "f"));
    settings("settings.json", JSON.stringify({ permissions: { deny: ["Read(./.env)", "Bash(git push *)"] } }));
    expect(run(["dist/", join(repo, "pkg", "__pycache__")], repo, root)).toBe(0);
    expect(existsSync(join(repo, "dist")) || existsSync(join(repo, "pkg", "__pycache__"))).toBe(false);
  });

  it("knows the repository by another spelling of its path", () => {
    file(join(repo, "dist", "f"));
    expect(refusal("dist", join(typedBase, "repo"))).toBeNull();
    expect(refusal(join(typedBase, "repo", "dist"))).toBeNull();
  });

  it("refuses an ignored folder that is not known build output, and one Git does not ignore", () => {
    file(join(repo, "notes", "f"));
    file(join(repo, "build", "f"));
    expect(refusal("notes")).toContain("known build output");
    expect(refusal("build")).toContain("does not ignore");
  });

  it("refuses an ignored folder with a tracked file", () => {
    file(join(repo, "dist", "f"));
    git(repo, "add", "-f", "dist/f");
    expect(refusal("dist")).toContain("tracked");
  });

  it("refuses one tracked with other letter case, the same folder on macOS and Windows", () => {
    file(join(repo, "Dist", "f"));
    git(repo, "add", "-f", "Dist/f");
    mkdirSync(join(repo, "dist"), { recursive: true });
    expect(refusal("dist")).toContain("tracked");
  });

  it("refuses one that holds a repository", () => {
    file(join(repo, "dist", "f"));
    git(join(repo, "dist"), "init", "-q");
    expect(refusal("dist")).toContain("Git repository");
    file(join(repo, "node_modules", "a", "tree", ".git"), "gitdir: /x");
    expect(refusal("node_modules")).toContain("Git repository");
  });

  it("refuses another repository's, a nested one's, and any outside a repository", () => {
    for (const other of [join(base, "other"), join(repo, "nested")]) {
      file(join(other, ".gitignore"), "dist/\n");
      file(join(other, "dist", "f"));
      git(other, "init", "-q");
      expect(refusal(join(other, "dist"))).toContain("current repository");
    }
    file(join(base, "plain", "dist", "f"));
    expect(refusal("dist", join(base, "plain"))).toContain("current repository");
  });

  it.each([
    ["settings.json", '{"permissions":{"deny":["Bash(rm -rf *)"]}}'],
    ["settings.local.json", '{"permissions":{"deny":["Bash(rm *)"]}}'],
    ["settings.json", '{"permissions":{"deny":["Bash"]}}'],
    ["settings.json", '{"permissions":{"deny":["PowerShell(Remove-Item *)"]}}'],
    ["settings.json", "{ not json"],
  ])("refuses in a repository whose %s is %s, but not in the scratchpad", (name, text) => {
    file(join(repo, "dist", "f"));
    file(join(pad, "x"));
    settings(name, text);
    expect(refusal("dist")).toContain(name);
    expect(refusal(join(pad, "x"))).toBeNull();
  });

  it("reads the main checkout's local settings from a worktree", () => {
    git(repo, "add", ".gitignore");
    git(repo, "commit", "-qm", "x", "--no-gpg-sign");
    const tree = join(base, "tree");
    git(repo, "worktree", "add", "-q", tree);
    file(join(tree, "dist", "f"));
    expect(refusal("dist", tree)).toBeNull();
    settings("settings.local.json", '{"permissions":{"deny":["Bash(rm -rf *)"]}}');
    expect(refusal("dist", tree)).toContain("settings.local.json");
  });
});
