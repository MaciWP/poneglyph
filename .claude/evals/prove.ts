#!/usr/bin/env bun
// Does a piece of configuration help? Runs the same requests with it and without it (or with its
// previous version) through `claude plugin eval`, and says whether the difference is more than luck.
//
//   bun .claude/evals/prove.ts <name> --baseline            the task today, before writing the piece
//   bun .claude/evals/prove.ts <piece> [--against <path|git ref>] [--reserved] [--runs 3]
//        [--cases <dir>] [--allow-tools "A,B"] [--max-cost 5] [--model X] [--effort X] [--load] [--scaffold] [--dry-run]
//
// <piece>: a skill folder, an output style, an agent, or any .md whose text loads every session
// (CLAUDE.md, a rule). Hooks and mods are code: test them with payloads and `claude plugin test`.
// Cases: .claude/evals/pieces/<name>/<case>/{prompt.md,graders/*.md}, in the native format
// (https://code.claude.com/docs/en/plugin-evals.md). A case tagged `reserved` runs only with
// --reserved: keep it unread while you adjust the piece, then use it once as the final check.
//
// The native command does the runs, the isolation and the grading. This adds what it lacks: wrapping
// a loose piece as a plugin, comparing with an earlier version, what each side spends, and the verdict.
// --load tells the session to load the skill, as Log Pose does in real use: it measures the content of
// the skill apart from whether it starts by itself.
// --scaffold runs the cases' own scripts as you: only for cases you wrote or read.
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, relative, resolve } from "node:path";
import { withoutGitEnv } from "../scripts/check-config";
import { resolveHeadlessModel } from "../scripts/lib/headless";
import { runEvalProcess } from "./process";

const REPO = resolve(import.meta.dir, "..", "..");

export type Kind = "skill" | "style" | "agent" | "text";

export function kindOf(path: string): Kind {
  if (existsSync(join(path, "SKILL.md"))) return "skill";
  if (!path.endsWith(".md") || !existsSync(path)) throw new Error(`${path}: not a skill folder or a .md file. Hooks and mods: test with payloads and \`claude plugin test\``);
  const parent = basename(dirname(path));
  return parent === "output-styles" ? "style" : parent === "agents" ? "agent" : "text";
}

export const nameOf = (path: string) => basename(path, ".md").toLowerCase();

const FRONTMATTER = /^---\r?\n[\s\S]*?\r?\n---\r?\n/;

// Lays the piece out as a plugin in `dir`. Text goes in through a SessionStart hook, so it measures
// what the text does once loaded, not when a rule's `paths` load it.
export function wrap(piece: string, name: string, dir: string, load = false) {
  const put = (file: string, text: string) => {
    mkdirSync(dirname(join(dir, file)), { recursive: true });
    writeFileSync(join(dir, file), text);
  };
  put(".claude-plugin/plugin.json", JSON.stringify({ name: "prove", version: "0.0.1", description: `Trial of ${name}` }));
  const kind = kindOf(piece);
  const onStart = (command: string) => put("hooks/hooks.json", JSON.stringify({ hooks: { SessionStart: [{ hooks: [{ type: "command", command }] }] } }));
  if (kind === "skill" && load) onStart(`echo 'Before you start on the request, load Skill(prove:${name}) and follow it.'`);
  if (kind === "skill") return cpSync(piece, join(dir, "skills", name), { recursive: true, filter: (f) => basename(f) !== "__tests__" });
  const text = readFileSync(piece, "utf8");
  if (kind === "agent") return put(`agents/${name}.md`, text);
  if (kind === "style") {
    if (!FRONTMATTER.test(text)) throw new Error(`${piece}: an output style needs frontmatter`);
    return put(`output-styles/${name}.md`, text.replace(/^force-for-plugin:.*\r?\n/m, "").replace(/^---\r?\n/, "---\nforce-for-plugin: true\n"));
  }
  put("context.md", text.replace(FRONTMATTER, ""));
  onStart('cat "${CLAUDE_PLUGIN_ROOT}/context.md"');
}

export const isReserved = (promptMd: string) => /^tags:.*\breserved\b/m.test(FRONTMATTER.exec(promptMd)?.[0] ?? "");

