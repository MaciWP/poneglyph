#!/usr/bin/env bun
// bun .claude/scripts/critic-trend.ts [--days N]
//
// The critic's cost and yield per ISO week, all reviews and then `feature` and `plan` apart, from each
// critic subagent transcript, so one cut compares with the next. The week's critic config commits sit
// beside it: a change of rhythm is read against the change that may explain it. Findings are the critic's
// own count, not judged: a fall in yield can be cleaner code or a softer critic.
import { readFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { execFileSync } from "node:child_process";
import { CRITIC_AGENT, parseCriticReply } from "../hooks/lib/critic-events";
import { claudeConfigDir } from "../hooks/lib/paths";
import { criticRun, runCost } from "./critic-report";
import { collectTranscripts, percentile } from "./usage-profile";

export interface TrendRun { t: number; tEnd: number; session: string; cost: number; calls: number; mode: string | null; prior: boolean; artefact: string[]; verdict: string | null; severe: number; minor: number }

// A review with no `PRIOR` is still a follow-up when the same session reviewed the same mode and an
// overlapping `ARTEFACT` less than this long after the earlier review ended. A heuristic.
const FOLLOW_UP_MS = 45 * 60_000;
const BUDGET = 45;
const DAY = 86_400_000;
// The files whose commits change how the critic is launched, briefed, run or gated.
const CRITIC_FILES = [".claude/agents/critic.md", ".claude/hooks/critic-gate.ts", ".claude/hooks/critic-bash-guard.ts", ".claude/hooks/lib/critic-events.ts", ".claude/hooks/router/agent-hooks.ts", ".claude/skills/dev-workflow/references/03-critic-loop.md", ".claude/skills/lessons-learned/SKILL.md"];

/** Pure. One critic subagent transcript as a trend row, or null when it has no timestamp. */
export function trendRun(lines: string[], session: string): TrendRun | null {
  const recs = lines.flatMap((l) => { try { return [JSON.parse(l)]; } catch { return []; } });
  const stamps = recs.map((r) => Date.parse(r.timestamp ?? "")).filter((t) => t > 0);
  if (!stamps.length) return null;
  const c = recs.find((r) => r.type === "user")?.message?.content;
  const brief = typeof c === "string" ? c : Array.isArray(c) ? c.map((b: any) => b?.text ?? "").join("\n") : "";
  let text = "";
  for (const r of recs) if (r.type === "assistant" && r.message?.model !== "<synthetic>") for (const b of r.message?.content ?? []) if (b?.type === "text") text = b.text;
  const reply = parseCriticReply(text);
  const sev = (s: string) => reply.findings.filter((h) => reply.tags[h]?.severity === s).length;
  const run = criticRun(lines);
  return {
    t: stamps[0], tEnd: Math.max(...stamps), session, cost: runCost(run), calls: run.toolCalls,
    mode: reply.mode ?? brief.match(/^MODE:\s*(plan|feature|doubt)/m)?.[1] ?? null,
    prior: /^PRIOR(\s*\([^)]*\))?:/m.test(brief),
    artefact: (brief.match(/^ARTEFACT(?:\s*\([^)]*\))?:(.*)$/m)?.[1] ?? "").split(/[\s,()`]+/).filter((w) => /[/.]/.test(w)),
    verdict: reply.verdict, severe: sev("blocker") + sev("major"), minor: sev("minor"),
  };
}

/** Monday of the run's ISO week, as YYYY-MM-DD (UTC). */
export const weekOf = (t: number) => { const d = new Date(t); d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7)); return d.toISOString().slice(0, 10); };

/** Pure. A run carrying `PRIOR`, or one that rechecks an earlier delivered review of the same moment. */
export const isFollowUp = (r: TrendRun, done: TrendRun[]) => r.prior || done.some((p) =>
  p !== r && p.session === r.session && p.mode === r.mode && p.tEnd <= r.t && r.t - p.tEnd < FOLLOW_UP_MS && p.artefact.some((a) => r.artefact.includes(a)));

/** Pure. One row per week over the reviews of `mode`, or of every mode when null; runs with no verdict go in `cut`. */
export function weekRows(runs: TrendRun[], mode: string | null): Record<string, string | number>[] {
  const done = runs.filter((r) => r.verdict);
  const weeks = new Map<string, TrendRun[]>();
  for (const r of runs) if (!mode || r.mode === mode) weeks.set(weekOf(r.t), [...(weeks.get(weekOf(r.t)) ?? []), r]);
  return [...weeks].sort(([a], [b]) => a.localeCompare(b)).flatMap(([week, all]) => {
    const rs = all.filter((r) => r.verdict), cut = all.filter((r) => !r.verdict), n = rs.length;
    if (!n) return [];
    const cost = rs.reduce((s, r) => s + r.cost, 0), severe = rs.reduce((s, r) => s + r.severe, 0);
    const calls = rs.map((r) => r.calls).sort((a, b) => a - b), fu = rs.filter((r) => isFollowUp(r, done));
    const pct = (k: number) => `${Math.round((100 * k) / n)} %`;
    return [{
      week, reviews: n, sessions: new Set(rs.map((r) => r.session)).size, usd: cost.toFixed(1), usdPerReview: (cost / n).toFixed(2),
      callsP50: percentile(calls, 0.5), callsP90: percentile(calls, 0.9), overBudget: pct(calls.filter((c) => c > BUDGET).length),
      severePerReview: (severe / n).toFixed(2), usdPerSevere: severe ? (cost / severe).toFixed(2) : "-", minorPerReview: (rs.reduce((s, r) => s + r.minor, 0) / n).toFixed(1),
      block: pct(rs.filter((r) => r.verdict === "BLOCK").length), proceed: pct(rs.filter((r) => r.verdict === "PROCEED").length),
      followUps: pct(fu.length), withPrior: fu.length ? `${fu.filter((r) => r.prior).length}/${fu.length}` : "-",
      cut: cut.length ? `${cut.length} / ${cut.reduce((s, r) => s + r.cost, 0).toFixed(1)}` : "-",
    }];
  });
}

const HEAD = ["week", "reviews", "sessions", "usd", "usdPerReview", "callsP50", "callsP90", "overBudget", "severePerReview", "usdPerSevere", "minorPerReview", "block", "proceed", "followUps", "withPrior", "cut"];
const LABEL = ["Semana", "Rev.", "Ses.", "US$", "US$/rev", "Llam. p50", "p90", `>${BUDGET}`, "B+M/rev", "US$/B+M", "Minor/rev", "BLOCK", "PROCEED", "Seguim.", "Con PRIOR", "Cortadas (n / US$)"];
const markdown = (rows: Record<string, string | number>[], current: string) => [`| ${LABEL.join(" | ")} |`, `|${LABEL.map(() => "---").join("|")}|`,
  ...rows.map((r) => `| ${HEAD.map((k) => (k === "week" && r[k] === current ? `${r[k]} (parcial)` : r[k])).join(" | ")} |`)].join("\n");

if (import.meta.main) {
  const i = process.argv.indexOf("--days");
  const days = i >= 0 ? Number(process.argv[i + 1]) || 42 : 42;
  // Whole weeks only: the window starts on the Monday of the week `days` ago.
  const since = Date.parse(weekOf(Date.now() - days * DAY));
  const runs = collectTranscripts(join(claudeConfigDir(), "projects"), days + 7).filter((f) => basename(dirname(f)) === "subagents").flatMap((f) => {
    try {
      if (JSON.parse(readFileSync(f.replace(/\.jsonl$/, ".meta.json"), "utf8")).agentType !== CRITIC_AGENT) return [];
      const run = trendRun(readFileSync(f, "utf8").split("\n").filter(Boolean), basename(dirname(dirname(f))));
      return run && run.t >= since ? [run] : [];
    } catch { return []; }
  });
  const repo = join(import.meta.dir, "../..");
  const commits = execFileSync("git", ["-C", repo, "log", `--since=${new Date(since).toISOString()}`, "--format=%cI %h %s", "--", ...CRITIC_FILES], { encoding: "utf8" }).trim().split("\n").filter(Boolean);
  const current = weekOf(Date.now());
  console.log([
    `Critic per ISO week (Monday 00:00 UTC) since ${weekOf(since)} (${runs.length} runs). Findings are the critic's own count, not judged.`,
    "US$ priced at critic-report.ts OPUS_PRICE: a price change moves every US$ column. Seguim. is a heuristic (PRIOR, or same session, mode and ARTEFACT within 45 min).",
    "", "All modes", markdown(weekRows(runs, null), current), "", "feature", markdown(weekRows(runs, "feature"), current), "", "plan", markdown(weekRows(runs, "plan"), current),
    "", "Critic config commits", ...commits.map((c) => `- ${weekOf(Date.parse(c.slice(0, 25)))} ${c.slice(26)}`),
  ].join("\n"));
}
