#!/usr/bin/env bun
// bun run doctor [--fast] [--ci]
//
// One table that says whether the poneglyph layer is ON:
// sync status of the Claude layer and the Codex adapter, structural validation of
// .claude, the test suite, the always-loaded budget, and a privacy grep for company
// terms that must not live in this public repo. Exit 1 on any 🔴.
//
//   --fast   skip `bun test ./.claude/` (the slowest check)
//   --ci     skip machine-bound sync/session checks; local privacy terms are optional
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { compare, loadSnapshot, measure, ratchetedSnapshotTotal, slack, total } from "./lib/budget";
import { detectHosts, realProbe } from "./lib/hosts";
import { check, type Report } from "./check-config";
import { globalIndexOver, lintEstate, slugOf, summarizeEstate } from "./lib/memory-estate";
import { collectTranscripts, contextRow, loadTranscripts, summarizeContext } from "./usage-profile";
import { defaultSkillDirs, knownSkills, loadSkillTurns, skillsRow, summarizeSkills, windowStart } from "./skill-usage";
import { complianceRow, loadComplianceTurns, summarizeCompliance } from "./compliance";
import { claudeConfigDir, globalMemoryDir } from "../hooks/lib/paths";
import { runLogDir, type RunRecord } from "../hooks/lib/run-log";
import { enabledPluginRoots, MOD_ROUTER } from "../hooks/prompt-router";
import { MAIN_MODELS } from "../../plugins/log-pose/hooks/core";
import { repoMemoryDir } from "../hooks/lib/memory-note";
import { loadEstates, readDir, stemsOf } from "./memory-audit";
import { daysSinceConsolidation, machineMemoryRow } from "./lib/memory-health";

export type Status = "🟢" | "🟡" | "🔴";
export interface Check {
  name: string;
  status: Status;
  detail: string;
}

const here = dirname(fileURLToPath(import.meta.url));
const REPO = join(here, "..", "..");

// --- pure helpers (unit-tested) -----------------------------------------------

// Each sync engine prints one row per entry, and a row STARTS with its state: the word "missing"
// inside a sentence must not turn the doctor red.
const syncRows = (output: string) => output.split(/\r?\n/).map((l) => l.trim()).filter((l) => /^(?:🟢|🟡|🔴|(?:linked|missing|stale|conflict|local)\s)/.test(l));

export function summarizeSyncOutput(output: string): string {
  const rows = syncRows(output);
  if (!rows.length) return output.trim().split(/\r?\n/)[0] || "no output";
  const bad = rows.filter((r) => !/^(?:🟢|linked)/.test(r)).length;
  return bad ? `${bad} of ${rows.length} entries not 🟢` : `${rows.length} entries 🟢`;
}

export function statusFromSyncOutput(output: string, exitCode = 0): Status {
  const rows = syncRows(output);
  const unverified = exitCode === 2 && rows.some((r) => r.startsWith("🟡 settings.json: not validated"));
  if ((exitCode !== 0 && !unverified) || !rows.length || rows.some((r) => !/^(?:🟢|🟡|linked)/.test(r))) return "🔴";
  return rows.some((r) => r.startsWith("🟡")) ? "🟡" : "🟢";
}

/** Installed is not executed: the hooks each installed host really ran since `since`, from run-log.ts. */
export function summarizeHookRuns(log: string, hosts: string[], since: number): { status: Status; detail: string } {
  const runs = new Map(hosts.map((host) => [host, { n: 0, errors: 0 }]));
  for (const line of log.split("\n")) {
    let r: RunRecord;
    try { r = JSON.parse(line); } catch { continue; }
    const host = runs.get(r?.host);
    if (!host || !(Date.parse(r.at) >= since)) continue;
    host.n++;
    if (r.outcome === "error") host.errors++;
  }
  const detail = [...runs].map(([host, r]) => (r.n ? `${host} ${r.n}${r.errors ? ` (${r.errors} failed)` : ""}` : `${host} none (not used, or its hooks are not trusted)`)).join(" · ");
  return { status: [...runs.values()].some((r) => r.errors > r.n / 20) ? "🟡" : "🟢", detail };
}