// Added to every skill trial to show whether the skill loaded; never part of the score.
const FIRED = "skill-loaded";
interface Grader { name: string; passed: boolean; scored: boolean; weight: number }
export interface Run { score: number; error: string | null; graders: Grader[]; tracePath?: string }

// The native score counts the FIRED check when there is a single arm, so the score is taken again.
export function scored(run: Run): Run {
  const graders = run.graders.map((g) => (g.name === FIRED ? { ...g, scored: false } : g));
  const counted = graders.filter((g) => g.scored);
  const total = counted.reduce((a, g) => a + g.weight, 0);
  return { ...run, graders, score: total ? counted.reduce((a, g) => a + (g.passed ? g.weight : 0), 0) / total : run.score };
}

function lastResult(run: Run): any {
  if (!run.tracePath || !existsSync(run.tracePath)) return undefined;
  return readFileSync(run.tracePath, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)).findLast((m) => m.type === "result");
}
const reply = (run: Run) => String(lastResult(run)?.result ?? "").trim();
const countWords = (text: string) => text.split(/\s+/).filter(Boolean).length;

// What a side spends per run, on average. Input counts the cached tokens too: they fill the context.
export function usage(runs: Run[]): { input: number; output: number; seconds: number; usd: number; words: number } | null {
  const seen = runs.map(lastResult).filter(Boolean);
  if (!seen.length) return null;
  const avg = (of: (r: any) => number | undefined) => mean(seen.map((r) => of(r) ?? 0));
  return {
    input: avg((r) => (r.usage?.input_tokens ?? 0) + (r.usage?.cache_creation_input_tokens ?? 0) + (r.usage?.cache_read_input_tokens ?? 0)),
    output: avg((r) => r.usage?.output_tokens),
    seconds: avg((r) => r.duration_ms) / 1000,
    usd: avg((r) => r.total_cost_usd),
    words: avg((r) => countWords(String(r.result ?? ""))),
  };
}

// Words of the text a model can read in a piece.
export function wordsOf(piece: string): number {
  if (!statSync(piece).isDirectory()) return countWords(readFileSync(piece, "utf8"));
  return readdirSync(piece, { recursive: true, encoding: "utf8" })
    .filter((f) => f.endsWith(".md") && !f.split(/[\\/]/).includes("__tests__"))
    .reduce((sum, f) => sum + countWords(readFileSync(join(piece, f), "utf8")), 0);
}
export interface CaseRuns { name: string; on: Run[]; off: Run[] }

const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);
const gap = (cases: { on: number[]; off: number[] }[]) => mean(cases.map((c) => mean(c.on) - mean(c.off)));

const seeded = (seed = 1) => () => ((seed = (seed * 48271) % 2147483647) / 2147483647);

// How often luck alone gives a difference this large: shuffles the runs between arms inside each
// case. Seeded, so the same results always give the same number.
export function luck(cases: { on: number[]; off: number[] }[], rounds = 5000): number {
  const seen = Math.abs(gap(cases)) - 1e-9;
  const random = seeded();
  let hits = 0;
  for (let i = 0; i < rounds; i++) {
    const shuffled = cases.map(({ on, off }) => {
      const all = [...on, ...off];
      for (let j = all.length - 1; j > 0; j--) {
        const k = Math.floor(random() * (j + 1));
        [all[j], all[k]] = [all[k]!, all[j]!];
      }
      return { on: all.slice(0, on.length), off: all.slice(on.length) };
    });
    if (Math.abs(gap(shuffled)) >= seen) hits++;
  }
  return (hits + 1) / (rounds + 1);
}

// The largest loss the runs still allow (5th percentile), resampling the runs of each side in each case.
const LOSS_ALLOWED = 0.1;
function worstLikely(cases: { on: number[]; off: number[] }[], rounds = 5000): number {
  const random = seeded();
  const again = (xs: number[]) => xs.map(() => xs[Math.floor(random() * xs.length)]!);
  const gaps = Array.from({ length: rounds }, () => gap(cases.map(({ on, off }) => ({ on: again(on), off: again(off) }))));
  return gaps.sort((a, b) => a - b)[Math.floor(rounds * 0.05)]!;
}

