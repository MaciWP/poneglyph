#!/usr/bin/env bun
// bun .claude/scripts/handoff-report.ts [--days 14] [--json]
//
// Evaluates handoff effectiveness over a rolling window against the 046-handoff-mod baseline:
// compaction depth and post-compaction-#2 token spend from Claude Code transcripts, canary/drift
// signals from Robin logs, and runtime outcomes from ~/.cache/poneglyph/handoff/*.jsonl.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join } from "node:path";
import { claudeConfigDir } from "../hooks/lib/paths";
import { collectTranscripts } from "./usage-profile";

export const BASELINE = {
  date: "2026-12-10",
  windowDays: 30,
  sessionsGe2CompactionsPct: 24.1,
  sessionsGe3CompactionsPct: 16.9,
  postCompact2TokenSharePct: 52.7,
  robinLostSessions: 0,
  englishDriftSessions: 8,
} as const;

export interface TranscriptCompactionStats {
  compactions: number;
  totalCtxTokens: number;
  postCompact2CtxTokens: number;
}

export function analyzeTranscriptLines(lines: Iterable<string>): TranscriptCompactionStats {
  let compactions = 0;
  let totalCtxTokens = 0;
  let postCompact2CtxTokens = 0;
  const seen = new Set<string>();

  for (const line of lines) {
    if (!line) continue;
    if (line.includes('"compact_boundary"')) {
      compactions++;
      continue;
    }
    if (!line.includes('"usage"')) continue;
    let obj: any;
    try {
      obj = JSON.parse(line);
    } catch {
      continue;
    }
    if (obj?.type !== "assistant") continue;
    const msg = obj.message;
    const u = msg?.usage;
    if (!u || msg?.model === "<synthetic>" || (msg?.id && seen.has(msg.id))) continue;
    if (msg?.id) seen.add(msg.id);
    const ctx = (u.input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0);
    totalCtxTokens += ctx;
    if (compactions >= 2) postCompact2CtxTokens += ctx;
  }

  return { compactions, totalCtxTokens, postCompact2CtxTokens };
}

export interface RobinSessionStats {
  hadLost: boolean;
  hadEnglishDrift: boolean;
  okTurns: number;
  missTurns: number;
}

export function analyzeRobinLog(lines: Iterable<string>): RobinSessionStats {
  let hadLost = false;
  let hadEnglishDrift = false;
  let enStreak = 0;
  let okTurns = 0;
  let missTurns = 0;

  for (const line of lines) {
    if (!line.trim()) continue;
    let row: any;
    try {
      row = JSON.parse(line);
    } catch {
      continue;
    }
    if (row?.lost === true) hadLost = true;
    if (row?.verdict === "ok") okTurns++;
    else if (row?.verdict === "miss") missTurns++;

    if (row?.verdict === "wait" || row?.verdict === "skip") continue;
    const strongEn =
      row?.lang === "en" &&
      typeof row.words === "number" &&
      row.words >= 15 &&
      typeof row.en === "number" &&
      row.en >= 3 &&
      typeof row.es === "number" &&
      row.en >= row.es * 2;
    enStreak = strongEn ? enStreak + 1 : 0;
    if (enStreak >= 2) hadEnglishDrift = true;
  }

  return { hadLost, hadEnglishDrift, okTurns, missTurns };
}

