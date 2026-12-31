#!/usr/bin/env bun
// Records the verdict of `pr-review` for the committed version of a branch, which the remote-git gate
// asks for before `gh pr create`. Usage, inside the repository:
//   bun ~/.claude/scripts/review-stamp.ts --verdict ready|minor|pending|not-ready --head <sha> --summary "<one line>"
import { realGit } from "../hooks/lib/remote-git";
import { stampDir, VERDICTS, versionOf, writeStamp, type Verdict } from "../hooks/lib/review-stamp";

const args = process.argv.slice(2);
const value = (name: string) => { const i = args.indexOf(name); return i === -1 ? undefined : args[i + 1]; };
const fail = (message: string): never => { console.error(message); process.exit(1); };

const verdict = value("--verdict") as Verdict;
const summary = value("--summary")?.replace(/\s+/g, " ").trim();
const reviewed = value("--head");
if (!VERDICTS.includes(verdict)) fail(`--verdict must be one of ${VERDICTS.join(", ")}`);
if (!summary) fail("--summary is required: one line with what decided the verdict");
if (!reviewed) fail("--head is required: the commit you reviewed");
const version = versionOf(realGit, process.cwd(), reviewed) ?? fail(`${reviewed} is not a commit of this repository`);
const file = writeStamp(stampDir(), { ...version, verdict, summary: summary!, at: new Date().toISOString() });
console.log(`${verdict} recorded for ${version.head.slice(0, 9)}: ${file}`);