export type Verdict = "HELPS" | "WORSE" | "SAME" | "NOT NEEDED" | "NOT PROVEN" | "INVALID";

// `size`, in words, only when the other side is a previous version of the piece: then no difference
// is a result (the shorter one stays), while against nothing it means the piece is not needed.
export function judge(cases: CaseRuns[], size?: { now: number; before: number }): { verdict: Verdict; on: number; off: number; p: number; why: string } {
  const scores = cases.map((c) => ({ on: c.on.map((r) => r.score), off: c.off.map((r) => r.score) }));
  const [on, off] = [mean(scores.map((c) => mean(c.on))), mean(scores.map((c) => mean(c.off)))];
  const errors = cases.flatMap((c) => [...c.on, ...c.off]).filter((r) => r.error);
  const empty = !cases.length || cases.some((c) => !c.on.length || !c.off.length);
  if (errors.length || empty) return { verdict: "INVALID", on, off, p: 1, why: errors.length ? `${errors.length} runs broke (${errors[0]!.error}): fix that first` : "an arm has no runs" };
  const p = luck(scores);
  const worse = cases.filter((_, i) => mean(scores[i]!.on) < mean(scores[i]!.off)).map((c) => c.name);
  if (p < 0.05 && on < off) return { verdict: "WORSE", on, off, p, why: "drop it or undo the change" };
  if (p < 0.05) return { verdict: "HELPS", on, off, p, why: worse.length ? `but look at ${worse.join(", ")}, which got worse` : "keep it" };
  if (size) {
    const loss = worstLikely(scores);
    if (loss < -LOSS_ALLOWED) return { verdict: "NOT PROVEN", on, off, p, why: `a loss of up to ${Math.round(-loss * 100)} points can still hide: add cases or --runs before replacing it` };
    const easy = on >= 0.95 && off >= 0.95 ? ". Both get everything right: be sure these cases fail without the piece" : "";
    return { verdict: "SAME", on, off, p, why: (size.now < size.before ? "shorter and no loss seen: keep the new one" : "no gain and not shorter: keep the previous one") + easy };
  }
  if (off >= 0.95) return { verdict: "NOT NEEDED", on, off, p, why: "it already works without it: do not add it, or find a case that fails today" };
  return { verdict: "NOT PROVEN", on, off, p, why: "the difference can be luck: change the piece, or add cases or --runs" };
}

const flag = (argv: string[], name: string) => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : undefined);

const FLAGS = ["--baseline", "--against", "--reserved", "--runs", "--cases", "--allow-tools", "--max-cost", "--model", "--effort", "--load", "--scaffold", "--dry-run", "--allow-expensive"];
// A mistyped flag would run, and pay for, something else than what was asked.
export const unknownFlags = (argv: string[]) => argv.filter((a) => a.startsWith("--") && !FLAGS.includes(a) && !a.startsWith("--model="));

// A path as it is, or the piece as it was at a git ref of its own repo, which may not be this one.
export async function previous(piece: string, against: string, tmp: string): Promise<string> {
  if (existsSync(against)) return resolve(against);
  const dir = join(tmp, "previous");
  mkdirSync(dir);
  const git = (cwd: string, ...args: string[]) => {
    const r = Bun.spawnSync(["git", "-C", cwd, ...args], { env: withoutGitEnv(process.env) });
    if (r.exitCode !== 0) throw new Error(`--against ${against}: ${r.stderr.toString().trim()}`);
    return r.stdout.toString().trim();
  };
  const real = realpathSync(piece);
  const top = git(dirname(real), "rev-parse", "--show-toplevel");
  const rel = relative(top, real);
  git(top, "archive", "-o", join(tmp, "previous.tar"), against, "--", rel);
  await Bun.spawn(["tar", "-xf", join(tmp, "previous.tar"), "-C", dir]).exited;
  return join(dir, rel);
}