export interface HandoffTelemetry {
  files: number;
  totalHandoffs: number;
  byTrigger: Record<string, number>;
  byVia: { fork: number; opusFallback: number };
  byMode: { autoClear: number; fallback: number };
  autoClearBrokenCount: number;
  resumedAttempt1: number;
  resumedTotal: number;
  resumeFailed: number;
  workboardRestored: number;
  aborts: number;
  medianMs: number | null;
  /** Rows of a kind this report knows: zero means the mod left no trace. */
  events: number;
  /** Times the mod switched on (one per launch): the denominator for "never fired". */
  activations: number;
  /**
   * Compactions seen: the highest count of each stretch, summed. A stretch ends at an `active` or
   * `follow` row or when the count stops rising (the session was left and re-entered); a jump from 0
   * to 2 counts 2.
   */
  compactionsSeen: number;
  compactionsBySource: Record<string, number>;
  armed: number;
  deferredByWhy: Record<string, number>;
  writer: { started: number; ended: number; failed: number };
  resumeRetries: number;
  /** A resume whose message had already landed, so it was not sent again. */
  resumeDuplicatesSkipped: number;
  renameFailed: number;
  /** A terminal that saw a newer mod installed than the one it runs. */
  staleVersion: number;
  /** /reload-plugins asked for by the mod, and the copies it loaded. */
  reloads: { requested: number; loaded: number };
  /** Terminals told to reload or restart by hand, by cause. */
  reloadUnavailable: Record<string, number>;
  errorsByStep: Record<string, number>;
  /** Transcript read problems: scan-error by reason, plus shrunk and switched files. */
  transcriptIssues: Record<string, number>;
  /** Explicit requests the mod consumed, and those that no handoff followed in the same launch. */
  requests: { total: number; withoutHandoff: number };
  /**
   * From the first `armed` row to the handoff it led to. `neverFired` counts logs that end still
   * armed; `interrupted` counts launches a relaunch or reload cut while armed (the new copy starts
   * clean and may fire later). `compactions` counts compactions while a handoff waited.
   */
  waits: { count: number; medianMin: number | null; overHour: number; compactions: number; neverFired: number; interrupted: number };
}

