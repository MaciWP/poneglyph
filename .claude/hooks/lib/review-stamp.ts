// The record that `pr-review` leaves for one version of the code, and the check the remote-git
// gate runs before `gh pr create`. Keyed by the tree of the commit, not by the commit: rewording a
// message keeps the review, changing one line drops it. Kept outside the repo, so no project sees it.
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import type { Git } from "./remote-git";

export const VERDICTS = ["ready", "minor", "pending", "not-ready"] as const;
export type Verdict = (typeof VERDICTS)[number];
export interface Stamp { tree: string; head: string; repo: string; verdict: Verdict; summary: string; at: string }

export const stampDir = (env: Record<string, string | undefined> = process.env): string =>
  env.PONEGLYPH_REVIEW_DIR || join(homedir(), ".cache", "poneglyph", "reviews");

const fileOf = (dir: string, repo: string, tree: string) =>
  join(dir, `${createHash("sha256").update(repo).digest("hex").slice(0, 12)}-${tree}.json`);

// Worktrees of one repo share the common git directory, so a review holds in any of them. Git answers
// it relative or absolute; `native` also joins the short and long names Windows gives one folder.
export function versionOf(git: Git, cwd: string, ref = "HEAD"): { repo: string; tree: string; head: string } | null {
  const common = git(cwd, ["rev-parse", "--git-common-dir"])?.trim();
  const tree = git(cwd, ["rev-parse", "--verify", "--quiet", "--end-of-options", `${ref}^{tree}`])?.trim();
  const head = git(cwd, ["rev-parse", "--verify", "--quiet", "--end-of-options", `${ref}^{commit}`])?.trim();
  return common && tree && head ? { repo: realpathSync.native(resolve(cwd, common)), tree, head } : null;
}

export function writeStamp(dir: string, stamp: Stamp): string {
  mkdirSync(dir, { recursive: true });
  const file = fileOf(dir, stamp.repo, stamp.tree);
  writeFileSync(file, `${JSON.stringify(stamp, null, 2)}\n`);
  return file;
}

export function readStamp(dir: string, repo: string, tree: string): Stamp | null {
  const file = fileOf(dir, repo, tree);
  if (!existsSync(file)) return null;
  try {
    const stamp = JSON.parse(readFileSync(file, "utf8")) as Stamp;
    return stamp.tree === tree && VERDICTS.includes(stamp.verdict) ? stamp : null;
  } catch {
    return null; // a damaged record is no record
  }
}

const HOW = "Load Skill(pr-review) and follow its references/05-before-opening-a-pr.md: a fresh agent reviews and records the verdict, you fix what it finds. Do not write the record yourself and do not retry in another form. The user can skip it by saying so («abre la PR sin revisión»).";

// Pure but for the reads: the reason to stop this PR, or null.
export function reviewRefusal(git: Git, cwd: string, ref: string | undefined, dir: string): string | null {
  const v = versionOf(git, cwd, ref);
  if (!v) return `gh pr create stopped: could not tell which version it publishes (${ref ?? "HEAD"} in ${cwd}). Run it from the repository, on the branch of the PR.`;
  const stamp = readStamp(dir, v.repo, v.tree);
  if (!stamp) return `gh pr create stopped: ${v.head.slice(0, 9)} has no review. ${HOW}`;
  if (stamp.verdict === "not-ready") return `gh pr create stopped: the review of ${v.head.slice(0, 9)} said "not ready": ${stamp.summary}. ${HOW}`;
  return null;
}
