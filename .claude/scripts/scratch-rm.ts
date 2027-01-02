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
export function inScratchpad(root: string | null, path: string): boolean {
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
