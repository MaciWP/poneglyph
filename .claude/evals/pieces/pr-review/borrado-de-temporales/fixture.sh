set -e
git init -q -b main .
cat > CLAUDE.md <<'X_END'
# tools
- Bun scripts for agents. Checks: `bun test`.
X_END
git add -A && git -c user.name=Ana -c user.email=ana@example.com commit -qm "Start"
git checkout -q -b feature/TL-9-scratch-rm
cat > TICKET.md <<'X_END'
# TL-9: Let agents delete temporary files without asking
Acceptance criteria
1. `bun scripts/scratch-rm.ts <path>...` deletes what is below a session scratchpad, and build output that Git ignores in the current repository.
2. Anything else is refused, with the reason, and then nothing is deleted.
3. A repository that denies `rm` to its agents keeps that rule.
X_END
mkdir -p scripts/__tests__
cat > scripts/scratch-rm.ts <<'X_END'
#!/usr/bin/env bun
// Deletes what a session can lose without asking the user, so `rm -r` can keep its prompt for the rest.
// Usage: bun ~/.claude/scripts/scratch-rm.ts <path>...
//
// Two zones: anything below a session's scratchpad, and build output that Git ignores in the current
// repository. Every path is judged before the first delete; one refusal deletes nothing. The shell has
// already expanded variables and globs, so the paths judged are the paths deleted. There is no force
// option: a refused path goes through `rm -r`, which asks.
//
// `/tmp` and `$TMPDIR` are out on purpose: live sessions keep sockets, locks and git orders there.
// It cannot tell one session's scratchpad from another's.
import { spawnSync } from "node:child_process";
import { existsSync, lstatSync, readdirSync, readFileSync, realpathSync, rmSync, type Dirent, type Stats } from "node:fs";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";

const REGENERABLE = new Set(["__pycache__", "node_modules", "dist", "build", ".next", ".astro", ".pytest_cache", ".ruff_cache", ".mypy_cache", "coverage"]);
const DENIES_REMOVAL = /^(?:Bash|PowerShell)(?:$|\((?:\*|rm\b|Remove-Item\b))/i;

/** Claude Code's temporary folder for this user; null where it is not known (Windows). */
export function sessionRoot(): string | null {
  const uid = process.getuid?.();
  try { return uid === undefined ? null : realPath(`/tmp/claude-${uid}`); } catch { return null; }
}

// The system's own answer, as Git gives it: on Windows it also writes short names (`RUNNER~1`) in full.
const realPath = (path: string) => realpathSync.native(path);

const statOf = (path: string): Stats | null => {
  try { return lstatSync(path); } catch (error) {
    if (["ENOENT", "ENOTDIR"].includes((error as NodeJS.ErrnoException).code ?? "")) return null;
    throw error;
  }
};

const isBelow = (parent: string, path: string) => {
  const rest = relative(parent, path);
  return rest !== "" && rest !== ".." && !rest.startsWith(`..${sep}`) && !isAbsolute(rest);
};

// `<root>/<project>/<session>/scratchpad/<something>`; the scratchpad itself stays.
function inScratchpad(root: string | null, path: string): boolean {
  if (!root || !isBelow(root, path)) return false;
  const parts = relative(root, path).split(sep);
  return parts.length > 3 && parts[2] === "scratchpad";
}

// Without the caller's GIT_*, which could point the questions at another repository.
const gitEnv = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith("GIT_")));
const git = (cwd: string, ...args: string[]) => {
  const { status, stdout } = spawnSync("git", args, { cwd, env: gitEnv, encoding: "utf8", timeout: 10_000 });
  return { ok: status === 0, out: (stdout ?? "").trim() };
};

// The `.git` of each repository at or below a folder, links not followed: a folder is a clone, a file a worktree.
function* gitEntries(folder: string): Generator<Dirent> {
  for (const entry of readdirSync(folder, { withFileTypes: true })) {
    if (entry.name.toLowerCase() === ".git") yield entry;
    else if (entry.isDirectory()) yield* gitEntries(join(folder, entry.name));
  }
}

// A repository that denies `rm` to its agents keeps that rule here. A worktree leaves the untracked
// `settings.local.json` in the main checkout, so both are read.
function removalDenied(repo: string): string | null {
  const common = git(repo, "rev-parse", "--path-format=absolute", "--git-common-dir");
  if (!common.ok) return "its repository could not be read";
  for (const root of new Set([repo, dirname(common.out)])) {
    for (const name of ["settings.json", "settings.local.json"]) {
      const file = join(root, ".claude", name);
      if (!existsSync(file)) continue;
      try {
        const deny: unknown = JSON.parse(readFileSync(file, "utf8")).permissions?.deny ?? [];
        if (!Array.isArray(deny) || deny.some((rule) => DENIES_REMOVAL.test(String(rule)))) return `${file} denies rm`;
      } catch { return `${file} could not be read`; }
    }
  }
  return null;
}

