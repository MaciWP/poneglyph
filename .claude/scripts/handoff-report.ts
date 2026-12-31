#!/usr/bin/env bun
// bun .claude/scripts/handoff-report.ts [--days 14] [--json]
//
// Do handoffs keep sessions away from repeated compactions, and what gets in their way? Compactions
// come from the Claude Code transcripts; the rest from the mod's logs, ~/.cache/poneglyph/handoff/.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join } from "node:path";
import { claudeConfigDir } from "../hooks/lib/paths";
import { collectTranscripts } from "./usage-profile";

/** The 30 days up to 2026-12-10, before the mod. */
const BASELINE = { ge2Pct: 24.1, ge3Pct: 16.9, afterSecondPct: 52.7 };

export interface TranscriptStats { compactions: number; tokens: number; tokensAfterSecond: number }

export function analyzeTranscript(lines: Iterable<string>): TranscriptStats {
  const out = { compactions: 0, tokens: 0, tokensAfterSecond: 0 };
  const seen = new Set<string>();
  for (const line of lines) {
    if (line.includes('"compact_boundary"')) { out.compactions++; continue; }
    if (!line.includes('"usage"')) continue;
    let row: any;
    try { row = JSON.parse(line); } catch { continue; }
    const { id, model, usage: u } = row?.message ?? {};
    if (row?.type !== "assistant" || !u || model === "<synthetic>" || (id && seen.has(id))) continue;
    if (id) seen.add(id);
    const tokens = (u.input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0);
    out.tokens += tokens;
    if (out.compactions >= 2) out.tokensAfterSecond += tokens;
  }
  return out;
}

/** Rows that mean something went wrong, with the field that says why. */
const PROBLEMS: Record<string, string> = {
  abort: "why", error: "step", "scan-error": "reason", "reload-unavailable": "why", "rename-failed": "",
  "resume-failed": "", "resume-retry": "", "resume-duplicate-skipped": "", "transcript-shrunk": "", "transcript-switch": "",
};

export interface HandoffStats {
  handoffs: number;
  /** Written by the spare model because the session's own copy could not. */
  bySpareModel: number;
  /** New sessions that took the handoff up, and those whose first message was enough. */
  resumed: number;
  resumedFirstTry: number;
  /** Terminals that ran an older mod than the installed one. */
  staleTerminals: number;
  triggers: Record<string, number>;
  /** Drafts the writer finished; one the user interrupts by working on is written again. */
  drafts: number;
  /** From the first `armed` row to its handoff, and the compactions that fell in between. */
  waitsMin: number[];
  compactionsWaiting: number;
  /** Armed when the log ended, or when a relaunch cut it (the new copy may arm again). */
  lost: { ended: number; relaunched: number };
  requestsLost: number;
  deferred: Record<string, number>;
  seconds: number[];
  problems: Record<string, number>;
}

export function analyzeHandoffLogs(logs: Iterable<Iterable<string>>): HandoffStats {
  const s: HandoffStats = { handoffs: 0, bySpareModel: 0, resumed: 0, resumedFirstTry: 0, staleTerminals: 0, triggers: {}, drafts: 0, waitsMin: [], compactionsWaiting: 0, lost: { ended: 0, relaunched: 0 }, requestsLost: 0, deferred: {}, seconds: [], problems: {} };
  const bump = (counts: Record<string, number>, key: string) => { counts[key] = (counts[key] ?? 0) + 1; };
  for (const lines of logs) {
    let armedAt: number | null = null, compactions = 0, requests = 0;
    const reset = () => { armedAt = null; compactions = 0; };
    const endLaunch = (how: "ended" | "relaunched") => {
      if (armedAt !== null) s.lost[how]++;
      s.requestsLost += requests;
      requests = 0;
      reset();
    };
    for (const line of lines) {
      let row: any;
      try { row = JSON.parse(line); } catch { continue; }
      const at = Date.parse(row?.at);
      if (row?.ev in PROBLEMS) {
        const why = row[PROBLEMS[row.ev]!];
        bump(s.problems, why ? `${row.ev}: ${String(why).slice(0, 60)}` : row.ev);
      }
      if (row?.ev === "armed") armedAt ??= Number.isNaN(at) ? null : at;
      else if (row?.ev === "compaction" && armedAt !== null) compactions++;
      else if (row?.ev === "requested") requests++;
      else if (row?.ev === "deferred") bump(s.deferred, row.why ?? "unknown");
      else if (row?.ev === "writer-end" && row.via) s.drafts++;
      else if (row?.ev === "stale-version") s.staleTerminals++;
      else if (row?.ev === "resumed") { s.resumed++; if (row.attempt === 0) s.resumedFirstTry++; }
      else if (row?.ev === "abort") reset(); // it dropped its reasons: a later arm starts a new wait
      else if (row?.ev === "active") endLaunch("relaunched");
      else if (row?.ev === "handoff") {
        s.handoffs++;
        if (row.via === "opus-fallback") s.bySpareModel++;
        if (armedAt !== null && !Number.isNaN(at)) { s.waitsMin.push((at - armedAt) / 60_000); s.compactionsWaiting += compactions; }
        if (typeof row.ms === "number") s.seconds.push(row.ms / 1000);
        for (const r of row.reasons ?? []) bump(s.triggers, r);
        if (row.mode === "fallback") bump(s.problems, "the user had to clear");
        if (row.autoClearBroken) bump(s.problems, "auto-clear gave up");
        requests = 0;
        reset();
      }
    }
    endLaunch("ended");
  }
  return s;
}

