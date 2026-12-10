#!/usr/bin/env bun
// Delegation telemetry report from local Claude Code transcripts, haiku-brake.log,
// and delegate.ts's delegation.log. Supports pluggable sibling-plan row definitions
// via `DelegationRowDef` and `--rows <module.ts>`.
//
// Usage: bun .claude/scripts/delegation-report.ts [--days 14|30] [--rows <path.ts>]
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { claudeConfigDir, learnedLog } from "../hooks/lib/paths";
import { collectTranscripts, percentile } from "./usage-profile";

export type ToolClass = "edit" | "bash-write" | "mcp" | "web" | "bash-ro" | "local-ro";

export interface SubagentRun {
  agentType: string;
  isBuiltIn: boolean | undefined;
  model: string;
  modelFamily: string;
  entrypoint: string;
  firstCtx: number;
  maxCtx: number;
  turns: number;
  compactions: number;
  over100k: number;
  toolClass: ToolClass;
  tools: string[];
  hasBash: boolean;
  hasMcp: boolean;
  hasWeb: boolean;
  hasEdit: boolean;
  hasToolSearch: boolean;
  bashCommands: number;
  bashWriteCommands: number;
}

export interface MainSessionSummary {
  sessions: number;
  firstCtxP50: number;
  firstCtxP90: number;
  directWebSearchCalls: number;
  directWebFetchCalls: number;
  largeWebFetchCalls10k: number;
}

export interface DelegateLogEntry {
  at: number;
  role: string;
  harness: string;
  transport: string;
  model: string;
  firstCtx: number;
  turns: number;
  wallMs: number;
  costUsd: number | null;
  rc: number;
}

export interface DelegationContext {
  days: number;
  main: MainSessionSummary;
  runs: SubagentRun[];
  brakeLog: Record<string, number>;
  delegateRuns: DelegateLogEntry[];
}

/** Pluggable row definition contract for sibling plans (e.g. Plan 047 web-researcher). */
export interface DelegationRowDef {
  id: string;
  owner: string;
  label: string;
  compute: (ctx: DelegationContext) => string;
}

// Heuristic split of Bash commands into state-changing vs read-only.
const STATE_CHANGING_BASH_RE =
  /(?:^|[;&|()]\s*)(?:rm|mv|cp|mkdir|rmdir|touch|chmod|chown|ln|tee|dd|install|unlink|truncate|sed\s+-i|perl\s+-[^\s]*i|git\s+(?:add|commit|push|pull|merge|rebase|checkout|switch|reset|cherry-pick|revert|stash|rm|mv|clean|tag|branch\s+-[dDmM]|worktree\s+(?:add|remove|prune)|init|clone)|npm\s+(?:install|i|ci|uninstall|update|publish|run\s+build)|pnpm\s+(?:add|install|remove)|yarn\s+(?:add|install|remove)|bun\s+(?:add|install|remove|update)|pip\s+install|uv\s+(?:add|sync|pip\s+install)|cargo\s+(?:add|install)|brew\s+(?:install|uninstall|upgrade)|docker\s+(?:build|run|rm|stop|kill|compose\s+up)|aos\s+(?:create|send|stop|rm|message\s+(?:send|reply)|reserve|release|room\s+post|crew\s+launch)|curl\s+[^\n]*(?:-X\s*(?:POST|PUT|PATCH|DELETE)|--data|-d\b|-o\b|-O\b))|(?:^|[^0-9&])>(?!&)(?!\s*\/dev\/null)|>>/;

export function isStateChangingBash(cmd: string): boolean {
  return STATE_CHANGING_BASH_RE.test(cmd);
}

export function modelFamily(model: string): string {
  if (/haiku/i.test(model)) return "haiku";
  if (/sonnet/i.test(model)) return "sonnet";
  if (/opus/i.test(model)) return "opus";
  if (/fable/i.test(model)) return "fable";
  return model || "unknown";
}

