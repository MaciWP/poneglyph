#!/usr/bin/env bun
// Outcome-metric scanner for loop-guard (048-loop-guard).
// Measures strict non-deny repeat rate and Bash same-8KB-error debugging cycles per 1,000 turns
// over recent Claude transcripts, plus splits C-RETRY failures for diagnostic visibility.
// Usage: bun .claude/scripts/loop-scan.ts [--days 30]
// Read-only: reads ~/.claude/projects/**/*.jsonl; prints aggregate counts only.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { matchEnvError, MAX_BYTES, normalizeError, stableStringify } from "../hooks/lib/loop-guard";
import { claudeConfigDir } from "../hooks/lib/paths";
import { parseComplianceTurns, RULES } from "./compliance";
import { humanPrompt, windowStart } from "./skill-usage";
import { collectTranscripts } from "./usage-profile";

const sha = (s: string) => createHash("sha256").update(s.slice(0, MAX_BYTES)).digest("hex").slice(0, 16);

export function isToolDenial(raw: string): boolean {
  return /PreToolUse:.*hook error/i.test(raw) || /denied by your permission settings|doesn't want to (proceed|take this action)/i.test(raw);
}

export interface LoopWindowReport {
  days: number;
  turns: number;
  nonDenyMultiErrTurns: number;
  strictNonDeny2: number;
  strictNonDeny3: number;
  bashDebugCycle3: number;
  envLimit3: number;
  cretryPass: number;
  cretryApplicable: number;
  cretrySplit: {
    strictNonDeny: number;
    strictDeny: number;
    varyingNonDeny: number;
    varyingDeny: number;
    truncationCollision: number;
  };
}

/** Pure scanner over one transcript's JSONL lines for a time window starting at `since`. */
export function scanTranscriptLines(
  rawLines: string[],
  since: number,
  acc: LoopWindowReport,
): void {
  const cretry = RULES.find((r) => r.id === "C-RETRY")!;
  const cTurns = parseComplianceTurns(rawLines);
  const toolMap = new Map<string, { tool: string; inputStr: string }>();
  const turnErrs: {
    at?: number;
    hadEdit: boolean;
    errs: { tool: string; inputHash: string; fullErrHash: string; envId: string | null; c80: string; deny: boolean }[];
  }[] = [];
  let cur: (typeof turnErrs)[number] | null = null;

  for (const line of rawLines) {
    if (!line) continue;
    let r: any;
    try { r = JSON.parse(line); } catch { continue; }
    if (r?.isSidechain || (r?.entrypoint && r.entrypoint !== "cli")) continue;
    if (humanPrompt(r) !== null) {
      if (cur) turnErrs.push(cur);
      cur = { at: r.timestamp ? Date.parse(r.timestamp) : undefined, hadEdit: false, errs: [] };
      continue;
    }
    if (!cur) continue;
    if (r.type === "user" && Array.isArray(r.message?.content)) {
      for (const b of r.message.content) {
        if (b?.type !== "tool_result") continue;
        const m = toolMap.get(b.tool_use_id) ?? { tool: "?", inputStr: "{}" };
        if (!b.is_error && ["Edit", "Write", "MultiEdit"].includes(m.tool)) cur.hadEdit = true;
        if (!b.is_error) continue;
        const txt = typeof b.content === "string" ? b.content : JSON.stringify(b.content ?? "");
        cur.errs.push({
          tool: m.tool,
          inputHash: sha(`${m.tool}\0${m.inputStr}`),
          fullErrHash: sha(normalizeError(txt)),
          envId: matchEnvError(txt),
          c80: txt.replace(/\d+/g, "#").slice(0, 80),
          deny: isToolDenial(txt),
        });
      }
    } else if (r.type === "assistant" && Array.isArray(r.message?.content)) {
      for (const b of r.message.content) {
        if (b?.type === "tool_use" && b.id && !toolMap.has(b.id)) {
          toolMap.set(b.id, { tool: b.name, inputStr: stableStringify(b.input ?? {}) });
        }
      }
    }
  }
  if (cur) turnErrs.push(cur);

  for (const t of cTurns) {
    if (t.at && t.at < since) continue;
    acc.turns++;
    const matched = turnErrs.find((x) => x.at === t.at);
    if (matched) {
      const nonDeny = matched.errs.filter((e) => !e.deny);
      if (nonDeny.length >= 2) {
        acc.nonDenyMultiErrTurns++;
        const m = new Map<string, number>();
        const bashErrs = new Map<string, number>();
        const envErrs = new Map<string, number>();
        for (const e of nonDeny) {
          const k = `${e.inputHash}:${e.fullErrHash}`;
          m.set(k, (m.get(k) ?? 0) + 1);
          if (e.tool === "Bash") bashErrs.set(e.fullErrHash, (bashErrs.get(e.fullErrHash) ?? 0) + 1);
          if (e.envId) envErrs.set(`${e.tool}:${e.envId}`, (envErrs.get(`${e.tool}:${e.envId}`) ?? 0) + 1);
        }
        const mx = Math.max(...m.values());
        if (mx >= 2) acc.strictNonDeny2++;
        if (mx >= 3) acc.strictNonDeny3++;
        if (matched.hadEdit && bashErrs.size && Math.max(...bashErrs.values()) >= 3) acc.bashDebugCycle3++;
        if (envErrs.size && Math.max(...envErrs.values()) >= 3) acc.envLimit3++;
      }
    }
    const res = cretry.check(t);
    if (res === null) continue;
    acc.cretryApplicable++;
    if (res) {
      acc.cretryPass++;
      continue;
    }
    if (!matched) continue;
    const byC80 = new Map<string, typeof matched.errs>();
    for (const e of matched.errs) {
      const arr = byC80.get(e.c80) ?? [];
      arr.push(e);
      byC80.set(e.c80, arr);
    }
    const trig = [...byC80.values()].filter((v) => v.length >= 3).sort((a, b) => b.length - a.length)[0];
    if (!trig) continue;
    const anyDeny = trig.some((e) => e.deny);
    const byStrict = new Map<string, number>();
    const byFullErr = new Map<string, number>();
    for (const e of trig) {
      byStrict.set(`${e.inputHash}:${e.fullErrHash}`, (byStrict.get(`${e.inputHash}:${e.fullErrHash}`) ?? 0) + 1);
      byFullErr.set(e.fullErrHash, (byFullErr.get(e.fullErrHash) ?? 0) + 1);
    }
    const maxStrict = Math.max(...byStrict.values());
    const maxFullErr = Math.max(...byFullErr.values());
    if (maxFullErr < 3) acc.cretrySplit.truncationCollision++;
    else if (maxStrict >= 3) acc.cretrySplit[anyDeny ? "strictDeny" : "strictNonDeny"]++;
    else acc.cretrySplit[anyDeny ? "varyingDeny" : "varyingNonDeny"]++;
  }
}