export function analyzeHandoffLogs(fileLines: Iterable<Iterable<string>>): HandoffTelemetry {
  let files = 0;
  let totalHandoffs = 0;
  const byTrigger: Record<string, number> = {};
  const byVia = { fork: 0, opusFallback: 0 };
  const byMode = { autoClear: 0, fallback: 0 };
  let autoClearBrokenCount = 0;
  let resumedAttempt1 = 0;
  let resumedTotal = 0;
  let resumeFailed = 0;
  let workboardRestored = 0;
  let aborts = 0;
  const durations: number[] = [];
  let events = 0;
  let activations = 0;
  let compactionsSeen = 0;
  let armed = 0;
  let resumeRetries = 0;
  let resumeDuplicatesSkipped = 0;
  let renameFailed = 0;
  let staleVersion = 0;
  const reloads = { requested: 0, loaded: 0 };
  const reloadUnavailable: Record<string, number> = {};
  const writer = { started: 0, ended: 0, failed: 0 };
  const compactionsBySource: Record<string, number> = {};
  const deferredByWhy: Record<string, number> = {};
  const errorsByStep: Record<string, number> = {};
  const transcriptIssues: Record<string, number> = {};
  const requests = { total: 0, withoutHandoff: 0 };
  const waitMs: number[] = [];
  const waits = { count: 0, medianMin: null as number | null, overHour: 0, compactions: 0, neverFired: 0, interrupted: 0 };
  const bump = (m: Record<string, number>, k: unknown) => {
    const key = typeof k === "string" && k ? k : "unknown";
    m[key] = (m[key] ?? 0) + 1;
  };

  for (const lines of fileLines) {
    files++;
    let highest = 0;
    let lastN = 0;
    let armedAt: number | null = null;
    let waitCompactions = 0;
    let openRequests = 0;
    const endStretch = () => {
      compactionsSeen += highest;
      highest = 0;
      lastN = 0;
    };
    // A launch that ends still armed, or with a request pending, got no handoff of its own.
    const endLaunch = (last: boolean) => {
      if (armedAt !== null) waits[last ? "neverFired" : "interrupted"]++;
      requests.withoutHandoff += openRequests;
      armedAt = null;
      waitCompactions = 0;
      openRequests = 0;
    };
    for (const line of lines) {
      if (!line.trim()) continue;
      let row: any;
      try {
        row = JSON.parse(line);
      } catch {
        continue;
      }
      events++;
      const at = typeof row?.at === "string" ? Date.parse(row.at) : Number.NaN;
      if (row?.ev === "handoff") {
        totalHandoffs++;
        if (armedAt !== null && Number.isFinite(at)) {
          waitMs.push(at - armedAt);
          waits.compactions += waitCompactions;
        }
        armedAt = null;
        waitCompactions = 0;
        openRequests = 0;
        if (row.via === "fork") byVia.fork++;
        else if (row.via === "opus-fallback") byVia.opusFallback++;
        if (row.mode === "auto-clear") byMode.autoClear++;
        else if (row.mode === "fallback") byMode.fallback++;
        if (row.autoClearBroken === true) autoClearBrokenCount++;
        if (typeof row.ms === "number" && Number.isFinite(row.ms)) durations.push(row.ms);
        if (Array.isArray(row.reasons)) {
          for (const r of row.reasons) {
            if (typeof r === "string") byTrigger[r] = (byTrigger[r] ?? 0) + 1;
          }
        }
      } else if (row?.ev === "resumed") {
        resumedTotal++;
        if (row.attempt === 0) resumedAttempt1++;
        if (row.workboardRestored === true) workboardRestored++;
      } else if (row?.ev === "resume-failed") {
        resumeFailed++;
      } else if (row?.ev === "abort") {
        aborts++;
        // The aborted handoff dropped its reasons: a later arm starts a new wait.
        armedAt = null;
        waitCompactions = 0;
      } else if (row?.ev === "active") {
        activations++;
        endStretch();
        endLaunch(false);
      } else if (row?.ev === "follow") {
        endStretch();
      } else if (row?.ev === "compaction") {
        bump(compactionsBySource, row.source ?? "event");
        if (armedAt !== null) waitCompactions++;
        if (typeof row.n === "number") {
          if (row.n <= lastN) endStretch();
          lastN = row.n;
          highest = Math.max(highest, row.n);
        }
      } else if (row?.ev === "armed") {
        armed++;
        if (armedAt === null && Number.isFinite(at)) armedAt = at;
      } else if (row?.ev === "requested") {
        requests.total++;
        openRequests++;
      } else if (row?.ev === "deferred") {
        bump(deferredByWhy, row.why);
      } else if (row?.ev === "writer-start") {
        writer.started++;
      } else if (row?.ev === "writer-end") {
        writer.ended++;
        if (!row.via) writer.failed++;
      } else if (row?.ev === "resume-retry") {
        resumeRetries++;
      } else if (row?.ev === "resume-duplicate-skipped") {
        resumeDuplicatesSkipped++;
      } else if (row?.ev === "rename-failed") {
        renameFailed++;
      } else if (row?.ev === "stale-version") {
        staleVersion++;
      } else if (row?.ev === "reload-requested") {
        reloads.requested++;
      } else if (row?.ev === "reloaded") {
        reloads.loaded++;
        // The reloaded copy logged its own `active` row: a reload is no launch.
        activations = Math.max(0, activations - 1);
      } else if (row?.ev === "reload-unavailable") {
        bump(reloadUnavailable, String(row.why ?? "unknown").slice(0, 40));
      } else if (row?.ev === "error") {
        bump(errorsByStep, row.step);
      } else if (row?.ev === "scan-error") {
        bump(transcriptIssues, `scan-error: ${String(row.reason ?? "unknown").slice(0, 60)}`);
      } else if (row?.ev === "transcript-shrunk" || row?.ev === "transcript-switch" || row?.ev === "scan-recovered") {
        bump(transcriptIssues, row.ev);
      } else if (row?.ev !== "cooldown-end" && row?.ev !== "resume-dropped" && row?.ev !== "version-check") {
        // A row of a kind this report does not know is no event.
        events--;
      }
    }
    endStretch();
    endLaunch(true);
  }

  waitMs.sort((a, b) => a - b);
  waits.count = waitMs.length;
  waits.overHour = waitMs.filter((ms) => ms > 3_600_000).length;
  waits.medianMin = waitMs.length ? Math.round(waitMs[Math.floor(waitMs.length / 2)]! / 60_000) : null;
  durations.sort((a, b) => a - b);
  const medianMs = durations.length ? durations[Math.floor(durations.length / 2)]! : null;

  return {
    files,
    totalHandoffs,
    byTrigger,
    byVia,
    byMode,
    autoClearBrokenCount,
    resumedAttempt1,
    resumedTotal,
    resumeFailed,
    workboardRestored,
    aborts,
    medianMs,
    events,
    activations,
    compactionsSeen,
    compactionsBySource,
    armed,
    deferredByWhy,
    writer,
    resumeRetries,
    resumeDuplicatesSkipped,
    renameFailed,
    staleVersion,
    reloads,
    reloadUnavailable,
    errorsByStep,
    transcriptIssues,
    requests,
    waits,
  };
}