export function classifyTools(tools: Set<string>, bashCommands: string[]): ToolClass {
  const hasEdit = tools.has("Edit") || tools.has("Write") || tools.has("MultiEdit") || tools.has("NotebookEdit");
  if (hasEdit) return "edit";
  if (bashCommands.some(isStateChangingBash)) return "bash-write";
  if ([...tools].some((t) => t.startsWith("mcp__"))) return "mcp";
  if (tools.has("WebFetch") || tools.has("WebSearch")) return "web";
  if (bashCommands.length > 0) return "bash-ro";
  return "local-ro";
}

export function parseSubagentTranscript(lines: string[], agentType: string, isBuiltIn?: boolean): SubagentRun | null {
  let model = "";
  let entrypoint = "";
  let firstCtx = 0;
  let maxCtx = 0;
  let turns = 0;
  let compactions = 0;
  let over100k = 0;
  const tools = new Set<string>();
  const bashCommands: string[] = [];
  const seenMsg = new Set<string>();
  const seenTool = new Set<string>();

  for (const l of lines) {
    if (!l) continue;
    if (l.includes('"compact_boundary"')) compactions++;
    if (!l.includes('"assistant"') && !l.includes('"entrypoint"')) continue;
    let o: any;
    try { o = JSON.parse(l); } catch { continue; }
    if (!entrypoint && typeof o.entrypoint === "string") entrypoint = o.entrypoint;
    const m = o?.message;
    if (o?.type !== "assistant" || !m || m.model === "<synthetic>") continue;
    if (!model && typeof m.model === "string") model = m.model;
    for (const b of Array.isArray(m.content) ? m.content : []) {
      if (b?.type === "tool_use" && b.name && (!b.id || !seenTool.has(b.id))) {
        if (b.id) seenTool.add(b.id);
        tools.add(b.name);
        if (b.name === "Bash" && typeof b.input?.command === "string") bashCommands.push(b.input.command);
      }
    }
    const u = m.usage;
    if (u && !(m.id && seenMsg.has(m.id))) {
      if (m.id) seenMsg.add(m.id);
      const ctx = (u.input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0);
      if (ctx > 0) {
        if (!firstCtx) firstCtx = ctx;
        if (ctx > maxCtx) maxCtx = ctx;
        if (ctx > 100_000) over100k++;
        turns++;
      }
    }
  }
  if (!firstCtx) return null;
  const bashWriteCommands = bashCommands.filter(isStateChangingBash).length;
  return {
    agentType,
    isBuiltIn,
    model,
    modelFamily: modelFamily(model),
    entrypoint: entrypoint || "unknown",
    firstCtx,
    maxCtx,
    turns,
    compactions,
    over100k,
    toolClass: classifyTools(tools, bashCommands),
    tools: [...tools].sort(),
    hasBash: bashCommands.length > 0,
    hasMcp: [...tools].some((t) => t.startsWith("mcp__")),
    hasWeb: tools.has("WebFetch") || tools.has("WebSearch"),
    hasEdit: tools.has("Edit") || tools.has("Write") || tools.has("MultiEdit") || tools.has("NotebookEdit"),
    hasToolSearch: tools.has("ToolSearch"),
    bashCommands: bashCommands.length,
    bashWriteCommands,
  };
}

export function summarizeBrakeLog(lines: Iterable<string>): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const l of lines) {
    if (!l.trim()) continue;
    const parts = l.split(" ");
    const k = `${parts[2] ?? "-"} | ${parts[3] ?? "-"}`;
    counts[k] = (counts[k] ?? 0) + 1;
  }
  return counts;
}

export function parseDelegationLog(lines: Iterable<string>, since = 0): DelegateLogEntry[] {
  const out: DelegateLogEntry[] = [];
  for (const line of lines) {
    if (!line.trim()) continue;
    const parts = line.trim().split(/\s+/);
    const at = Date.parse(parts[0] ?? "");
    if (Number.isNaN(at) || at < since) continue;
    const kv: Record<string, string> = {};
    for (const tok of parts.slice(1)) {
      const i = tok.indexOf("=");
      if (i > 0) kv[tok.slice(0, i)] = tok.slice(i + 1);
    }
    if (!kv.role || !kv.harness) continue;
    out.push({
      at,
      role: kv.role,
      harness: kv.harness,
      transport: kv.transport ?? "headless",
      model: kv.model ?? "unknown",
      firstCtx: Number(kv.firstCtx) || 0,
      turns: Number(kv.turns) || 0,
      wallMs: Number(kv.wallMs) || 0,
      costUsd: kv.cost && kv.cost !== "-" ? Number(kv.cost) : null,
      rc: Number(kv.rc) || 0,
    });
  }
  return out;
}

