#!/usr/bin/env bun
// Reproducible transcript audit and outcome-metric scan for 048-loop-guard.
// Usage: bun .claude/plans/048-loop-guard/scan-loops.ts [--days 30]
// Read-only: reads ~/.claude/projects/**/*.jsonl and ~/.claude/learned/hook-runs/*.jsonl;
// writes aggregate counts only to stdout (never prints repo paths or private text).
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { claudeConfigDir } from "../../hooks/lib/paths";
import { parseComplianceTurns, RULES } from "../../scripts/compliance";
import { humanPrompt, windowStart } from "../../scripts/skill-usage";
import { collectTranscripts } from "../../scripts/usage-profile";

const MAX_BYTES = 8 * 1024;
const POLL_RE = /^\s*(?:git\s+(?:status|diff|log|branch)|ls\b|ps\b|sleep\b|pwd\b|date\b|echo\b)/;

/** Normalize error text up to 8 KB, preserving exit codes and 3-digit status codes (100-599). */
export function normalizeError(raw: string): string {
  const s = raw
    .slice(0, MAX_BYTES)
    .replace(/\x1b\[[0-9;]*m/g, "")
    .replace(/\b\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(?:\.\d+)?Z?\b/g, "<TS>")
    .replace(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi, "<UUID>")
    .replace(/\b0x[0-9a-f]+\b/gi, "<HEX>")
    .replace(/\b\d+(?:\.\d+)?\s*(?:ms|s|kb|mb|bytes?)\b/gi, "<DUR>")
    .replace(/(:\d+:\d+|line\s+\d+)/gi, "<LOC>");
  return s
    .replace(/\b(\d+)\b/g, (m, _g, offset, full) => {
      const before = full.slice(Math.max(0, offset - 14), offset).toLowerCase();
      if (/(?:exit\s+(?:code|status)\s+|status\s+|http[ /]+)$/.test(before)) return m;
      const n = Number(m);
      if (m.length === 3 && n >= 100 && n <= 599) return m;
      return "#";
    })
    .replace(/\s+/g, " ")
    .trim();
}

function stableStringify(v: unknown): string {
  if (v === null || typeof v !== "object") return JSON.stringify(v);
  if (Array.isArray(v)) return "[" + v.map(stableStringify).join(",") + "]";
  const keys = Object.keys(v as Record<string, unknown>).sort();
  return "{" + keys.map((k) => JSON.stringify(k) + ":" + stableStringify((v as Record<string, unknown>)[k])).join(",") + "}";
}

const sha = (s: string) => createHash("sha256").update(s.slice(0, MAX_BYTES)).digest("hex").slice(0, 16);

function isDeny(raw: string): boolean {
  return /PreToolUse:.*hook error/i.test(raw) || /denied by your permission settings|doesn't want to (proceed|take this action)/i.test(raw);
}

function walkJsonl(dir: string, out: { path: string; isSubagent: boolean; isScratchAb: boolean }[]) {
  let entries;
  try { entries = readdirSync(dir, { withFileTypes: true }); } catch { return; }
  for (const e of entries) {
    const p = join(dir, e.name);
    if (e.isDirectory()) walkJsonl(p, out);
    else if (e.isFile() && e.name.endsWith(".jsonl")) {
      out.push({ path: p, isSubagent: p.includes("/subagents/"), isScratchAb: p.includes("scratchpad-ab-") });
    }
  }
}

function runPostToolUseFailureCheck(cfgDir: string) {
  const runsDir = join(cfgDir, "learned", "hook-runs");
  if (!existsSync(runsDir)) return;
  const latest = readdirSync(runsDir).filter((f) => f.endsWith(".jsonl")).sort().at(-1);
  if (!latest) return;

  const postBySession = new Map<string, { at: number; tool: string }[]>();
  for (const line of readFileSync(join(runsDir, latest), "utf8").split("\n")) {
    if (!line) continue;
    try {
      const r = JSON.parse(line);
      if (r.host === "claude" && r.hook === "turn-nudges.ts" && r.event === "PostToolUse" && r.session) {
        let arr = postBySession.get(r.session);
        if (!arr) { arr = []; postBySession.set(r.session, arr); }
        arr.push({ at: Date.parse(r.at), tool: r.tool ?? "?" });
      }
    } catch {}
  }

  const projRoot = join(cfgDir, "projects");
  let sessions = 0, totalErr = 0, isolatedErr = 0, isolatedWithin1s = 0, isolatedWithin3s = 0;
  for (const dir of readdirSync(projRoot)) {
    const full = join(projRoot, dir);
    let entries;
    try { entries = readdirSync(full); } catch { continue; }
    for (const f of entries) {
      if (!f.endsWith(".jsonl")) continue;
      const runs = postBySession.get(f.slice(0, -6));
      if (!runs || runs.length < 5) continue;
      sessions++;
      const toolNames = new Map<string, string>();
      const results: { ts: number; tool: string; isError: boolean }[] = [];
      for (const line of readFileSync(join(full, f), "utf8").split("\n")) {
        if (!line) continue;
        let r: any;
        try { r = JSON.parse(line); } catch { continue; }
        if (r?.type === "assistant" && Array.isArray(r.message?.content)) {
          for (const b of r.message.content) if (b?.type === "tool_use" && b.id) toolNames.set(b.id, b.name);
        }
        if (r?.type === "user" && Array.isArray(r.message?.content) && r.timestamp) {
          const ts = Date.parse(r.timestamp);
          for (const b of r.message.content) {
            if (b?.type === "tool_result") results.push({ ts, tool: toolNames.get(b.tool_use_id) ?? "?", isError: Boolean(b.is_error) });
          }
        }
      }
      for (const res of results) {
        if (!res.isError) continue;
        totalErr++;
        const hasNearOk = results.some((o) => !o.isError && o.tool === res.tool && Math.abs(o.ts - res.ts) < 5000);
        if (!hasNearOk) {
          isolatedErr++;
          if (runs.some((x) => x.tool === res.tool && Math.abs(x.at - res.ts) < 1000)) isolatedWithin1s++;
          if (runs.some((x) => x.tool === res.tool && Math.abs(x.at - res.ts) < 3000)) isolatedWithin3s++;
        }
      }
    }
  }
  console.log(`=== PostToolUse on is_error=true (${latest}, ${sessions} sessions) ===`);
  console.log(`total is_error=true: ${totalErr} | isolated (no ok call within 5s): ${isolatedErr} | matched PostToolUse within 1s: ${isolatedWithin1s} | within 3s: ${isolatedWithin3s}`);
}

function runWindowMetrics(cfgDir: string, days: number) {
  const since = windowStart(days);
  const files = collectTranscripts(join(cfgDir, "projects"), since);
  const cretry = RULES.find((r) => r.id === "C-RETRY")!;

  let totalTurns = 0, cretryApp = 0, cretryFail = 0;
  let nonDenyErr2Turns = 0, strictNonDeny2 = 0, strictNonDeny3 = 0, bashCycle3 = 0;
  const split = { strictNonDeny: 0, strictDeny: 0, varyingNonDeny: 0, varyingDeny: 0, truncationCollision: 0 };

  for (const f of files) {
    const rawLines = readFileSync(f, "utf8").split("\n");
    const cTurns = parseComplianceTurns(rawLines);
    const toolMap = new Map<string, { tool: string; inputStr: string }>();
    const turnErrs: { at?: number; hadEdit: boolean; errs: { tool: string; inputHash: string; fullErrHash: string; c80: string; deny: boolean }[] }[] = [];
    let cur: typeof turnErrs[number] | null = null;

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
            c80: txt.replace(/\d+/g, "#").slice(0, 80),
            deny: isDeny(txt),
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
      totalTurns++;
      const matched = turnErrs.find((x) => x.at === t.at);
      if (matched) {
        const nonDeny = matched.errs.filter((e) => !e.deny);
        if (nonDeny.length >= 2) {
          nonDenyErr2Turns++;
          const m = new Map<string, number>();
          const bashErrs = new Map<string, number>();
          for (const e of nonDeny) {
            const k = `${e.inputHash}:${e.fullErrHash}`;
            m.set(k, (m.get(k) ?? 0) + 1);
            if (e.tool === "Bash") bashErrs.set(e.fullErrHash, (bashErrs.get(e.fullErrHash) ?? 0) + 1);
          }
          const mx = Math.max(...m.values());
          if (mx >= 2) strictNonDeny2++;
          if (mx >= 3) strictNonDeny3++;
          if (matched.hadEdit && bashErrs.size && Math.max(...bashErrs.values()) >= 3) bashCycle3++;
        }
      }
      const res = cretry.check(t);
      if (res === null) continue;
      cretryApp++;
      if (!res && matched) {
        cretryFail++;
        const byC80 = new Map<string, typeof matched.errs>();
        for (const e of matched.errs) {
          if (!byC80.has(e.c80)) byC80.set(e.c80, []);
          byC80.get(e.c80)!.push(e);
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
        if (maxFullErr < 3) split.truncationCollision++;
        else if (maxStrict >= 3) split[anyDeny ? "strictDeny" : "strictNonDeny"]++;
        else split[anyDeny ? "varyingDeny" : "varyingNonDeny"]++;
      }
    }
  }

  const per1k = (n: number) => ((n * 1000) / Math.max(1, totalTurns)).toFixed(2);
  console.log(`\n=== Outcome metric baseline (last ${days} days: ${totalTurns} interactive turns) ===`);
  console.log(`Strict non-deny (tool, input, 8KB normErr): >=2: ${strictNonDeny2} (${per1k(strictNonDeny2)}/1k) | >=3: ${strictNonDeny3} (${per1k(strictNonDeny3)}/1k) [of ${nonDenyErr2Turns} >=2-err turns]`);
  console.log(`Bash same-8KB-error debugging cycle w/ edit >=3: ${bashCycle3} (${per1k(bashCycle3)}/1k)`);
  console.log(`C-RETRY: ${cretryApp - cretryFail}/${cretryApp} pass (${cretryFail} failed) | split:`, split);
}

function runFullHistory(cfgDir: string) {
  const files: { path: string; isSubagent: boolean; isScratchAb: boolean }[] = [];
  walkJsonl(join(cfgDir, "projects"), files);

  let totalTurns = 0, totalCalls = 0, totalErrors = 0;
  let strictND2 = 0, strictND3 = 0, realStrictND2 = 0, realStrictND3 = 0;
  let strictDeny2 = 0, strictDeny3 = 0;
  let bashDebugCycle3 = 0;
  let osc1 = 0, osc2 = 0, writeOsc = 0;
  let fileEdits5 = 0, fileEdits8 = 0, fileEdits10 = 0;
  let agyNoReset2T = 0, agyNoReset2FP = 0, agyNoReset3T = 0, agyNoReset3FP = 0;
  let agyReset2T = 0, agyReset2FP = 0, agyReset3T = 0, agyReset3FP = 0;
  let fhNoPoll3 = 0, fhNoPoll3Err = 0, fhNoPoll4 = 0, fhNoPoll4Err = 0, fhNoPoll5 = 0, fhNoPoll5Err = 0;

  for (const f of files) {
    let txt: string;
    try { txt = readFileSync(f.path, "utf8"); } catch { continue; }
    const toolMap = new Map<string, { tool: string; input: any; inputStr: string; turnIdx: number }>();
    const byTurn = new Map<number, { tool: string; input: any; inputStr: string; isError: boolean; deny: boolean; fullErrHash: string; exitCode: string }[]>();
    let turnIdx = 0;

    for (const line of txt.split("\n")) {
      if (!line) continue;
      let r: any;
      try { r = JSON.parse(line); } catch { continue; }
      if (r?.type === "user" && !r.isMeta && !r.isCompactSummary) {
        const c = r.message?.content;
        const isTR = Array.isArray(c) && c.some((b: any) => b?.type === "tool_result");
        if (!isTR) turnIdx++;
        else for (const b of c) {
          if (b?.type !== "tool_result" || !b.tool_use_id) continue;
          const m = toolMap.get(b.tool_use_id);
          if (!m) continue;
          const res = typeof b.content === "string" ? b.content : Array.isArray(b.content) ? b.content.map((x: any) => x?.text ?? "").join("\n") : JSON.stringify(b.content ?? "");
          const isError = Boolean(b.is_error);
          totalCalls++;
          if (isError) totalErrors++;
          let arr = byTurn.get(m.turnIdx);
          if (!arr) { arr = []; byTurn.set(m.turnIdx, arr); }
          arr.push({
            tool: m.tool, input: m.input, inputStr: m.inputStr, isError,
            deny: isError && isDeny(res),
            fullErrHash: isError ? sha(normalizeError(res)) : "",
            exitCode: res.match(/^Exit code (\d+)/)?.[1] ?? "",
          });
        }
      } else if (r?.type === "assistant" && Array.isArray(r.message?.content)) {
        for (const b of r.message.content) {
          if (b?.type === "tool_use" && b.id && !toolMap.has(b.id)) {
            toolMap.set(b.id, { tool: b.name, input: b.input ?? {}, inputStr: stableStringify(b.input ?? {}), turnIdx });
          }
        }
      }
    }
    totalTurns += turnIdx;

    for (const [, evs] of byTurn) {
      const sND = new Map<string, number>(), sD = new Map<string, number>();
      const bashErrMap = new Map<string, { n: number; hadEdit: boolean }>();
      let seenEdit = false;

      const pairRev = new Map<string, number>(), lastDir = new Map<string, string>();
      const writeHist = new Map<string, string[]>();
      const fileEdits = new Map<string, number>();
      let turnWOsc = false;

      const agyAll = new Map<string, string[]>(), agyEd = new Map<string, string[]>();
      const agyA2 = new Set<string>(), agyA3 = new Set<string>(), agyE2 = new Set<string>(), agyE3 = new Set<string>();

      for (const e of evs) {
        if (["Edit", "Write", "MultiEdit"].includes(e.tool) && !e.isError) {
          seenEdit = true;
          agyEd.clear();
          const fp = String(e.input?.file_path ?? "");
          if (fp) {
            fileEdits.set(fp, (fileEdits.get(fp) ?? 0) + 1);
            if (e.tool === "Edit" && typeof e.input?.old_string === "string" && typeof e.input?.new_string === "string" && e.input.old_string !== e.input.new_string) {
              const oh = sha(e.input.old_string), nh = sha(e.input.new_string);
              const pk = `${fp}\0${oh < nh ? `${oh}:${nh}` : `${nh}:${oh}`}`;
              const dir = `${oh}->${nh}`;
              const prev = lastDir.get(pk);
              if (prev && prev !== dir) pairRev.set(pk, (pairRev.get(pk) ?? 0) + 1);
              lastDir.set(pk, dir);
            } else if (e.tool === "Write" && typeof e.input?.content === "string") {
              const ch = sha(e.input.content);
              const hist = writeHist.get(fp) ?? [];
              if (hist.length >= 2 && hist[hist.length - 1] !== ch && hist.includes(ch) && !turnWOsc) { writeOsc++; turnWOsc = true; }
              hist.push(ch);
              writeHist.set(fp, hist);
            }
          }
        }
        if (!e.isError) continue;
        const k = `${sha(`${e.tool}\0${e.inputStr}`)}:${e.fullErrHash}`;
        if (e.deny) sD.set(k, (sD.get(k) ?? 0) + 1);
        else sND.set(k, (sND.get(k) ?? 0) + 1);

        if (!e.deny && e.tool === "Bash") {
          const entry = bashErrMap.get(e.fullErrHash) ?? { n: 0, hadEdit: false };
          entry.n++;
          if (seenEdit) entry.hadEdit = true;
          bashErrMap.set(e.fullErrHash, entry);

          if (e.exitCode) {
            const ak = `${sha(String(e.input?.command ?? ""))}:${e.exitCode}`;
            const a1 = agyAll.get(ak) ?? []; a1.push(e.fullErrHash); agyAll.set(ak, a1);
            if (a1.length === 2 && !agyA2.has(ak)) { agyA2.add(ak); if (a1[0] === a1[1]) agyNoReset2T++; else agyNoReset2FP++; }
            if (a1.length === 3 && !agyA3.has(ak)) { agyA3.add(ak); if (new Set(a1).size === 1) agyNoReset3T++; else agyNoReset3FP++; }
            const a2 = agyEd.get(ak) ?? []; a2.push(e.fullErrHash); agyEd.set(ak, a2);
            if (a2.length === 2 && !agyE2.has(ak)) { agyE2.add(ak); if (a2[0] === a2[1]) agyReset2T++; else agyReset2FP++; }
            if (a2.length === 3 && !agyE3.has(ak)) { agyE3.add(ak); if (new Set(a2).size === 1) agyReset3T++; else agyReset3FP++; }
          }
        }
      }

      for (const [, n] of sND) {
        if (n >= 2) { strictND2++; if (!f.isScratchAb) realStrictND2++; }
        if (n >= 3) { strictND3++; if (!f.isScratchAb) realStrictND3++; }
      }
      for (const [, n] of sD) { if (n >= 2) strictDeny2++; if (n >= 3) strictDeny3++; }
      for (const [, v] of bashErrMap) if (v.n >= 3 && v.hadEdit) bashDebugCycle3++;
      const maxRev = pairRev.size ? Math.max(...pairRev.values()) : 0;
      if (maxRev >= 1) osc1++;
      if (maxRev >= 2) osc2++;
      for (const [, n] of fileEdits) { if (n >= 5) fileEdits5++; if (n >= 8) fileEdits8++; if (n >= 10) fileEdits10++; }

      // FreeHand pre_bash consecutive identical non-polling command simulation
      let prevCmd = "", runLen = 0, runErrs = 0;
      const flush = () => {
        if (!prevCmd || runLen < 3 || POLL_RE.test(prevCmd)) return;
        if (runLen >= 3) { fhNoPoll3++; if (runErrs >= 2) fhNoPoll3Err++; }
        if (runLen >= 4) { fhNoPoll4++; if (runErrs >= 2) fhNoPoll4Err++; }
        if (runLen >= 5) { fhNoPoll5++; if (runErrs >= 2) fhNoPoll5Err++; }
      };
      for (const e of evs) {
        if (e.tool !== "Bash") continue;
        const cmd = String(e.input?.command ?? "").trim();
        if (cmd && cmd === prevCmd) { runLen++; if (e.isError) runErrs++; }
        else { flush(); prevCmd = cmd; runLen = 1; runErrs = e.isError ? 1 : 0; }
      }
      flush();
    }
  }

  const pct = (fp: number, t: number) => `${Math.round((100 * fp) / Math.max(1, fp + t))}%`;
  console.log(`\n=== Full history (${files.length} files, ${totalTurns} turns, ${totalCalls} tool calls, ${totalErrors} errors) ===`);
  console.log(`Strict non-deny (8KB): >=2: ${strictND2} (real=${realStrictND2}) | >=3: ${strictND3} (real=${realStrictND3})`);
  console.log(`Strict deny (8KB):     >=2: ${strictDeny2} | >=3: ${strictDeny3}`);
  console.log(`Bash same-8KB-error debugging cycle w/ edit >=3: ${bashDebugCycle3}`);
  console.log(`Edit oscillation: A->B->A: ${osc1} | A->B->A->B: ${osc2} | Write H1->H2->H1: ${writeOsc}`);
  console.log(`Same-file edits/turn: >=5: ${fileEdits5} | >=8: ${fileEdits8} | >=10: ${fileEdits10}`);
  console.log(`Agy errorless sim (no edit reset): @2 true=${agyNoReset2T} FP=${agyNoReset2FP} (${pct(agyNoReset2FP, agyNoReset2T)}) | @3 true=${agyNoReset3T} FP=${agyNoReset3FP} (${pct(agyNoReset3FP, agyNoReset3T)})`);
  console.log(`Agy errorless sim (edit reset):    @2 true=${agyReset2T} FP=${agyReset2FP} (${pct(agyReset2FP, agyReset2T)}) | @3 true=${agyReset3T} FP=${agyReset3FP} (${pct(agyReset3FP, agyReset3T)})`);
  console.log(`FreeHand pre_bash non-poll consec: >=3: ${fhNoPoll3} (err>=2: ${fhNoPoll3Err}) | >=4: ${fhNoPoll4} (err>=2: ${fhNoPoll4Err}) | >=5: ${fhNoPoll5} (err>=2: ${fhNoPoll5Err})`);
}

if (import.meta.main) {
  const { values } = parseArgs({ options: { days: { type: "string", default: "30" }, "full-only": { type: "boolean" } } });
  const cfgDir = claudeConfigDir();
  if (!values["full-only"]) {
    runPostToolUseFailureCheck(cfgDir);
    runWindowMetrics(cfgDir, Number(values.days));
  }
  runFullHistory(cfgDir);
}