export interface HandoffReport {
  days: number;
  transcripts: {
    sessions: number;
    sessionsGe2Compactions: number;
    sessionsGe3Compactions: number;
    totalCtxTokens: number;
    postCompact2CtxTokens: number;
    postCompact2TokenSharePct: number;
  };
  robin: {
    sessions: number;
    lostSessions: number;
    englishDriftSessions: number;
    compliancePct: number | null;
  };
  handoff: HandoffTelemetry;
}

export function buildReport(
  days: number,
  transcriptStats: TranscriptCompactionStats[],
  robinStats: RobinSessionStats[],
  handoff: HandoffTelemetry,
): HandoffReport {
  let ge2 = 0;
  let ge3 = 0;
  let totalCtx = 0;
  let post2Ctx = 0;
  for (const t of transcriptStats) {
    if (t.compactions >= 2) ge2++;
    if (t.compactions >= 3) ge3++;
    totalCtx += t.totalCtxTokens;
    post2Ctx += t.postCompact2CtxTokens;
  }

  let lostSessions = 0;
  let englishDriftSessions = 0;
  let okTurns = 0;
  let missTurns = 0;
  for (const r of robinStats) {
    if (r.hadLost) lostSessions++;
    if (r.hadEnglishDrift) englishDriftSessions++;
    okTurns += r.okTurns;
    missTurns += r.missTurns;
  }

  const judged = okTurns + missTurns;
  return {
    days,
    transcripts: {
      sessions: transcriptStats.length,
      sessionsGe2Compactions: ge2,
      sessionsGe3Compactions: ge3,
      totalCtxTokens: totalCtx,
      postCompact2CtxTokens: post2Ctx,
      postCompact2TokenSharePct: totalCtx > 0 ? Number(((post2Ctx / totalCtx) * 100).toFixed(1)) : 0,
    },
    robin: {
      sessions: robinStats.length,
      lostSessions,
      englishDriftSessions,
      compliancePct: judged > 0 ? Number(((okTurns / judged) * 100).toFixed(1)) : null,
    },
    handoff,
  };
}

const countsText = (m: Record<string, number>) =>
  Object.entries(m)
    .sort((a, b) => b[1] - a[1])
    .map(([k, v]) => `${k}: ${v}`)
    .join(", ");

