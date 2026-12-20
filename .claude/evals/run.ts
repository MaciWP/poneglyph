#!/usr/bin/env bun
// Golden-prompt harness runner (019/US3).
// Live mode: executes each case via `claude -p --output-format stream-json`
// (session auth, the published pattern) and grades the transcript.
// Offline mode (--offline <dir>): grades stored transcripts (<dir>/<case-id>.txt
// or .jsonl), used by tests and for re-grading without model cost.
// Graders are pure (graders.ts); only this runner touches processes/files.

import { graders, type CaseSpec, type GradeResult } from "./graders";
import { resolveHeadlessModel, stripHeadlessFlags } from "../scripts/lib/headless";
import { runEvalProcess } from "./process";

export interface CaseResult {
  id: string;
  grader: string;
  trials: number;
  pass: boolean;
  errored?: boolean; // session never produced behaviour (quota/auth/API), not a FAIL
  unverified?: boolean;
  model?: string; // the tier the case actually ran on
  detail: string;
}

export interface Report {
  results: CaseResult[];
  passed: number;
  failed: number;
  errored: number;
  unverified: number;
  ok: boolean;
}

function parseCases(jsonl: string): CaseSpec[] {
  const cases: CaseSpec[] = [];
  for (const line of jsonl.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("//")) continue;
    const c = JSON.parse(trimmed) as CaseSpec;
    if (!c.id || !c.grader) throw new Error(`case missing id/grader: ${trimmed.slice(0, 80)}`);
    if (!graders[c.grader]) throw new Error(`case ${c.id}: unknown grader "${c.grader}"`);
    cases.push(c);
  }
  return cases;
}

// A transcript with no assistant turn, or whose `result` event reports an error, is not
// behaviour: it is a session that never ran (quota exhausted, auth, API outage). Grading
// it as FAIL hides the cause: a claude.ai usage limit hit mid-run once and
// 4/4 skill cases "failed" twice in a row for that reason. Pure, unit-tested.
export function transcriptHealth(transcript: string, requireTerminal = false): { ok: true } | { ok: false; reason: string } {
  if (!transcript.trim()) return { ok: false, reason: "empty transcript (quota/auth/API?)" };
  let events = 0;
  let assistantTurns = 0;
  let terminal = false;
  for (const line of transcript.split("\n")) {
    let event: unknown;
    try {
      event = JSON.parse(line);
    } catch {
      if (requireTerminal && line.trim()) return { ok: false, reason: "malformed live stream" };
      continue;
    }
    const e = event as { type?: string; subtype?: string; is_error?: boolean; result?: unknown };
    if (typeof e?.type !== "string") continue;
    events++;
    // The CLI keeps emitting system events (ui_invalidate) after the result: only a result decides.
    if (e.type === "result") terminal = e.subtype === "success" && e.is_error !== true;
    if (e.type === "assistant") assistantTurns++;
    if (e.type === "result" && (e.is_error === true || (typeof e.subtype === "string" && e.subtype.startsWith("error")))) {
      const msg = typeof e.result === "string" ? e.result.slice(0, 120) : e.subtype ?? "error";
      return { ok: false, reason: `session error: ${msg}` };
    }
  }
  // Plain-text transcripts (offline .txt fixtures) carry no events: nothing to judge.
  if (events === 0) return requireTerminal ? { ok: false, reason: "no live stream events" } : { ok: true };
  if (assistantTurns === 0) return { ok: false, reason: "no assistant turn in transcript (quota/auth/API?)" };
  if (requireTerminal && !terminal) return { ok: false, reason: "no terminal successful result" };
  return { ok: true };
}

function gradeTranscripts(c: CaseSpec, transcripts: string[]): CaseResult {
  const sick = transcripts.map((t) => transcriptHealth(t)).find((h) => !h.ok) as { ok: false; reason: string } | undefined;
  if (sick) {
    return { id: c.id!, grader: c.grader!, trials: transcripts.length, pass: false, errored: true, detail: `ERROR: ${sick.reason}; rerun, this is not a behaviour failure` };
  }
  // pass^k: every trial must pass for consistency-critical behaviors (W2 D1).
  const results: GradeResult[] = transcripts.map((t) => graders[c.grader!](t, c));
  const failed = results.find((r) => !r.pass);
  return {
    id: c.id!,
    grader: c.grader!,
    trials: transcripts.length,
    pass: !failed,
    ...(results.some(r => r.unverified) ? { unverified: true } : {}),
    detail: failed ? failed.detail : results[0]?.detail ?? "no transcript",
  };
}

export async function runOffline(casesPath: string, transcriptDir: string): Promise<Report> {
  const cases = parseCases(await Bun.file(casesPath).text());
  const results: CaseResult[] = [];
  for (const c of cases) {
    let transcript: string | null = null;
    for (const ext of [".txt", ".jsonl"]) {
      const f = Bun.file(`${transcriptDir}/${c.id}${ext}`);
      if (await f.exists()) {
        transcript = await f.text();
        break;
      }
    }
    if (transcript === null) {
      results.push({ id: c.id!, grader: c.grader!, trials: 0, pass: false, detail: "transcript not found" });
      continue;
    }
    results.push(gradeTranscripts(c, [transcript]));
  }
  return summarize(results);
}