// A green suite needs three things: exit code 0, the runner's own
// "Ran N tests" line (a run that aborted early prints no total), and zero failures.
export function summarizeTests(output: string, exitCode = 0): { status: Status; detail: string } {
  // Parse the runner's contiguous footer, not test names or an earlier run.
  const footer = [...output.matchAll(/^[ \t]*(\d+) pass[ \t]*\r?\n((?:[ \t]*\d+ (?:skip|todo)[ \t]*\r?\n)*)[ \t]*(\d+) fail[ \t]*\r?\n(?:[ \t]*\d+ expect\(\) calls[ \t]*\r?\n)?Ran (\d+) tests?\b[^\r\n]*/gm)].at(-1);
  const pass = Number(footer?.[1] ?? NaN);
  const fail = Number(footer?.[3] ?? NaN);
  const ran = Number(footer?.[4] ?? NaN);
  if (exitCode !== 0) return { status: "🔴", detail: `bun test exited ${exitCode}${fail > 0 ? `, ${fail} fail / ${pass} pass` : ""}` };
  const lastRun = [...output.matchAll(/^Ran \d+ tests?\b[^\r\n]*/gm)].at(-1);
  if (!lastRun) return { status: "🔴", detail: "no 'Ran N tests' line, the run did not complete" };
  const skipped = [...(footer?.[2] ?? "").matchAll(/(\d+) (?:skip|todo)/g)].reduce((n, m) => n + Number(m[1]), 0);
  if (!footer || footer.index! + footer[0].lastIndexOf("Ran ") !== lastRun.index || !ran || pass + fail + skipped !== ran) return { status: "🔴", detail: "invalid or inconsistent test summary" };
  if (fail > 0) return { status: "🔴", detail: `${fail} fail / ${pass} pass (${ran} tests)` };
  if (!pass) return { status: "🔴", detail: "no tests passed; skipped tests are not verification" };
  return { status: "🟢", detail: `${pass} pass (${ran} tests)` };
}

export function summarizeValidate(output: string, exitCode = 0): { status: Status; detail: string } {
  return exitCode === 0 && /Validation passed/.test(output)
    ? { status: "🟢", detail: "claude plugin validate .claude passed" }
    : { status: "🔴", detail: "Native plugin validation failed or returned no recognized result." };
}

export function summarizeConfig(report: Report): { status: Status; detail: string } {
  const errors = report.findings.filter(f => f.severity === "error").length;
  const warnings = report.findings.length - errors;
  const privacyUnchecked = report.findings.some(f => f.rule === "privacy.unchecked");
  return {
    status: errors ? "🔴" : warnings ? "🟡" : "🟢",
    detail: `${report.skills} skills, ${errors} errors, ${warnings} warnings; ${privacyUnchecked ? "corporate privacy unchecked" : "local privacy policy checked"}. Run bun run check:config for redacted details.`,
  };
}

// Log Pose sets the effort only of its MAIN_MODELS: a new main model runs unmanaged, and the mod's
// own log shows nothing wrong (Opus 5.6 did for its first days).
export function summarizeEffortModels(models: string[], managed: readonly string[] = MAIN_MODELS): { status: Status; detail: string } {
  const counts = new Map<string, number>();
  for (const m of models) if (/^claude-(?:opus|fable)-/.test(m) && !managed.includes(m)) counts.set(m, (counts.get(m) ?? 0) + 1);
  if (!counts.size) return { status: "🟢", detail: "every Opus/Fable model used gets its effort from Log Pose" };
  const list = [...counts].map(([m, n]) => `${m} (${n} messages)`).join(", ");
  return { status: "🟡", detail: `${list} not in Log Pose's MAIN_MODELS: its effort is not managed; add it there and to CLAUDE_DESIRED and settings.global.json` };
}