export function formatMarkdownReport(r: HandoffReport): string {
  const triggerText = countsText(r.handoff.byTrigger);
  const resumeRate =
    r.handoff.resumedTotal + r.handoff.resumeFailed > 0
      ? `${r.handoff.resumedAttempt1}/${r.handoff.resumedTotal + r.handoff.resumeFailed} (${Math.round((r.handoff.resumedAttempt1 / (r.handoff.resumedTotal + r.handoff.resumeFailed)) * 100)} %)`
      : "n/a";

  const ge2Pct = r.transcripts.sessions > 0 ? `${((r.transcripts.sessionsGe2Compactions / r.transcripts.sessions) * 100).toFixed(1)} %` : "0.0 %";
  const ge3Pct = r.transcripts.sessions > 0 ? `${((r.transcripts.sessionsGe3Compactions / r.transcripts.sessions) * 100).toFixed(1)} %` : "0.0 %";

  const lines = [
    `## Handoff report (last ${r.days} days)`,
    "",
    `| Metric | Current (${r.days}d) | Baseline (${BASELINE.date}, ${BASELINE.windowDays}d) |`,
    "|---|---:|---:|",
    `| Sessions analyzed (transcripts) | ${r.transcripts.sessions} | 432 |`,
    `| Sessions with >=2 compactions | ${r.transcripts.sessionsGe2Compactions} (${ge2Pct}) | ${BASELINE.sessionsGe2CompactionsPct} % |`,
    `| Sessions with >=3 compactions | ${r.transcripts.sessionsGe3Compactions} (${ge3Pct}) | ${BASELINE.sessionsGe3CompactionsPct} % |`,
    `| Context tokens after compaction #2 | ${r.transcripts.postCompact2TokenSharePct} % | ${BASELINE.postCompact2TokenSharePct} % |`,
    `| Robin sessions with canary lost | ${r.robin.lostSessions} / ${r.robin.sessions} | ${BASELINE.robinLostSessions} |`,
    `| Robin sessions with >=2 EN drift | ${r.robin.englishDriftSessions} / ${r.robin.sessions} | ${BASELINE.englishDriftSessions} |`,
    `| Robin compliance (ok / judged) | ${r.robin.compliancePct !== null ? `${r.robin.compliancePct} %` : "n/a"} | — |`,
    "",
    "### Handoff runtime telemetry",
    "",
  ];

  const h = r.handoff;
  if (!h.events) {
    lines.push("No handoff events logged in this window yet (`~/.cache/poneglyph/handoff/*.jsonl`).");
  } else {
    lines.push("| Signal | Value |", "|---|---:|");
    lines.push(`| Mod activations | ${h.activations} |`);
    lines.push(`| Compactions seen | ${h.compactionsSeen} (rows by source: ${countsText(h.compactionsBySource) || "none"}) |`);
    lines.push(`| Triggers armed | ${h.armed} |`);
    lines.push(`| Armed to handoff (median / over 1 h) | ${h.waits.medianMin !== null ? `${h.waits.medianMin} min` : "n/a"} / ${h.waits.overHour} of ${h.waits.count} |`);
    lines.push(`| Compactions while a handoff waited | ${h.waits.compactions} |`);
    lines.push(`| Armed with no handoff (log ended / relaunch cut) | ${h.waits.neverFired} / ${h.waits.interrupted} |`);
    lines.push(`| Explicit requests (without handoff) | ${h.requests.total} (${h.requests.withoutHandoff}) |`);
    lines.push(`| Deferred (by cause) | ${countsText(h.deferredByWhy) || "none"} |`);
    lines.push(`| Writer (started / ended / failed) | ${h.writer.started} / ${h.writer.ended} / ${h.writer.failed} |`);
    lines.push(`| Resume retries | ${h.resumeRetries} |`);
    lines.push(`| Resume duplicates skipped | ${h.resumeDuplicatesSkipped} |`);
    lines.push(`| Session renames failed | ${h.renameFailed} |`);
    lines.push(`| Terminals behind the installed version | ${h.staleVersion} |`);
    lines.push(`| Self-reloads (requested / loaded) | ${h.reloads.requested} / ${h.reloads.loaded} |`);
    lines.push(`| Told to reload or restart (by cause) | ${countsText(h.reloadUnavailable) || "none"} |`);
    lines.push(`| Errors (by step) | ${countsText(h.errorsByStep) || "none"} |`);
    lines.push(`| Transcript read issues | ${countsText(h.transcriptIssues) || "none"} |`);
    lines.push(`| Total handoffs | ${r.handoff.totalHandoffs} |`);
    lines.push(`| Triggers | ${triggerText || "none"} |`);
    lines.push(`| Writer (fork / opus-fallback) | ${r.handoff.byVia.fork} / ${r.handoff.byVia.opusFallback} |`);
    lines.push(`| Mode (auto-clear / fallback) | ${r.handoff.byMode.autoClear} / ${r.handoff.byMode.fallback} |`);
    lines.push(`| Auto-clear circuit breaker hits | ${r.handoff.autoClearBrokenCount} |`);
    lines.push(`| Resume prompt accepted on first attempt | ${resumeRate} |`);
    lines.push(`| Workboard mechanical restores | ${r.handoff.workboardRestored} |`);
    lines.push(`| Aborts | ${r.handoff.aborts} |`);
    lines.push(`| Median handoff duration | ${r.handoff.medianMs !== null ? `${r.handoff.medianMs} ms` : "n/a"} |`);
  }

  return lines.join("\n");
}