const isPureWeb = (r: SubagentRun) =>
  r.hasWeb && !r.hasBash && !r.hasEdit && !r.hasMcp && !r.tools.some((t) => ["Read", "Grep", "Glob"].includes(t));

/** Sibling-plan rows (Plan 047: web-researcher). */
export const WEB_RESEARCHER_ROWS: DelegationRowDef[] = [
  {
    id: "web-isolation-rate",
    owner: "047-web-researcher",
    label: "Pure-web security isolation rate (web-researcher + web-fetch / pure-web runs)",
    compute: ({ runs }) => {
      const pureWeb = runs.filter(isPureWeb);
      const isolated = pureWeb.filter((r) => r.agentType === "web-researcher" || r.agentType === "web-fetch");
      const pct = pureWeb.length ? ((100 * isolated.length) / pureWeb.length).toFixed(1) : "0.0";
      return `${pct}% (${isolated.length}/${pureWeb.length})`;
    },
  },
  {
    id: "web-researcher-purity",
    owner: "047-web-researcher",
    label: "web-researcher tool-purity violations (any tool outside WebSearch, WebFetch)",
    compute: ({ runs }) => {
      const wr = runs.filter((r) => r.agentType === "web-researcher");
      const bad = wr.filter((r) => r.tools.some((t) => t !== "WebSearch" && t !== "WebFetch"));
      return `${bad.length} of ${wr.length} runs`;
    },
  },
  {
    id: "web-researcher-toolsearch",
    owner: "047-web-researcher",
    label: "ToolSearch hits in web-researcher / pure-web runs",
    compute: ({ runs }) => {
      const wr = runs.filter((r) => r.agentType === "web-researcher");
      const pureWeb = runs.filter(isPureWeb);
      return `web-researcher: ${wr.filter((r) => r.hasToolSearch).length}/${wr.length} · all pure-web: ${pureWeb.filter((r) => r.hasToolSearch).length}/${pureWeb.length}`;
    },
  },
  {
    id: "lead-web-bleed",
    owner: "047-web-researcher",
    label: "Lead direct WebSearch / WebFetch calls (>=10 KB fetches)",
    compute: ({ main }) =>
      `WebSearch ${main.directWebSearchCalls} · WebFetch ${main.directWebFetchCalls} (>=10 KB: ${main.largeWebFetchCalls10k})`,
  },
];

function learnedFiles(name: string): string[] {
  const logs = [learnedLog(process.cwd(), name)];
  const ld = join(claudeConfigDir(), "learned");
  if (existsSync(ld)) {
    for (const d of readdirSync(ld)) {
      const p = join(ld, d, name);
      if (existsSync(p)) logs.push(p);
    }
  }
  return [...new Set(logs)].filter(existsSync);
}

const sortAsc = (arr: number[]) => [...arr].sort((a, b) => a - b);