async function main(argv: string[]) {
  const { model, dryRun } = resolveHeadlessModel(argv, "probe");
  if (!argv[0] || argv[0].startsWith("--")) throw new Error("usage: prove.ts <name> --baseline | <piece> [--against <path|git ref>] [--reserved] [--runs 3]");
  const unknown = unknownFlags(argv);
  if (unknown.length) throw new Error(`unknown option: ${unknown.join(", ")}. Known: ${FLAGS.join(" ")}`);
  const baseline = argv.includes("--baseline");
  const piece = resolve(argv[0]);
  const name = nameOf(piece);
  const kind = baseline ? undefined : kindOf(piece);
  const source = resolve(flag(argv, "--cases") ?? join(REPO, ".claude", "evals", "pieces", name));
  const reserved = argv.includes("--reserved");
  const folders = existsSync(source) ? readdirSync(source).filter((f) => statSync(join(source, f)).isDirectory() && existsSync(join(source, f, "prompt.md"))) : [];
  const names = folders.filter((f) => isReserved(readFileSync(join(source, f, "prompt.md"), "utf8")) === reserved);
  if (!names.length) throw new Error(`no ${reserved ? "reserved " : ""}cases in ${source}`);
  const against = flag(argv, "--against");
  const effort = flag(argv, "--effort");
  const tools = flag(argv, "--allow-tools")?.split(",").map((t) => t.trim()).filter(Boolean) ?? [];

  const tmp = mkdtempSync(join(tmpdir(), "prove-"));
  const kept: string[] = [];
  try {
    const run = async (label: string, from: string | null, ablation: string) => {
      const dir = join(tmp, label);
      if (from) wrap(from, name, dir, argv.includes("--load"));
      else {
        mkdirSync(join(dir, ".claude-plugin"), { recursive: true });
        writeFileSync(join(dir, ".claude-plugin", "plugin.json"), JSON.stringify({ name: "prove", version: "0.0.1", description: "Nothing added" }));
      }
      for (const n of names) {
        cpSync(join(source, n), join(dir, "evals", n), { recursive: true });
        if (kind === "skill") writeFileSync(join(dir, "evals", n, "graders", `${FIRED}.md`), `---\ntype: tool_used\ntool: Skill\ninput_match: '"skill"\\s*:\\s*"(?:[\\w-]+:)?${name}"'\n---\n`);
      }
      const out = join(tmp, `${label}.json`);
      // --no-publish: the native command uploads its HTML report by default.
      const cmd = ["claude", "plugin", "eval", dir, "--trust-plugin", "--no-publish", "--keep-temp", "-j", against ? "4" : "8", "--threshold", "0", "--ablation", ablation,
        "--runs", flag(argv, "--runs") ?? "3", "--model", model, "--judge-model", "sonnet", "--max-cost-usd", flag(argv, "--max-cost") ?? "5", "--json", out, ...(argv.includes("--scaffold") ? ["--scaffold"] : []), ...(tools.length ? ["--allow-tools", ...tools] : [])];
      if (dryRun) return void console.log(`${effort ? `CLAUDE_CODE_EFFORT_LEVEL=${effort} ` : ""}${cmd.join(" ")}`);
      const { error } = await runEvalProcess(cmd, dir, 3_600_000, effort ? { CLAUDE_CODE_EFFORT_LEVEL: effort } : undefined);
      if (!existsSync(out)) throw new Error(error ?? "claude plugin eval wrote no result");
      const result = JSON.parse(readFileSync(out, "utf8"));
      for (const c of result.cases) for (const arm of Object.values(c.arms) as Run[][]) {
        arm.forEach((r, i) => { if (r.tracePath) kept.push(dirname(dirname(r.tracePath))); arm[i] = scored(r); });
      }
      if (result.partial) throw new Error(`run cut short: ${result.partialReason}`);
      return result;
    };
    const old = against ? await previous(piece, against, tmp) : undefined;
    const [now, before] = await Promise.all([
      run("current", baseline ? null : piece, against || baseline ? "none" : "with-without"),
      old ? run("before", old, "none") : undefined,
    ]);
    if (dryRun) return;
    const cases: CaseRuns[] = now.cases.map((c: any) => ({
      name: c.name,
      on: c.arms.with,
      off: before ? before.cases.find((b: any) => b.name === c.name)?.arms.with ?? [] : c.arms.without ?? [],
    }));
    const pct = (n: number) => `${Math.round(n * 100)}%`;
    const rate = (runs: Run[], g: string) => pct(mean(runs.map((r) => Number(r.graders.find((x) => x.name === g)?.passed ?? false))));
    const label = against ? "before" : "without";
    const score = (runs: Run[]) => pct(mean(runs.map((r) => r.score)));
    for (const c of cases) {
      console.log(`${c.name}: ${baseline ? "today" : "with"} ${score(c.on)}${baseline ? "" : `, ${label} ${score(c.off)}`}`);
      for (const g of c.on[0]?.graders ?? []) console.log(`  ${g.name}: ${rate(c.on, g.name)}${g.scored ? (baseline ? "" : ` / ${rate(c.off, g.name)}`) : " (not in the score)"}`);
      // What went wrong, to adjust the piece. A reserved case stays unread.
      const bad = reserved ? undefined : c.on.find((r) => r.score < 1);
      if (bad) console.log(`  a failed reply: ${reply(bad).slice(0, 700).replaceAll("\n", "\n    ")}`);
    }
    const spent = (runs: Run[]) => {
      const u = usage(runs);
      return u ? `${Math.round(u.input / 1000)}k tokens in, ${(u.output / 1000).toFixed(1)}k out, ${Math.round(u.seconds)} s, ${u.usd.toFixed(2)} USD, reply of ${Math.round(u.words)} words` : "no trace";
    };
    console.log(`\nper run, ${baseline ? "today" : "with"}: ${spent(cases.flatMap((c) => c.on))}`);
    if (!baseline) console.log(`per run, ${label}: ${spent(cases.flatMap((c) => c.off))}`);
    const loaded = mean(cases.flatMap((c) => c.on).map((r) => Number(r.graders.find((g) => g.name === FIRED)?.passed ?? false)));
    if (kind === "skill" && loaded < 0.9) console.log(`\nThe skill loaded in ${pct(loaded)} of its runs: the rest say nothing about its content. Repeat with --load`);
    const size = old ? { now: wordsOf(piece), before: wordsOf(old) } : undefined;
    if (size) console.log(`size: ${size.before} → ${size.now} words`);
    if (baseline) {
      const broken = cases.flatMap((c) => c.on).filter((r) => r.error);
      const today = mean(cases.map((c) => mean(c.on.map((r) => r.score))));
      console.log(`\n${broken.length ? `INVALID: ${broken.length} runs broke (${broken[0]!.error})` : `TODAY: ${pct(today)}. ${today >= 0.95 ? "It already works: do not create the piece, or find a case that fails" : "There is something to fix: write the smallest piece that fixes those failures"}`}`);
      if (broken.length) process.exitCode = 1;
    }
    const v = judge(cases, size);
    if (!baseline) console.log(`\n${v.verdict}: with ${pct(v.on)}, ${label} ${pct(v.off)}, odds of luck ${pct(v.p)}. ${v.why}`);
    console.log(`${model}${effort ? ` ${effort}` : ""}, ${cases.length}${reserved ? " reserved" : ""} cases × ${cases[0]?.on.length ?? 0} runs${baseline ? "" : " per side"}, ${(now.costUsd + (before?.costUsd ?? 0)).toFixed(2)} USD at list price, Claude Code ${now.claudeVersion}`);
    if (!baseline && v.verdict === "INVALID") process.exitCode = 1;
  } finally {
    // --keep-temp leaves one folder per run (`e-XXXXXX`), sealed against writes: remove only those.
    const ours = kept.filter((d) => /^e-\w+$/.test(basename(d)));
    if (ours.length) await Bun.spawn(["chmod", "-R", "u+rwx", ...ours]).exited;
    for (const d of ours) rmSync(d, { recursive: true, force: true });
    rmSync(tmp, { recursive: true, force: true });
  }
}

if (import.meta.main) await main(process.argv.slice(2)).catch((e) => { console.error(e instanceof Error ? e.message : e); process.exitCode = 1; });