export function emptyReport(days: number): LoopWindowReport {
  return {
    days,
    turns: 0,
    nonDenyMultiErrTurns: 0,
    strictNonDeny2: 0,
    strictNonDeny3: 0,
    bashDebugCycle3: 0,
    envLimit3: 0,
    cretryPass: 0,
    cretryApplicable: 0,
    cretrySplit: { strictNonDeny: 0, strictDeny: 0, varyingNonDeny: 0, varyingDeny: 0, truncationCollision: 0 },
  };
}

export function renderLoopReport(r: LoopWindowReport): string {
  const per1k = (n: number) => ((n * 1000) / Math.max(1, r.turns)).toFixed(2);
  const failed = r.cretryApplicable - r.cretryPass;
  const s = r.cretrySplit;
  return [
    `Loop-guard outcome metrics (last ${r.days} days: ${r.turns} interactive turns)`,
    `  Strict non-deny (tool, input, 8KB normErr): >=2 = ${r.strictNonDeny2} (${per1k(r.strictNonDeny2)}/1k) | >=3 = ${r.strictNonDeny3} (${per1k(r.strictNonDeny3)}/1k) [of ${r.nonDenyMultiErrTurns} >=2-err turns]`,
    `  Bash same-8KB-error debugging cycle w/ edit >=3: ${r.bashDebugCycle3} (${per1k(r.bashDebugCycle3)}/1k)`,
    `  Bounded env-constraint repeats >=3: ${r.envLimit3} (${per1k(r.envLimit3)}/1k)`,
    `  C-RETRY: ${r.cretryPass}/${r.cretryApplicable} pass (${failed} failed: strictNonDeny=${s.strictNonDeny}, strictDeny=${s.strictDeny}, varyingNonDeny=${s.varyingNonDeny}, varyingDeny=${s.varyingDeny}, truncationCollision=${s.truncationCollision})`,
  ].join("\n");
}

if (import.meta.main) {
  const { values } = parseArgs({ options: { days: { type: "string", default: "30" } } });
  const days = Math.max(1, Number(values.days) || 30);
  const since = windowStart(days);
  const report = emptyReport(days);
  const files = collectTranscripts(join(claudeConfigDir(), "projects"), since);
  for (const f of files) scanTranscriptLines(readFileSync(f, "utf8").split("\n"), since, report);
  console.log(renderLoopReport(report));
}
