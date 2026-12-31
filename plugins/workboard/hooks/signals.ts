import type { EngineInterface } from "claude-code";
import type { WorkboardSummary } from "../types/index.d.ts";

// The quality signals of the hud's bar: one `git status`, one `gh pr view` and, only where the
// repository has a coverage.xml, one `git diff`. Nothing here runs a test or a coverage.
export type Signals = Pick<WorkboardSummary, "ci" | "coverage" | "isGithubDown">;

export type Git = { head: string; branch: string; isDirty: boolean; untracked: string[] };
type Checks = { passed: number; failed: number; total: number };
export type Pr = { state: "none" | "error" | "skip" } | { state: "loaded"; head: string; base: string; checks: Checks };
type Lines = Record<string, number>;
export type Report = Record<string, Lines>;

/** `git status --porcelain=v2 --branch -z`. */
export function parseStatus(out: string): Git {
  const git: Git = { head: "", branch: "", isDirty: false, untracked: [] };
  const rows = out.split("\0");
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i]!;
    if (row.startsWith("# branch.oid ")) git.head = row.slice(13);
    else if (row.startsWith("# branch.head ")) git.branch = row.slice(14);
    else if (row && !row.startsWith("#")) {
      git.isDirty = true;
      if (row.startsWith("? ")) git.untracked.push(row.slice(2));
      // A rename carries its old path in a field of its own.
      if (row.startsWith("2 ")) i++;
    }
  }
  return git;
}

const CI_FAILED = ["FAILURE", "ERROR", "TIMED_OUT", "CANCELLED", "ACTION_REQUIRED"];
const CI_PASSED = ["SUCCESS", "NEUTRAL", "SKIPPED"];
const NO_PR = /no pull requests? (?:found|associated)/i;
// gh has nothing to say of this checkout: no remote, a remote that is not GitHub, a detached
// HEAD, or no gh on the machine. A session that is not signed in is a failure the person can fix.
const NOT_GITHUB = /no git remotes|none of the git remotes|known GitHub host|not on any branch|could not determine current branch|ENOENT/i;
export const prFailure = (error: string): Pr => ({ state: NO_PR.test(error) ? "none" : NOT_GITHUB.test(error) ? "skip" : "error" });

/** `gh pr view --json headRefOid,baseRefName,statusCheckRollup`. */
export function parsePr(out: string): Pr {
  const p = JSON.parse(out) as { headRefOid?: unknown; baseRefName?: unknown; statusCheckRollup?: unknown };
  if (typeof p.headRefOid !== "string" || !Array.isArray(p.statusCheckRollup)) throw Error("Invalid GitHub response");
  const states = p.statusCheckRollup.map((c: { conclusion?: string; status?: string; state?: string }) => c.conclusion || c.status || c.state || "");
  return {
    state: "loaded",
    head: p.headRefOid,
    base: typeof p.baseRefName === "string" ? p.baseRefName : "",
    checks: {
      passed: states.filter((s) => CI_PASSED.includes(s)).length,
      failed: states.filter((s) => CI_FAILED.includes(s)).length,
      total: states.length,
    },
  };
}
const isPending = (pr: Pr | null) => pr?.state === "loaded" && pr.checks.passed + pr.checks.failed < pr.checks.total;
/** Whether asking GitHub again about the same local commit would say nothing new. A failed run
 *  can be started again on its commit, so it is asked. */
const isSettled = (pr: Pr | null, head: string) =>
  pr?.state === "skip" || (pr?.state === "loaded" && pr.head === head && pr.checks.total > 0 && pr.checks.passed === pr.checks.total);