export function collectWindow(days: number): DelegationContext {
  const since = Date.now() - days * 86_400_000;
  const files = collectTranscripts(join(claudeConfigDir(), "projects"), days);

  const mainFirst: number[] = [];
  let directWebSearchCalls = 0;
  let directWebFetchCalls = 0;
  let largeWebFetchCalls10k = 0;
  const runs: SubagentRun[] = [];

  for (const f of files) {
    const isSub = basename(dirname(f)) === "subagents";
    let lines: string[];
    try { lines = readFileSync(f, "utf8").split("\n"); } catch { continue; }
    if (!isSub) {
      let first = 0, turns = 0;
      const seen = new Set<string>();
      const webFetchIds = new Set<string>();
      const seenTool = new Set<string>();
      for (const l of lines) {
        if (!l.includes('"assistant"') && !l.includes('"tool_result"')) continue;
        let o: any; try { o = JSON.parse(l); } catch { continue; }
        const m = o?.message;
        if (!m) continue;
        if (o.type === "assistant" && m.model !== "<synthetic>") {
          for (const b of Array.isArray(m.content) ? m.content : []) {
            if (b?.type === "tool_use" && b.id && !seenTool.has(b.id)) {
              seenTool.add(b.id);
              if (b.name === "WebSearch") directWebSearchCalls++;
              if (b.name === "WebFetch") { directWebFetchCalls++; webFetchIds.add(b.id); }
            }
          }
          const u = m.usage;
          if (u && !(m.id && seen.has(m.id))) {
            if (m.id) seen.add(m.id);
            const ctx = (u.input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0);
            if (ctx > 0) { if (!first) first = ctx; turns++; }
          }
        } else if (o.type === "user" && Array.isArray(m.content)) {
          for (const b of m.content) {
            if (b?.type === "tool_result" && webFetchIds.has(b.tool_use_id)) {
              const s = typeof b.content === "string" ? b.content : JSON.stringify(b.content ?? "");
              if (s.length >= 10_000) largeWebFetchCalls10k++;
            }
          }
        }
      }
      if (turns >= 2 && first > 0) mainFirst.push(first);
      continue;
    }
    let agentType = "internal-fork", isBuiltIn: boolean | undefined;
    const meta = f.replace(/\.jsonl$/, ".meta.json");
    if (existsSync(meta)) {
      try { const j = JSON.parse(readFileSync(meta, "utf8")); agentType = j.agentType ?? "unknown"; isBuiltIn = j.isBuiltIn; } catch {}
    }
    const parsed = parseSubagentTranscript(lines, agentType, isBuiltIn);
    if (parsed) runs.push(parsed);
  }

  const brakeLines = learnedFiles("haiku-brake.log").flatMap((p) => readFileSync(p, "utf8").split("\n"));
  const delLines = learnedFiles("delegation.log").flatMap((p) => readFileSync(p, "utf8").split("\n"));
  const sortedMain = sortAsc(mainFirst);

  return {
    days,
    main: {
      sessions: sortedMain.length,
      firstCtxP50: percentile(sortedMain, 0.5),
      firstCtxP90: percentile(sortedMain, 0.9),
      directWebSearchCalls,
      directWebFetchCalls,
      largeWebFetchCalls10k,
    },
    runs,
    brakeLog: summarizeBrakeLog(brakeLines),
    delegateRuns: parseDelegationLog(delLines, since),
  };
}