// Hosts installed past the version whose changes were last reviewed: the marks of
// harness-config `references/lookup.md`. `installed` maps a source to its `--version` output.
export function summarizeUpstream(lookup: string, installed: Record<string, string>): Omit<Check, "name"> {
  const version = (text: string) => /\d+\.\d+\.\d+/.exec(text)?.[0];
  const newer = (a: string, b: string) => {
    const [x, y] = [a, b].map((v) => v.split(".").map(Number));
    const i = x!.findIndex((n, k) => n !== y![k]);
    return i >= 0 && x![i]! > y![i]!;
  };
  const marks = new Map([...lookup.matchAll(/^\| `([a-z-]+)` \|[^|]*\|([^|]*)\|/gm)].map((m) => [m[1]!, version(m[2]!)]));
  const pairs = Object.entries(installed).map(([source, out]) => ({ source, mark: marks.get(source), now: version(out) }));
  const behind = pairs.filter((p) => p.mark && p.now && newer(p.now, p.mark));
  const unread = pairs.filter((p) => !p.mark || !p.now).map((p) => p.source);
  const detail = [
    behind.length ? `${behind.map((p) => `${p.source} ${p.mark} → ${p.now}`).join(", ")}: changes not reviewed, ask harness-config "ponme al día"` : "",
    unread.length ? `not compared: ${unread.join(", ")}` : "",
  ].filter(Boolean).join("; ");
  return { status: detail ? "🟡" : "🟢", detail: detail || "every installed host was reviewed up to its version" };
}

// Not a check row with a hardcoded 🟡: a status that can never change is
// not a check, it just teaches the eye to skip the one colour the other rows warn with. The
// caveat is true and stays printed, as a note under the table, carrying no semaphore.
export const NATIVE_EVIDENCE_NOTE =
  "Note: these are configuration checks. They do not establish Codex hook trust, model activation, or MCP connectivity, inspect the native UI and report those gates separately.";

// A cell is one line: a backslash first, so `\|` stays a literal, then the pipe, then line breaks.
const cellText = (s: string) => s.replace(/\\/g, "\\\\").replace(/\|/g, "\\|").replace(/\r?\n/g, " ");

export const renderChecks = (checks: Check[]) =>
  ["| Check | Estado | Detalle |", "|---|---|---|", ...checks.map((c) => `| ${cellText(c.name)} | ${c.status} | ${cellText(c.detail)} |`)].join("\n");

function machineMemoryRowNow(): Omit<Check, "name"> {
  try {
    return machineMemoryRow(loadEstates().map((e) => e.health), daysSinceConsolidation(), slugOf(REPO));
  } catch (e) {
    return { status: "🟡", detail: `memory estates unreadable: ${(e as Error).message}` };
  }
}

// Reads the estate off disk and turns it into a row. Absence is not a defect; an estate with
// memories but no index is, because the index is what makes them reachable.
function readEstate(dir: string, external: ReadonlySet<string> = new Set(), global = false): Omit<Check, "name"> {
  try {
    if (!existsSync(dir)) return { status: "🟡", detail: global ? "no global memory directory" : "no memory directory for this repository" };
    const names = readdirSync(dir).filter((f) => f.endsWith(".md"));
    const index = names.includes("MEMORY.md");
    if (!index) {
      return names.length
        ? { status: "🔴", detail: `${names.length} memory file(s) and no MEMORY.md, nothing is reachable from the index` }
        : { status: "🟡", detail: "memory directory is empty" };
    }
    const files = names.filter((f) => f !== "MEMORY.md").map((f) => ({ name: f, text: readFileSync(join(dir, f), "utf8") }));
    const report = lintEstate(readFileSync(join(dir, "MEMORY.md"), "utf8"), files, external);
    const row = summarizeEstate(report);
    const over = global ? globalIndexOver(report) : null;
    return over && row.status === "🟢" ? { status: "🟡", detail: `${over} (${row.detail})` } : row;
  } catch (e) {
    return { status: "🔴", detail: `estate unreadable: ${(e as Error).message}` };
  }
}