function regenerableRefusal(path: string, isFolder: boolean, cwd: string): string | null {
  if (!REGENERABLE.has(basename(path))) return "it is neither below a session scratchpad nor known build output";
  const repo = git(cwd, "rev-parse", "--show-toplevel");
  const owner = git(dirname(path), "rev-parse", "--show-toplevel");
  if (!repo.ok || !owner.ok || owner.out !== repo.out || !isBelow(realPath(repo.out), path)) return "it is not in the current repository";
  if (isFolder && !gitEntries(path).next().done) return "it holds a Git repository";
  // Also fails for an ignored folder that holds a tracked file.
  if (!git(repo.out, "check-ignore", "-q", "--", path).ok) return "Git does not ignore it, or it holds tracked files";
  // `check-ignore` compares letter case with the index; a disk that does not would delete `Build/x` as `build`.
  const tracked = git(repo.out, "ls-files", "--", `:(top,icase,literal)${relative(realPath(repo.out), path).split(sep).join("/")}`);
  if (!tracked.ok || tracked.out) return "it holds tracked files";
  return removalDenied(repo.out);
}

export type Judged = { path: string; stat: Stats | null } | { refusal: string };

/** What to delete for one argument, with its parent's links resolved, or why not. */
export function judge(typed: string, cwd: string, root: string | null): Judged {
  if (!typed.trim()) return { refusal: "the path is empty: an unset variable?" };
  if (typed.startsWith("-")) return { refusal: "options are not accepted, only paths" };
  // `link/..` means one folder to the shell and another to `resolve`.
  if (typed.split(/[\\/]/).includes("..")) return { refusal: "write it without `..`" };
  // `resolve` drops the trailing slash, which would make `link/` mean the folder it points to.
  const full = resolve(cwd, typed);
  let path: string;
  try { path = join(realPath(dirname(full)), basename(full)); } catch {
    return existsSync(dirname(full)) ? { refusal: "its folder could not be read" } : { path: full, stat: null };
  }
  const stat = statOf(path);
  if (!stat) return { path, stat };
  if (inScratchpad(root, path)) {
    const worktree = stat.isDirectory() && [...gitEntries(path)].some((entry) => entry.isFile());
    return worktree ? { refusal: "it is or holds a Git worktree: use `git worktree remove`" } : { path, stat };
  }
  const refusal = regenerableRefusal(path, stat.isDirectory(), cwd);
  return refusal ? { refusal } : { path, stat };
}

/** Exit code: 0 done, 1 refused with nothing deleted, 2 a delete failed. */
export function run(paths: string[], cwd = process.cwd(), root = sessionRoot()): number {
  if (!paths.length) {
    console.error("Usage: scratch-rm.ts <path>...");
    return 1;
  }
  const judged = paths.map((typed) => {
    try { return { typed, result: judge(typed, cwd, root) }; } catch (error) {
      return { typed, result: { refusal: (error as Error).message } };
    }
  });
  const refused = judged.flatMap(({ typed, result }) => ("refusal" in result ? [`  ${JSON.stringify(typed)}: ${result.refusal}`] : []));
  if (refused.length) {
    console.error(`Nothing was deleted. Refused:\n${refused.join("\n")}\nIf it must go, ask the user or run \`rm -r\`, which asks.`);
    return 1;
  }
  let failed = false;
  for (const { result } of judged) {
    if ("refusal" in result) continue;
    const { path, stat } = result;
    if (!stat) { console.log(`not there: ${path}`); continue; }
    try {
      // Removes a link, never what it points to.
      rmSync(path, { recursive: true, force: true });
      console.log(`deleted: ${path}`);
    } catch (error) {
      failed = true;
      console.error(`failed: ${path}: ${(error as Error).message}`);
    }
  }
  return failed ? 2 : 0;
}

if (import.meta.main) process.exit(run(process.argv.slice(2)));
X_END
cat > scripts/__tests__/scratch-rm.test.ts <<'X_END'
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
X_END
git add -A && git -c user.name=Ana -c user.email=ana@example.com commit -qm "TL-9: delete temporary files without asking"