// `argv` carries the model policy flags (--model / --allow-expensive / --dry-run); the
// model is resolved PER CASE: prose graders run on the cheap tier, skill-trigger
// cases on the mid tier, and an expensive tier is refused without --allow-expensive.
// Graders that read tool calls, not prose: they keep the agentic loop and the mid tier.
const TOOL_GRADERS = new Set(["skillTriggerParse", "headlessDispatch"]);

export async function runLive(casesPath: string, argv: string[] = []): Promise<Report> {
  const cases = parseCases(await Bun.file(casesPath).text());
  const results: CaseResult[] = [];
  for (const c of cases) {
    const toolGrader = TOOL_GRADERS.has(c.grader ?? "");
    const kind = toolGrader ? "skill-trigger" : "style";
    const { model, dryRun } = resolveHeadlessModel(argv, kind);
    const trials = c.trials && c.trials > 1 ? Math.min(c.trials, 3) : 1;
    const transcripts: string[] = [];
    // Style/honesty/register graders score the PROSE response, they don't need the
    // agentic tool loop, which makes each case a multi-minute session (4 timeouts in 024).
    // Force a single prose turn for them. Tool graders are the exception: they assert a real
    // tool_use (Skill(), a delegate.ts launch), so they MUST keep tools enabled.
    const proseOnly = !toolGrader;
    const proseFlags = proseOnly
      ? ["--append-system-prompt", "Responde directamente en prosa. NO uses herramientas ni leas ficheros; responde desde tu conocimiento.", "--allowedTools", ""]
      : [];
    const cmd = ["claude", "-p", c.prompt ?? "", "--output-format", "stream-json", "--verbose", "--model", model, ...proseFlags];
    if (dryRun) {
      console.log(`DRY  ${c.id}  ×${trials}  ${cmd.map((a) => (/\s/.test(a) ? JSON.stringify(a) : a)).join(" ")}`);
      // A command that was never executed has not passed anything. Reporting it as a PASS
      // made `--dry-run` print a green suite: it is an
      // ERROR-class outcome (no behaviour observed), exactly like a quota abort.
      results.push({ id: c.id!, grader: c.grader!, trials: 0, pass: false, errored: true, model, detail: "dry-run: not executed" });
      continue;
    }
    let failure: string | undefined;
    for (let i = 0; i < trials; i++) {
      // A tool grader's session runs the agentic loop: the incident case took 177 s live.
      const result = await runEvalProcess(cmd, undefined, toolGrader ? 300_000 : undefined);
      transcripts.push(result.stdout);
      const health = transcriptHealth(result.stdout, true);
      failure = result.error ?? (!health.ok ? health.reason : undefined);
      if (failure) break;
    }
    if (failure) {
      results.push({
        id: c.id!, grader: c.grader!, trials, pass: false, errored: true, model,
        detail: failure,
      });
      continue;
    }
    results.push({ ...gradeTranscripts(c, transcripts), model });
  }
  return summarize(results);
}

function summarize(results: CaseResult[]): Report {
  const passed = results.filter((r) => r.pass).length;
  const errored = results.filter((r) => r.errored).length;
  const unverified = results.filter(r => r.unverified).length;
  return { results, passed, failed: results.length - passed - errored - unverified, errored, unverified, ok: results.length > 0 && passed === results.length };
}

function printReport(report: Report): void {
  for (const r of report.results) {
    const tag = r.pass ? "PASS" : r.errored ? "ERR " : r.unverified ? "UNVERIFIED" : "FAIL";
    console.log(`${tag}  ${r.id}  [${r.grader} ×${r.trials}${r.model ? ` · ${r.model}` : ""}]  ${r.pass ? "" : r.detail}`);
  }
  console.log(`\n${report.passed}/${report.results.length} passed${report.errored ? ` · ${report.errored} errored (sessions that never ran: rerun them, they say nothing about behaviour)` : ""}`);
  if (report.unverified) console.log(`${report.unverified} unverified semantic cases; excluded from PASS/FAIL, validation pending in harness-lab.`);
  if (report.failed) {
    console.log("Expected ≈100%: SUSPECT THE EVAL FIRST (grading bug), then the config change. See .claude/evals/README.md");
  }
}

if (import.meta.main) {
  const rawArgs = process.argv.slice(2);
  const args = stripHeadlessFlags(rawArgs);
  const offlineIdx = args.indexOf("--offline");
  const casesPath = args.find((a) => a.endsWith(".jsonl") && !a.startsWith("--")) ?? ".claude/evals/cases.jsonl";
  let report: Report;
  try {
    report = offlineIdx !== -1 ? await runOffline(casesPath, args[offlineIdx + 1] ?? ".") : await runLive(casesPath, rawArgs);
  } catch (error) {
    console.error(`✘ ${error instanceof Error ? error.message : String(error)}`);
    process.exit(2);
  }
  printReport(report);
  process.exit(report.ok ? 0 : 1);
}