const xmlText = (s: string) =>
  s.replace(/&(amp|lt|gt|quot|apos);/g, (_, n: string) => ({ amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" })[n]!);
const attr = (s: string, name: string) => {
  const m = new RegExp(`\\b${name}\\s*=\\s*(["'])(.*?)\\1`).exec(s);
  return m ? xmlText(m[2]!) : null;
};
const slashes = (path: string) => path.replaceAll("\\", "/");
/** Hits per line of each file of a Cobertura report, by path from `root`; `files` are the repository's. */
export function parseCoverage(raw: string, root: string, files: ReadonlySet<string>): Report {
  if (/<!DOCTYPE|<!ENTITY/i.test(raw) || !/<coverage\b/.test(raw) || !raw.includes("</coverage>")) throw Error("Invalid Cobertura XML");
  // coverage.py writes each filename relative to one of its <source> directories without saying
  // which: the first that holds the file. A report written elsewhere (CI) keeps its names.
  const prefixes = [...raw.matchAll(/<source>([^<]*)<\/source>/g)].map((m) => {
    const dir = `${slashes(xmlText(m[1]!).trim()).replace(/\/$/, "")}/`;
    if (dir.startsWith(`${root}/`)) return dir.slice(root.length + 1);
    return /^(?:\/|\.\/$|[A-Za-z]:)/.test(dir) ? "" : dir.replace(/^\.\//, "");
  });
  const place = (name: string) => `${prefixes.find((p) => files.has(p + name)) ?? prefixes[0] ?? ""}${name}`;
  const out: Report = Object.create(null);
  for (const m of raw.matchAll(/<class\b([^>]*)>([\s\S]*?)<\/class>/g)) {
    const name = slashes(attr(m[1]!, "filename") ?? "");
    if (!name) throw Error("Missing coverage filename");
    const path = name.startsWith(`${root}/`) ? name.slice(root.length + 1) : place(name.replace(/^\.\//, ""));
    const lines = (out[path] ??= Object.create(null) as Lines);
    for (const l of m[2]!.matchAll(/<line\b([^>]*)>/g)) {
      const n = Number(attr(l[1]!, "number") || Number.NaN);
      const hits = Number(attr(l[1]!, "hits") || Number.NaN);
      if (!Number.isSafeInteger(n) || !(hits >= 0)) throw Error("Invalid coverage line");
      lines[n] = Math.max(lines[n] ?? 0, hits);
    }
  }
  return out;
}

/** Added or modified lines of each file still there, from `git diff --unified=0`. */
export function changedLines(diff: string): Record<string, number[]> {
  const out: Record<string, number[]> = Object.create(null);
  let path: string | null = null;
  let isHeader = false;
  for (const row of diff.split("\n")) {
    if (row.startsWith("diff --git ")) {
      path = null;
      isHeader = true;
    } else if (isHeader && row.startsWith("+++ ")) {
      isHeader = false;
      // Git ends a name that holds spaces with a tab.
      path = row === "+++ /dev/null" ? null : row.slice(6).replace(/\t$/, "");
      if (path) out[path] = [];
    } else if (path) {
      const m = /^@@ -\S+ \+(\d+)(?:,(\d+))? @@/.exec(row);
      for (let i = 0; m && i < Number(m[2] ?? 1); i++) out[path]!.push(Number(m[1]) + i);
    }
  }
  return out;
}
const extension = (path: string) => /[^/]\.([A-Za-z0-9]+)$/.exec(path)?.[1] ?? "";
const kinds = (report: Report) => new Set(Object.keys(report).map(extension).filter(Boolean));
/** The report's figure over the changed lines. In doubt when a changed file of a kind it
 *  measures is not in it, or changed after it was written (`isOld`). */
export function coverageFor(report: Report, changed: Record<string, number[]>, untracked: string[], isOld: boolean): WorkboardSummary["coverage"] {
  const measured = kinds(report);
  let covered = 0;
  let total = 0;
  let isMissing = false;
  // A new file is changed whole.
  for (const [path, lines] of [...Object.entries(changed), ...untracked.map((p) => [p, null] as const)]) {
    const file = report[path];
    if (!file) {
      if ((!lines || lines.length) && measured.has(extension(path))) isMissing = true;
      continue;
    }
    for (const n of lines ?? Object.keys(file).map(Number)) {
      const hits = file[n];
      if (hits === undefined) continue;
      total++;
      if (hits > 0) covered++;
    }
  }
  return total ? { percent: Math.round((covered / total) * 100), isDoubtful: isMissing || isOld } : undefined;
}

/** What is known of the session's repository; `readGit` and `readAll` update it in place. */
export type Reading = {
  /** Empty when the folder is no repository, so git is not asked again. */
  root: string | null;
  git: Git | null;
  pr: Pr | null;
  /** The branch and commit `pr` was asked for, and when. */
  prOf: { branch: string; head: string; at: number };
  report: { mtimeMs: number; files: Report } | null;
  coverage: WorkboardSummary["coverage"];
};
export const emptyReading = (): Reading => ({ root: null, git: null, pr: null, prOf: { branch: "", head: "", at: 0 }, report: null, coverage: undefined });

export function signalsOf({ git, pr, prOf, coverage }: Reading): Signals {
  const out: Signals = {};
  if (coverage) out.coverage = coverage;
  if (!git || !pr || prOf.branch !== git.branch) return out;
  if (pr.state === "error") out.isGithubDown = true;
  // The checks ran on the published head: local edits or an unpushed commit are not theirs.
  if (pr.state === "loaded" && pr.checks.total) out.ci = { ...pr.checks, isDoubtful: git.isDirty || pr.head !== git.head };
  return out;
}

// Past an import the engine follows `$` only into a function declaration.
function run($: EngineInterface, cwd: string, argv: string[]) {
  return $.process.run(argv, { cwd, timeoutMs: 15_000 });
}
const GH_EVERY_MS = 60_000;
// CI still running is asked again this long after the last turn, then only when a turn ends.
const GH_WAIT_MS = 15 * 60_000;

export async function readGit($: EngineInterface, r: Reading, cwd: string) {
  r.root ??= (await run($, cwd, ["git", "rev-parse", "--show-toplevel"])).stdout.trim();
  if (!r.root) return;
  const s = await run($, r.root, ["git", "status", "--porcelain=v2", "--branch", "--untracked-files=all", "-z"]);
  if (s.exitCode === 0) r.git = parseStatus(s.stdout);
}

/** Between turn ends, GitHub is asked only while the checks it last told of still run. */
export const isCiDue = (r: Reading, now: number, turnEndedAt: number) =>
  isPending(r.pr) && now - r.prOf.at >= GH_EVERY_MS && now - turnEndedAt < GH_WAIT_MS;

export async function readPr($: EngineInterface, r: Reading, now: number) {
  if (!r.root || !r.git) return;
  const { branch, head } = r.git;
  const isSame = r.prOf.branch === branch && r.prOf.head === head;
  if (isSame && (now - r.prOf.at < GH_EVERY_MS || isSettled(r.pr, head))) return;
  let pr: Pr;
  try {
    const p = await run($, r.root, ["gh", "pr", "view", "--json", "headRefOid,baseRefName,statusCheckRollup"]);
    pr = p.exitCode === 0 ? parsePr(p.stdout) : prFailure(p.stderr);
  } catch (err) {
    pr = prFailure(String(err));
  }
  r.pr = pr;
  r.prOf = { branch, head, at: now };
}

async function readCoverage($: EngineInterface, r: Reading) {
  const root = r.root;
  r.coverage = undefined;
  if (!root || !r.git) return;
  const path = `${root}/coverage.xml`;
  const stat = await $.fs.stat(path).catch(() => null);
  if (!stat) return;
  if (r.report?.mtimeMs !== stat.mtimeMs) {
    const tracked = (await run($, root, ["git", "ls-files", "-z"])).stdout.split("\0");
    r.report = { mtimeMs: stat.mtimeMs, files: parseCoverage(String(await $.fs.read(path)), root, new Set([...tracked, ...r.git.untracked])) };
  }
  const { files, mtimeMs } = r.report;
  const globs = [...kinds(files)].map((k) => `*.${k}`);
  if (!globs.length) return;
  // The pull request's base, else the default branch; the first one that exists.
  const base = r.pr?.state === "loaded" && r.pr.base ? [`origin/${r.pr.base}`] : [];
  for (const ref of [...base, "origin/HEAD", "main", "master", "HEAD"]) {
    const d = await run($, root, ["git", "-c", "core.quotePath=false", "diff", "--merge-base", "--no-ext-diff", "--no-textconv", "--no-color", "--no-renames", "--src-prefix=a/", "--dst-prefix=b/", "--unified=0", ref, "--", ...globs]);
    if (d.exitCode !== 0) continue;
    if (d.isStdoutTruncated) return;
    const changed = changedLines(d.stdout);
    const untracked = r.git.untracked.filter((p) => kinds(files).has(extension(p)));
    const times = await Promise.all([...Object.keys(changed), ...untracked].slice(0, 100).map((p) => $.fs.stat(`${root}/${p}`).then((s) => s.mtimeMs, () => 0)));
    r.coverage = coverageFor(files, changed, untracked, times.some((t) => t > mtimeMs));
    return;
  }
}

/** The whole reading, at the start and at the end of each turn. */
export async function readAll($: EngineInterface, r: Reading, cwd: string, now: number) {
  await readGit($, r, cwd);
  await readPr($, r, now);
  await readCoverage($, r);
}