const median = (xs: number[]) => (xs.length ? Math.round([...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)]!) : null);
const pct = (n: number, d: number) => (d ? Number(((100 * n) / d).toFixed(1)) : 0);
const list = (counts: Record<string, number>) => Object.entries(counts).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} ${v}`).join(", ") || "none";

export function summarize(sessions: TranscriptStats[]) {
  const sum = (key: keyof TranscriptStats) => sessions.reduce((n, x) => n + x[key], 0);
  const atLeast = (n: number) => sessions.filter((x) => x.compactions >= n).length;
  return { sessions: sessions.length, ge2: atLeast(2), ge3: atLeast(3), afterSecondPct: pct(sum("tokensAfterSecond"), sum("tokens")) };
}

export function render(days: number, t: ReturnType<typeof summarize>, h: HandoffStats): string {
  const out = [
    `## Handoffs, last ${days} days`, "", "| | Now | Before the mod |", "|---|---:|---:|",
    `| Sessions with 2 or more compactions | ${pct(t.ge2, t.sessions)} % (${t.ge2} of ${t.sessions}) | ${BASELINE.ge2Pct} % |`,
    `| Sessions with 3 or more | ${pct(t.ge3, t.sessions)} % (${t.ge3}) | ${BASELINE.ge3Pct} % |`,
    `| Context read after the 2nd compaction | ${t.afterSecondPct} % | ${BASELINE.afterSecondPct} % |`, "",
  ];
  if (!h.handoffs && !h.drafts) return [...out, "No handoffs logged."].join("\n");
  return [
    ...out, "| | |", "|---|---|",
    `| Handoffs | ${h.handoffs}, median ${median(h.seconds)} s (${list(h.triggers)}) |`,
    `| Written by the spare model | ${h.bySpareModel} |`,
    `| Taken up by the new session | ${h.resumed}, ${h.resumedFirstTry} at the first try |`,
    `| Drafts thrown away | ${h.drafts - h.handoffs} of ${h.drafts} |`,
    `| Wait from trigger to handoff | median ${median(h.waitsMin)} min, over 1 h ${h.waitsMin.filter((m) => m > 60).length} of ${h.waitsMin.length}, ${h.compactionsWaiting} compactions meanwhile |`,
    `| Put off because | ${list(h.deferred)} |`,
    `| Triggered with no handoff | ${h.lost.ended} at the end of the log, ${h.lost.relaunched} cut by a relaunch, ${h.requestsLost} asked for by the user |`,
    `| Terminals on an older version | ${h.staleTerminals} |`,
    `| Problems | ${list(h.problems)} |`,
  ].join("\n");
}

/** A log left out: an end-to-end run (its transcript is gone or in a scratchpad) or the local model, which is private. */
export function excludedSession(transcriptPath: string | undefined, lines: Iterable<string>): string | null {
  if (!transcriptPath) return "no transcript in the window";
  if (transcriptPath.includes("scratchpad")) return "scratchpad run";
  for (const line of lines) {
    if (!line.includes('"model":"local"')) continue;
    try { if (JSON.parse(line)?.message?.model === "local") return "local model"; } catch { /* a broken row says nothing about the model */ }
  }
  return null;
}

if (import.meta.main) {
  const argv = process.argv.slice(2);
  const days = (argv.includes("--days") && Number(argv[argv.indexOf("--days") + 1])) || 14;
  const read = (path: string) => { try { return readFileSync(path, "utf8").split("\n"); } catch { return []; } };
  const dir = join(homedir(), ".cache", "poneglyph", "handoff");
  const logs = new Set<string>();
  try { for (const f of readdirSync(dir)) if (f.endsWith(".jsonl") && statSync(join(dir, f)).mtimeMs >= Date.now() - days * 86_400_000) logs.add(f); } catch { /* no logs yet */ }
  const left: Record<string, number> = {};
  const kept: string[][] = [];
  const leave = (why: string) => { left[why] = (left[why] ?? 0) + 1; };
  const transcripts = summarize(collectTranscripts(join(claudeConfigDir(), "projects"), days).map((path) => {
    const lines = read(path);
    const log = basename(path);
    if (logs.delete(log)) {
      const why = excludedSession(path, lines);
      if (why) leave(why);
      else kept.push(read(join(dir, log)));
    }
    return analyzeTranscript(lines);
  }));
  for (const _ of logs) leave(excludedSession(undefined, [])!);
  const handoff = analyzeHandoffLogs(kept);
  console.log(argv.includes("--json") ? JSON.stringify({ days, transcripts, handoff, left }, null, 2) : `${render(days, transcripts, handoff)}\n\nLogs left out: ${list(left)}.`);
}