export function exitCodeFor(checks: Check[]): number {
  return checks.some((c) => c.status === "🔴") ? 1 : 0;
}

// --- runners ------------------------------------------------------------------

async function run(cmd: string[], cwd = REPO, env: Record<string, string> = {}): Promise<{ out: string; code: number }> {
  try {
    const proc = Bun.spawn(cmd, { cwd, env: { ...process.env, ...env }, stdout: "pipe", stderr: "pipe", stdin: "ignore" });
    const [o, e] = await Promise.all([new Response(proc.stdout as ReadableStream).text(), new Response(proc.stderr as ReadableStream).text()]);
    const code = await proc.exited;
    return { out: `${o}\n${e}`, code };
  } catch (error) {
    return { out: `not runnable: ${error instanceof Error ? error.message : String(error)}`, code: 127 };
  }
}

async function main(): Promise<void> {
  const argv = process.argv.slice(2);
  const fast = argv.includes("--fast");
  const ci = argv.includes("--ci");
  const checks: Check[] = [];

  // Same detector as /sync-poneglyph: a host that is not installed is skipped, not red.
  const hosts = new Map(detectHosts(realProbe()).map((h) => [h.name, h]));
  const skipped = (name: string): Check => ({ name, status: "🟡", detail: "not installed on this machine, skipped" });
  if (!ci) {
    const adapters = [...hosts.values()].flatMap((h) => (h.name === "codex" ? h.targets : [""]).map((profile) => ({ ...h, profile })));
    checks.push(...await Promise.all(adapters.map(async ({ name: host, installed, profile }): Promise<Check> => {
      const name = `Sync, ${host}${profile && ` (${profile})`}`;
      if (!installed) return skipped(name);
      const { out, code } = await run(["bun", `.claude/scripts/sync-${host}.ts`, "--status"], REPO, profile ? { CODEX_HOME: profile } : {});
      return { name, status: statusFromSyncOutput(out, code), detail: summarizeSyncOutput(out) };
    })));
    const sources = { "claude-code": "claude", codex: "codex", grok: "grok", antigravity: "agy", freehand: "freehand" } as const;
    const present = Object.entries(sources).filter(([, host]) => hosts.get(host)!.installed);
    const versions = await Promise.all(present.map(async ([source, host]) => [source, (await run([host, "--version"])).out] as const));
    const lookup = readFileSync(join(REPO, ".claude/skills/harness-config/references/lookup.md"), "utf8");
    checks.push({ name: "Upstream changes reviewed", ...summarizeUpstream(lookup, Object.fromEntries(versions)) });
  }

  if (hosts.get("claude")!.cli) {
    const v = await run(["claude", "plugin", "validate", ".claude"]);
    checks.push({ name: "Structure (claude plugin validate)", ...summarizeValidate(v.out, v.code) });
  } else checks.push({ name: "Structure (claude plugin validate)", status: "🟡", detail: "claude CLI not on PATH, structural validation skipped" });

  if (!fast) {
    const t = await run(["bun", "test", "./.claude/"]);
    checks.push({ name: "Suite (bun test ./.claude/)", ...summarizeTests(t.out, t.code) });
    const tc = await run(["bun", "run", "typecheck"]);
    const tcErrors = (tc.out.match(/error TS\d+/g) ?? []).length;
    checks.push({ name: "Types (bun run typecheck)", status: tc.code === 0 ? "🟢" : "🔴", detail: tc.code === 0 ? "no type errors" : tcErrors ? `${tcErrors} type errors` : `tsc exited ${tc.code}` });
  } else {
    checks.push({ name: "Suite (bun test ./.claude/)", status: "🟡", detail: "skipped (--fast)" });
    checks.push({ name: "Types (bun run typecheck)", status: "🟡", detail: "skipped (--fast)" });
  }

  const snapshot = loadSnapshot(join(here, "lib"));
  const m = measure(REPO);
  if (!snapshot) {
    checks.push({ name: "Always-loaded budget", status: "🟡", detail: `${total(m.alwaysLoaded)} B, no snapshot, bun .claude/scripts/budget.ts --update` });
  } else {
    const viol = compare(m, snapshot);
    const unlocked = slack(m, snapshot).reduce((sum, x) => sum + x.snapshot - x.current, 0);
    const within = `${total(m.alwaysLoaded)} B ≤ snapshot ${ratchetedSnapshotTotal(m, snapshot)} B (ratchet 0 %)`;
    checks.push({
      name: "Always-loaded budget",
      status: viol.length ? "🔴" : unlocked ? "🟡" : "🟢",
      detail: viol.length ? viol.map((x) => `${x.key} ${x.snapshot}→${x.current}`).join("; ") : unlocked ? `${unlocked} B unlocked, bun .claude/scripts/budget.ts --tighten` : within,
    });
  }

  try {
    const report = check(REPO).report;
    checks.push({ name: "Configuration and privacy", ...summarizeConfig(report) });
  } catch {
    checks.push({ name: "Configuration and privacy", status: "🔴", detail: "Validation could not complete; private details withheld." });
  }

  if (!ci) {
    // Shape of the spend across every project on this machine: the ceiling is 300k by
    // default (`autoCompactWindow`), so messages above it are the sessions that cost.
    const weekFiles = collectTranscripts(join(claudeConfigDir(), "projects"), 7);
    const weekTranscripts = loadTranscripts(weekFiles);
    checks.push({ name: "Context (7d, this machine)", ...contextRow(summarizeContext(weekTranscripts)) });
    if (enabledPluginRoots(REPO).some((p) => p.name === MOD_ROUTER)) {
      checks.push({ name: "Log Pose models (7d, this machine)", ...summarizeEffortModels(weekTranscripts.flatMap((t) => t.messages.map((m) => m.model))) });
    }
    const runLogs = runLogDir();
    // Two months: a week can begin in the previous one.
    const recent = runLogs && existsSync(runLogs) ? readdirSync(runLogs).filter((f) => f.endsWith(".jsonl")).sort().slice(-2).map((f) => readFileSync(join(runLogs, f), "utf8")).join("\n") : "";
    checks.push({ name: "Hooks seen running (7d)", ...summarizeHookRuns(recent, [...hosts.values()].filter((h) => h.installed).map((h) => h.name), windowStart(7)) });
    // Whether router candidates get followed and which skills the user still has to name (skill-usage.ts).
    checks.push({ name: "Skills (7d, this machine)", ...skillsRow(summarizeSkills(loadSkillTurns(weekFiles, windowStart(7)), knownSkills(defaultSkillDirs()))) });
    // How often the doctrine and the style are followed, by deterministic rule checks (compliance.ts).
    const ruleTurns = loadComplianceTurns(weekFiles, windowStart(7));
    checks.push({ name: "Rule compliance (7d, this machine)", ...complianceRow(summarizeCompliance(ruleTurns), ruleTurns.length) });

    // The index is the only part of the estate loaded into every session, so its size is
    // reported here rather than by budget.ts, which measures the repo and never sees it.
    // An estate with files but no index is broken, not absent: everything past the index is
    // unreachable. A read that throws is reported in its own row, never allowed to abort the table.
    // The global estate loads in every repository, so a repository note may link its slugs.
    const globalDir = globalMemoryDir();
    const globalStems = stemsOf(readDir(globalDir));
    checks.push({ name: "Memory estate", ...readEstate(repoMemoryDir(REPO), globalStems) });
    checks.push({ name: "Global memory estate", ...readEstate(globalDir, new Set(), true) });
    // Native memory writes skip memory.ts's guards, so wear shows up machine-wide, never red.
    checks.push({ name: "Memory, this machine", ...machineMemoryRowNow() });
  }

  console.log(`${renderChecks(checks)}\n\n${NATIVE_EVIDENCE_NOTE}`);
  process.exit(exitCodeFor(checks));
}

if (import.meta.main) {
  main().catch((e) => {
    console.error(e);
    process.exit(1);
  });
}