/**
 * A session the report leaves out: an end-to-end run (its transcript is gone or lives in a
 * scratchpad) or a session on the local model, which is private. Only `message.model` is read.
 */
export function excludedSession(transcriptPath: string | undefined, lines: Iterable<string>): string | null {
  if (!transcriptPath) return "no transcript in the window";
  if (transcriptPath.includes("scratchpad")) return "scratchpad run";
  for (const line of lines) {
    if (!line.includes('"model":"local"')) continue;
    try {
      if (JSON.parse(line)?.message?.model === "local") return "local model";
    } catch {
      // a broken row says nothing about the model
    }
  }
  return null;
}

function collectJsonlFiles(dir: string, days: number, now = Date.now()): string[] {
  const since = now - days * 86_400_000;
  try {
    return readdirSync(dir, { withFileTypes: true })
      .filter((e) => e.isFile() && e.name.endsWith(".jsonl"))
      .map((e) => join(dir, e.name))
      .filter((p) => {
        try {
          return statSync(p).mtimeMs >= since;
        } catch {
          return false;
        }
      });
  } catch {
    return [];
  }
}

function readLines(path: string): string[] {
  try {
    return readFileSync(path, "utf8").split("\n");
  } catch {
    return [];
  }
}

if (import.meta.main) {
  const argv = process.argv.slice(2);
  const daysIdx = argv.indexOf("--days");
  const days = daysIdx >= 0 ? Number(argv[daysIdx + 1]) || 14 : 14;
  const asJson = argv.includes("--json");

  const home = homedir();
  const transcriptFiles = collectTranscripts(join(claudeConfigDir(), "projects"), days);
  const robinFiles = collectJsonlFiles(join(home, ".cache", "poneglyph", "robin"), days);
  const bySession = new Map(transcriptFiles.map((f) => [basename(f, ".jsonl"), f]));
  const excluded: Record<string, number> = {};
  const handoffFiles = collectJsonlFiles(join(home, ".cache", "poneglyph", "handoff"), days).filter((f) => {
    const transcript = bySession.get(basename(f, ".jsonl"));
    const why = excludedSession(transcript, transcript ? readLines(transcript) : []);
    if (why) excluded[why] = (excluded[why] ?? 0) + 1;
    return !why;
  });

  const report = buildReport(
    days,
    transcriptFiles.map((f) => analyzeTranscriptLines(readLines(f))),
    robinFiles.map((f) => analyzeRobinLog(readLines(f))),
    analyzeHandoffLogs(handoffFiles.map((f) => readLines(f))),
  );

  console.log(
    asJson
      ? JSON.stringify({ ...report, excludedLogs: excluded }, null, 2)
      : `${formatMarkdownReport(report)}\n\nHandoff logs left out: ${countsText(excluded) || "none"}.`,
  );
}