export function renderReport(ctx: DelegationContext, extraRows: DelegationRowDef[] = WEB_RESEARCHER_ROWS): string {
  const out: string[] = [];
  out.push(`=== Delegation Report (${ctx.days}d, generated ${new Date().toISOString().slice(0, 10)}) ===`);
  out.push(`Main sessions (>=2 turns): n=${ctx.main.sessions}, firstCtx p50=${ctx.main.firstCtxP50}, p90=${ctx.main.firstCtxP90}`);

  const byKey = new Map<string, SubagentRun[]>();
  for (const r of ctx.runs) {
    const k = `${r.agentType}|${r.modelFamily}`;
    byKey.set(k, [...(byKey.get(k) ?? []), r]);
  }
  out.push("\nagentType|model | n | firstCtx p50/p90 | compactions (%) | >100k msgs | hasBash | hasMcp | hasWeb");
  for (const [k, arr] of [...byKey.entries()].sort((a, b) => b[1].length - a[1].length)) {
    if (arr.length < 2 && !k.startsWith("web-fetch") && !k.startsWith("web-researcher")) continue;
    const comp = arr.reduce((s, r) => s + r.compactions, 0);
    const compRuns = arr.filter((r) => r.compactions > 0).length;
    const o100 = arr.reduce((s, r) => s + r.over100k, 0);
    const f = sortAsc(arr.map((r) => r.firstCtx));
    out.push(`${k} | ${arr.length} | ${percentile(f, 0.5)}/${percentile(f, 0.9)} | ${comp} (${compRuns} runs, ${Math.round((100 * compRuns) / arr.length)}%) | ${o100} | ${arr.filter((r) => r.hasBash).length} | ${arr.filter((r) => r.hasMcp).length} | ${arr.filter((r) => r.hasWeb).length}`);
  }

  for (const fam of ["haiku", "sonnet", "opus"]) {
    const cli = ctx.runs.filter((r) => r.agentType === "general-purpose" && r.modelFamily === fam && r.entrypoint === "cli");
    const desk = ctx.runs.filter((r) => r.agentType === "general-purpose" && r.modelFamily === fam && r.entrypoint !== "cli");
    const cls: Record<ToolClass, number> = { edit: 0, "bash-write": 0, mcp: 0, web: 0, "bash-ro": 0, "local-ro": 0 };
    for (const r of cli) cls[r.toolClass]++;
    const roTarget = cls["bash-ro"] + cls["local-ro"];
    const webRoute = cls["web"];
    const stateChanging = cls["edit"] + cls["bash-write"] + cls["mcp"];
    const cliFirst = sortAsc(cli.map((r) => r.firstCtx));
    out.push(`\ngeneral-purpose|${fam} CLI (n=${cli.length}, non-CLI=${desk.length}, CLI firstCtx p50=${percentile(cliFirst, 0.5)}):`);
    out.push(`  classes: edit=${cls.edit}, bash-write=${cls["bash-write"]}, mcp=${cls.mcp} | web=${cls.web} | bash-ro=${cls["bash-ro"]}, local-ro=${cls["local-ro"]}`);
    out.push(`  sum check: state/mcp=${stateChanging} + web=${webRoute} + local/bash-ro=${roTarget} = ${stateChanging + webRoute + roTarget} (n=${cli.length})`);
  }

  if (ctx.delegateRuns.length) {
    out.push("\ndelegate.ts runs (role|harness|model | n | firstCtx p50 | wallMs p50 | usd):");
    const byDel = new Map<string, DelegateLogEntry[]>();
    for (const d of ctx.delegateRuns) {
      const k = `${d.role}|${d.harness}|${d.model}`;
      byDel.set(k, [...(byDel.get(k) ?? []), d]);
    }
    for (const [k, arr] of [...byDel.entries()].sort((a, b) => b[1].length - a[1].length)) {
      const f = sortAsc(arr.map((x) => x.firstCtx));
      const w = sortAsc(arr.map((x) => x.wallMs));
      const cost = arr.reduce((s, x) => s + (x.costUsd ?? 0), 0);
      out.push(`  ${k} | ${arr.length} | ${percentile(f, 0.5)} | ${percentile(w, 0.5)} | $${cost.toFixed(4)}`);
    }
  }

  if (extraRows.length) {
    out.push("\nSibling-plan rows:");
    for (const row of extraRows) out.push(`  [${row.owner}] ${row.id}: ${row.compute(ctx)}`);
  }

  out.push("\nhaiku-brake.log (all-time):");
  for (const [k, v] of Object.entries(ctx.brakeLog).sort()) out.push(`  ${k}: ${v}`);
  return out.join("\n");
}

if (import.meta.main) {
  const argv = process.argv.slice(2);
  const daysIdx = argv.indexOf("--days");
  const rowsIdx = argv.indexOf("--rows");
  let rows: DelegationRowDef[] = [...WEB_RESEARCHER_ROWS];
  if (rowsIdx >= 0 && argv[rowsIdx + 1]) {
    const mod = await import(resolve(argv[rowsIdx + 1]));
    if (Array.isArray(mod.rows)) rows = [...rows, ...mod.rows];
    else if (Array.isArray(mod.default)) rows = [...rows, ...mod.default];
  }
  const days = daysIdx >= 0 ? Number(argv[daysIdx + 1]) || 14 : 14;
  console.log(renderReport(collectWindow(days), rows));
}
