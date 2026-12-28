#!/usr/bin/env bun
// bun run doctor [--fast] [--ci] [--md <file>]
//
// One table that says whether the poneglyph layer is ON:
// sync status of the Claude layer and the Codex adapter, structural validation of
// .claude, the test suite, the always-loaded budget, and a privacy grep for company
// terms that must not live in this public repo. Exit 1 on any 🔴.
//
//   --fast   skip `bun test ./.claude/` (the slowest check)
//   --ci     skip machine-bound sync/session checks; local privacy terms are optional
//   --md F   also write the table as markdown to F (input for the html-report skill)
//
// Outside --ci and --fast, each 🟡/🔴 finding gets a short stable id and a Seguimiento
// cell (🆕 first seen < 24 h ago, ⏳ N d open); findings resolved in the last 7 days are
// listed under the table. The ledger lives per checkout in ~/.claude/doctor/<slug>.json.
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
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
import { enabledPluginRoots, MOD_ROUTER } from "../hooks/prompt-router";
import { MAIN_MODELS } from "../../plugins/log-pose/hooks/core";
import { repoMemoryDir } from "../hooks/lib/memory-note";
import { loadEstates, readDir, stemsOf } from "./memory-audit";
import { CONSOLIDATION_DAYS, daysSinceConsolidation, estateHealth, machineMemoryRow, type EstateHealthInput } from "./lib/memory-health";
import type { EstateReport } from "./lib/memory-estate";

export type Status = "🟢" | "🟡" | "🔴";
// The ledger ids hash `name`: renaming a check restarts its findings as 🆕, and the old
// entries are dropped 7 days after they were last seen.
export interface Check {
  name: string;
  status: Status;
  detail: string;
  /** Finding keys, built from the full data, never from the printed detail; no private data. */
  keys?: string[];
  /** The row was skipped, unreadable or excluded: it neither records nor resolves findings. */
  untracked?: true;
}

const here = dirname(fileURLToPath(import.meta.url));
const REPO = join(here, "..", "..");

// --- pure helpers (unit-tested) -----------------------------------------------


// sync-claude / sync-codex print one status line per item; the worst icon wins.
export function summarizeSyncOutput(output: string): Check["detail"] & string {
  const icons = output.match(/🟢|🟡|🔴|⚪/g) ?? [];
  if (!icons.length) return "no recognized sync inventory";
  const bad = icons.filter((i) => i !== "🟢").length;
  return bad === 0 ? `${icons.length} items 🟢` : `${bad}/${icons.length} items not 🟢`;
}

// Row-anchored on purpose: a row STARTS with its status, sync-claude
// prints "🔴 …" / "STALE symlink", sync-codex prints "missing  <path>". The bare word
// "missing" inside a detail sentence must not turn the doctor red.
export function statusFromSyncOutput(output: string, exitCode = 0): Status {
  const unverified = exitCode === 2 && /^🟡 settings\.json: not validated/m.test(output);
  if ((exitCode !== 0 && !unverified) || !/^\s*(?:🟢|🟡|🔵|🔴|⚪|linked\s|missing\s|stale\s|conflict\s|local\s)/m.test(output)) return "🔴";
  let worst: Status = "🟢";
  for (const raw of output.split(/\r?\n/)) {
    const line = raw.trim();
    if (/^(🔴|❌|missing\b|stale\b|conflict\b|local\b)/.test(line) || /REJECTED|STALE symlink/.test(line) || /^⚪ .*: does not exist$/.test(line)) return "🔴";
    // 🔵 is sync-claude's "local folder/file": the entry exists but is NOT linked, so the
    // layer is not what the repository says it is. An unlinked local copy must not read as green.
    if (/^(🟡|🔵|⚪)/.test(line)) worst = "🟡";
  }
  return worst;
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

// Sessions started today under this project, grouped by the first model seen in each
// transcript. 82 in one day, 44 Opus + 29 Fable, is what this row exists
// to make visible before the quota does.
const SESSIONS_PER_DAY_WARN = 20;
export function summarizeSessions(models: string[], warnAt = SESSIONS_PER_DAY_WARN): { status: Status; detail: string } {
  const counts = new Map<string, number>();
  for (const m of models) counts.set(m, (counts.get(m) ?? 0) + 1);
  const expensive = [...counts.entries()].filter(([m]) => /fable|opus/i.test(m)).reduce((a, [, n]) => a + n, 0);
  const parts = [...counts.entries()].sort((a, b) => b[1] - a[1]).map(([m, n]) => `${m.replace(/^claude-/, "").replace(/-\d{8}$/, "")} ${n}`);
  const detail = `${models.length} sessions today${parts.length ? ` (${parts.join(" · ")})` : ""}`;
  const status: Status = models.length > warnAt || (expensive > 0 && models.length > 5) ? "🟡" : "🟢";
  return { status, detail: status === "🟡" ? `${detail}, headless runs are spawns: explicit cheap tier, permission for the top tier (lessons G13)` : detail };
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
export function summarizeUpstream(lookup: string, installed: Record<string, string>): Pick<Check, "status" | "detail" | "keys"> {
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
  return { status: detail ? "🟡" : "🟢", detail: detail || "every installed host was reviewed up to its version", keys: behind.map((p) => p.source) };
}

// Not a check row with a hardcoded 🟡: a status that can never change is
// not a check, it just teaches the eye to skip the one colour the other rows warn with. The
// caveat is true and stays printed, as a note under the table, carrying no semaphore.
export const NATIVE_EVIDENCE_NOTE =
  "Note: these are configuration checks. They do not establish Codex hook trust, model activation, or MCP connectivity, inspect the native UI and report those gates separately.";

/** A `|` inside a cell would end it and shift the row. */
// A cell is one line: a backslash first, so `\|` stays a literal, then the pipe, then line breaks.
const cellText = (s: string) => s.replace(/\\/g, "\\\\").replace(/\|/g, "\\|").replace(/\r?\n/g, " ");

export function renderChecks(checks: Check[], view?: LedgerView): string {
  if (!view) return ["| Check | Estado | Detalle |", "|---|---|---|", ...checks.map((c) => `| ${cellText(c.name)} | ${c.status} | ${cellText(c.detail)} |`)].join("\n");
  const cell = (name: string) => {
    const open = view.rows[name] ?? [];
    const shown = open.slice(0, 3).map((f) => `${f.age ? `⏳ ${f.age} d` : "🆕"} ${f.id}`);
    return [...shown, ...(open.length > 3 ? [`+${open.length - 3}`] : [])].join(" · ");
  };
  return ["| Check | Estado | Detalle | Seguimiento |", "|---|---|---|---|", ...checks.map((c) => `| ${cellText(c.name)} | ${c.status} | ${cellText(c.detail)} | ${cell(c.name)} |`)].join("\n");
}

// --- finding ledger (pure) ----------------------------------------------------

const DAY_MS = 86_400_000;
const RESOLVED_DAYS = 7;
const hex = (s: string, len = 6) => createHash("sha256").update(s).digest("hex").slice(0, len);
const hex6 = (s: string) => hex(s);

/** 6 hex chars; `updateLedger` passes a longer `len` only to step around a collision. */
export const findingId = (name: string, key: string, len = 6): string => hex(`${name}\0${key}`, len);

/** Drops a leading count only (`3 entries point at x.md` → `# entries point at x.md`): other
 *  digits belong to identifiers such as `notes-2026-12.md`. */
export const normalizeKey = (s: string): string => s.replace(/^\d+ /, "# ");

export function rowKeys(c: Check): string[] {
  if (c.status === "🟢" || c.untracked) return [];
  const keys = [...new Set(c.keys ?? [])];
  return keys.length ? keys : [c.name];
}

export function estateKeys(report: EstateReport, global = false): string[] {
  const keys = report.findings.map((f) => `${f.file}: ${normalizeKey(f.message)}`);
  return global && globalIndexOver(report) ? [...keys, "global-over"] : keys;
}

const REASON_TOKENS: [RegExp, string][] = [[/^\d+ lint error/, "lint"], [/^orphan\b/, "orphan"], [/^index \d+ B over/, "index-over"], [/^global index over/, "global-over"]];

/** One key per estate and reason of `estateHealth`, one per wide topic file, plus a stale consolidation.
 *  The estates are other repositories' memory, so slugs, file names and free-text reasons enter
 *  the key only as hashes: the key is printed with --md. */
export function machineMemoryKeys(estates: EstateHealthInput[], days: number | null): string[] {
  const keys = estates.flatMap((e) => {
    const estate = `estate#${hex6(e.slug)}`;
    return estateHealth(e).flatMap((why) => {
      const topics = why.match(/^\d+ topic file\(s\) over \d+ B: (.+)$/);
      if (topics) return topics[1].split(", ").map((f) => `${estate}: topic#${hex6(f)}`);
      return [`${estate}: ${REASON_TOKENS.find(([re]) => re.test(why))?.[1] ?? `reason#${hex6(normalizeKey(why))}`}`];
    });
  });
  return days === null || days > CONSOLIDATION_DAYS ? [...keys, "consolidation"] : keys;
}

export const budgetKeys = (viol: { key: string }[], unlocked: number): string[] => (viol.length ? viol.map((x) => x.key) : unlocked ? ["slack"] : []);

/** Rule plus a hash of the path: the key is printed with --md, so neither path nor message enters it. */
export const configKeys = (report: Report): string[] => report.findings.map((f) => `${f.rule}#${hex6(f.path)}`);

/** Rule ids under the threshold, read off `complianceRow`'s detail (`C-READS 20 %`). */
export const complianceKeys = (detail: string): string[] => [...detail.matchAll(/\b([A-Z]+(?:-[A-Z0-9]+)+) \d+ %/g)].map((m) => m[1]);

export interface LedgerEntry { check: string; key: string; status: Status; firstSeen: string; lastSeen: string; resolvedAt: string | null }
export interface Ledger { version: 1; findings: Record<string, LedgerEntry> }
export interface LedgerView {
  /** Open findings per check name, oldest first; `age` in whole days since first seen. */
  rows: Record<string, { id: string; age: number }[]>;
  /** Findings resolved in the last 7 days, most recent first. */
  resolved: { id: string; check: string; key: string; days: number }[];
}

/** Everything derives from stored timestamps and `now`, never from "the previous run": agents run
 *  doctor often and would use up the 🆕 before the user sees it. */
export function updateLedger(prev: Ledger, checks: Check[], now: number): { next: Ledger; view: LedgerView } {
  const iso = new Date(now).toISOString();
  // A warning row that fell back to its name (its key parser matched nothing) cannot say which
  // earlier findings went away, so it resolves none of them.
  const fellBack = (c: Check) => c.status !== "🟢" && !new Set(c.keys ?? []).size;
  const evaluated = new Set(checks.filter((c) => !c.untracked && !fellBack(c)).map((c) => c.name));
  const present = new Set(checks.map((c) => c.name));
  const next: Ledger = { version: 1, findings: {} };
  const current = new Set<string>();
  // An open finding keeps the id it was given; a new one takes the 6-char id unless another
  // finding already holds it, then a longer prefix of the same hash.
  const openIds = new Map<string, string>();
  for (const [id, e] of Object.entries(prev.findings)) if (e.resolvedAt === null) openIds.set(`${e.check}\0${e.key}`, id);
  const idFor = (name: string, key: string): string => {
    const kept = openIds.get(`${name}\0${key}`);
    if (kept && !next.findings[kept]) return kept;
    const other = (id: string) => { const e = next.findings[id] ?? prev.findings[id]; return !!e && (e.check !== name || e.key !== key); };
    let len = 6;
    while (other(findingId(name, key, len)) && len < 64) len += 2;
    return findingId(name, key, len);
  };
  for (const c of checks) {
    for (const key of rowKeys(c)) {
      const id = idFor(c.name, key);
      const old = prev.findings[id];
      current.add(id);
      next.findings[id] = old && old.resolvedAt === null
        ? { ...old, status: c.status, lastSeen: iso }
        : { check: c.name, key, status: c.status, firstSeen: iso, lastSeen: iso, resolvedAt: null };
    }
  }
  for (const [id, e] of Object.entries(prev.findings)) {
    if (current.has(id)) continue;
    if (e.resolvedAt !== null) {
      if (now - Date.parse(e.resolvedAt) <= RESOLVED_DAYS * DAY_MS) next.findings[id] = e;
    } else if (evaluated.has(e.check)) next.findings[id] = { ...e, resolvedAt: iso };
    else if (present.has(e.check) || now - Date.parse(e.lastSeen) <= RESOLVED_DAYS * DAY_MS) next.findings[id] = e;
  }
  // A clock set back would give negative ages; they read as today.
  const days = (at: string) => Math.max(0, Math.floor((now - Date.parse(at)) / DAY_MS));
  const view: LedgerView = { rows: {}, resolved: [] };
  const entries = Object.entries(next.findings).sort(([a, x], [b, y]) => x.firstSeen.localeCompare(y.firstSeen) || a.localeCompare(b));
  for (const [id, e] of entries) {
    if (e.resolvedAt !== null) view.resolved.push({ id, check: e.check, key: e.key, days: days(e.resolvedAt) });
    else if (current.has(id)) (view.rows[e.check] ??= []).push({ id, age: days(e.firstSeen) });
  }
  view.resolved.sort((a, b) => a.days - b.days || a.id.localeCompare(b.id));
  return { next, view };
}

export function renderResolved(view: LedgerView): string {
  if (!view.resolved.length) return "";
  return [`Resueltos (${RESOLVED_DAYS} d):`, ...view.resolved.map((r) => `✔ ${r.days ? `hace ${r.days} d` : "hoy"} · ${r.id} · ${r.check}: ${r.key}`)].join("\n");
}

// --- finding ledger (I/O) -----------------------------------------------------

const emptyLedger = (): Ledger => ({ version: 1, findings: {} });

/** A missing file is a fresh ledger; an unreadable one is moved aside to `.corrupt`. Never throws. */
/** readFailed: the file exists but could not be read, so saving over it would erase its history. */
export function loadLedger(path: string): { ledger: Ledger; note?: string; readFailed?: true } {
  if (!existsSync(path)) return { ledger: emptyLedger(), note: "Ledger nuevo: todos los avisos salen como 🆕." };
  try {
    const raw = JSON.parse(readFileSync(path, "utf8"));
    if (raw?.version === 1 && raw.findings && typeof raw.findings === "object" && !Array.isArray(raw.findings)) return { ledger: raw as Ledger };
  } catch (e) {
    if (!(e instanceof SyntaxError)) return { ledger: emptyLedger(), note: `Ledger no legible (${(e as Error).message}); seguimiento sin historial y sin guardar.`, readFailed: true };
  }
  try {
    renameSync(path, `${path}.corrupt`);
    return { ledger: emptyLedger(), note: `Ledger ilegible, movido a ${path}.corrupt: todos los avisos salen como 🆕.` };
  } catch (e) {
    // Still on disk and unread: saving would overwrite the only copy.
    return { ledger: emptyLedger(), note: `Ledger ilegible y no se pudo apartar (${(e as Error).message}); seguimiento sin guardar.`, readFailed: true };
  }
}

/** Atomic: write a sibling temp file, then rename over the ledger. */
export function saveLedger(path: string, ledger: Ledger): void {
  mkdirSync(dirname(path), { recursive: true });
  const tmp = `${path}.${process.pid}.tmp`;
  try {
    writeFileSync(tmp, `${JSON.stringify(ledger, null, 2)}\n`);
    renameSync(tmp, path);
  } catch (e) {
    rmSync(tmp, { force: true });
    throw e;
  }
}

/** The ledger is machine state: --ci and --fast neither read nor write it. */
export const tracksLedger = (argv: string[]): boolean => !argv.includes("--ci") && !argv.includes("--fast");

/** Load, update and save the ledger; any failure becomes a note under the table and never stops doctor. */
export function trackLedger(path: string, checks: Check[], now: number): { view?: LedgerView; notes: string[] } {
  const loaded = loadLedger(path);
  const notes = loaded.note ? [loaded.note] : [];
  let updated: ReturnType<typeof updateLedger>;
  try {
    updated = updateLedger(loaded.ledger, checks, now);
  } catch (e) {
    return { notes: [...notes, `Ledger con entradas inválidas (${(e as Error).message}); seguimiento omitido y fichero sin tocar.`] };
  }
  if (!loaded.readFailed) {
    try {
      saveLedger(path, updated.next);
    } catch (e) {
      notes.push(`Ledger no guardado (${(e as Error).message}).`);
    }
  }
  return { view: updated.view, notes };
}

function machineMemoryRowNow(): Pick<Check, "status" | "detail" | "keys" | "untracked"> {
  try {
    const estates = loadEstates().map((e) => e.health);
    const days = daysSinceConsolidation();
    return { ...machineMemoryRow(estates, days, slugOf(REPO)), keys: machineMemoryKeys(estates, days) };
  } catch (e) {
    return { status: "🟡", detail: `memory estates unreadable: ${(e as Error).message}`, untracked: true };
  }
}

// Reads the estate off disk and turns it into a row. Absence is not a defect; an estate with
// memories but no index is, because the index is what makes them reachable.
function readEstate(dir: string, external: ReadonlySet<string> = new Set(), global = false): Pick<Check, "status" | "detail" | "keys" | "untracked"> {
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
    const keys = estateKeys(report, global);
    return over && row.status === "🟢" ? { status: "🟡", detail: `${over} (${row.detail})`, keys } : { ...row, keys };
  } catch (e) {
    return { status: "🔴", detail: `estate unreadable: ${(e as Error).message}`, untracked: true };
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
  const mdIdx = argv.indexOf("--md");
  const mdFile = mdIdx >= 0 ? argv[mdIdx + 1] : undefined;
  const checks: Check[] = [];

  // Same detector as /sync-poneglyph: a host that is not installed is skipped, not red.
  const hosts = new Map(detectHosts(realProbe()).map((h) => [h.name, h]));
  const skipped = (name: string): Check => ({ name, status: "🟡", detail: "not installed on this machine, skipped", untracked: true });
  if (!ci) {
    if (hosts.get("claude")!.installed) {
      const sc = await run(["bun", ".claude/scripts/sync-claude.ts", "--status"]);
      checks.push({ name: "Claude layer (sync-claude --status)", status: statusFromSyncOutput(sc.out, sc.code), detail: summarizeSyncOutput(sc.out) });
    } else checks.push(skipped("Claude layer (sync-claude --status)"));
    const codex = hosts.get("codex")!;
    if (codex.installed) {
      for (const profile of codex.targets) {
        const cx = await run(["bun", ".claude/scripts/sync-codex.ts", "--status"], REPO, { CODEX_HOME: profile });
        const cxBad = (cx.out.match(/missing|stale|conflict/gi) ?? []).length;
        checks.push({ name: `Codex adapter (${profile})`, status: statusFromSyncOutput(cx.out, cx.code), detail: cxBad ? `${cxBad} entries not linked` : `${(cx.out.match(/linked/g) ?? []).length} linked` });
      }
    } else checks.push(skipped("Codex adapter (sync-codex --status)"));
    if (hosts.get("grok")!.installed) {
      const gx = await run(["bun", ".claude/scripts/sync-grok.ts", "--status"]);
      checks.push({ name: "Grok adapter (configuration)", status: statusFromSyncOutput(gx.out, gx.code), detail: "Style, native hook configuration, and Claude compatibility; no model or MCP connection." });
    } else checks.push(skipped("Grok adapter (configuration)"));
    for (const [host, label] of [["agy", "Antigravity"], ["freehand", "FreeHand"]] as const) {
      const name = `${label} adapter (sync-${host} --status)`;
      if (!hosts.get(host)!.installed) { checks.push(skipped(name)); continue; }
      const out = await run(["bun", `.claude/scripts/sync-${host}.ts`, "--status"]);
      checks.push({ name, status: statusFromSyncOutput(out.out, out.code), detail: "Doctrine, skills and native hook configuration; no model call." });
    }
    const sources = { "claude-code": "claude", codex: "codex", grok: "grok", antigravity: "agy", freehand: "freehand" } as const;
    const present = Object.entries(sources).filter(([, host]) => hosts.get(host)!.installed);
    const versions = await Promise.all(present.map(async ([source, host]) => [source, (await run([host, "--version"])).out] as const));
    const lookup = readFileSync(join(REPO, ".claude/skills/harness-config/references/lookup.md"), "utf8");
    checks.push({ name: "Upstream changes reviewed", ...summarizeUpstream(lookup, Object.fromEntries(versions)) });
  }

  if (hosts.get("claude")!.cli) {
    const v = await run(["claude", "plugin", "validate", ".claude"]);
    checks.push({ name: "Structure (claude plugin validate)", ...summarizeValidate(v.out, v.code) });
  } else checks.push({ name: "Structure (claude plugin validate)", status: "🟡", detail: "claude CLI not on PATH, structural validation skipped", untracked: true });

  if (!fast) {
    const t = await run(["bun", "test", "./.claude/"]);
    checks.push({ name: "Suite (bun test ./.claude/)", ...summarizeTests(t.out, t.code) });
    const tc = await run(["bun", "run", "typecheck"]);
    const tcErrors = (tc.out.match(/error TS\d+/g) ?? []).length;
    checks.push({ name: "Types (bun run typecheck)", status: tc.code === 0 ? "🟢" : "🔴", detail: tc.code === 0 ? "no type errors" : tcErrors ? `${tcErrors} type errors` : `tsc exited ${tc.code}` });
  } else {
    checks.push({ name: "Suite (bun test ./.claude/)", status: "🟡", detail: "skipped (--fast)", untracked: true });
    checks.push({ name: "Types (bun run typecheck)", status: "🟡", detail: "skipped (--fast)", untracked: true });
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
      keys: budgetKeys(viol, unlocked),
    });
  }

  try {
    const report = check(REPO).report;
    checks.push({ name: "Configuration and privacy", ...summarizeConfig(report), keys: configKeys(report) });
  } catch {
    checks.push({ name: "Configuration and privacy", status: "🔴", detail: "Validation could not complete; private details withheld.", untracked: true });
  }

  if (!ci) {
    // ~/.claude/projects/<slug>/ where slug = a path with separators and ':' as '-'.
    // The two things under that directory do NOT share a root:
    //   transcripts are per WORKING DIRECTORY, a linked worktree gets its own project dir;
    //   auto memory is per GIT REPOSITORY, every worktree of a repo shares one estate.
    // Deriving both from the checkout finds no memory inside a worktree; deriving both from
    // the repository makes "sessions today" report the main checkout's transcripts instead.
    const projDir = join(claudeConfigDir(), "projects", slugOf(REPO));
    const memoryDir = repoMemoryDir(REPO);
    const models: string[] = [];
    if (existsSync(projDir)) {
      const today = new Date();
      today.setHours(0, 0, 0, 0);
      for (const f of readdirSync(projDir)) {
        if (!f.endsWith(".jsonl")) continue;
        const p = join(projDir, f);
        if (statSync(p).mtimeMs < today.getTime()) continue;
        const head = readFileSync(p, { encoding: "utf8", flag: "r" }).slice(0, 256 * 1024);
        models.push(head.match(/"model":"(claude-[a-z0-9-]+)"/)?.[1] ?? "unknown");
      }
    }
    // Untracked: the count restarts every day, so it would flip between ✔ and 🆕.
    checks.push({ name: "Sessions today (this project)", ...summarizeSessions(models), untracked: true });
    // Shape of the spend across every project on this machine: the ceiling is 300k by
    // default (`autoCompactWindow`), so messages above it are the sessions that cost.
    const weekFiles = collectTranscripts(join(claudeConfigDir(), "projects"), 7);
    const weekTranscripts = loadTranscripts(weekFiles);
    checks.push({ name: "Context (7d, this machine)", ...contextRow(summarizeContext(weekTranscripts)) });
    if (enabledPluginRoots(REPO).some((p) => p.name === MOD_ROUTER)) {
      checks.push({ name: "Log Pose models (7d, this machine)", ...summarizeEffortModels(weekTranscripts.flatMap((t) => t.messages.map((m) => m.model))) });
    }
    // Whether router candidates get followed and which skills the user still has to name (skill-usage.ts).
    checks.push({ name: "Skills (7d, this machine)", ...skillsRow(summarizeSkills(loadSkillTurns(weekFiles, windowStart(7)), knownSkills(defaultSkillDirs()))) });
    // How often the doctrine and the style are followed, by deterministic rule checks (compliance.ts).
    const ruleTurns = loadComplianceTurns(weekFiles, windowStart(7));
    const compliance = complianceRow(summarizeCompliance(ruleTurns), ruleTurns.length);
    checks.push({ name: "Rule compliance (7d, this machine)", ...compliance, keys: complianceKeys(compliance.detail) });

    // The index is the only part of the estate loaded into every session, so its size is
    // reported here rather than by budget.ts, which measures the repo and never sees it.
    // An estate with files but no index is broken, not absent: everything past the index is
    // unreachable. A read that throws is reported in its own row, never allowed to abort the table.
    // The global estate loads in every repository, so a repository note may link its slugs.
    const globalDir = globalMemoryDir();
    const globalStems = stemsOf(readDir(globalDir));
    checks.push({ name: "Memory estate", ...readEstate(memoryDir, globalStems) });
    checks.push({ name: "Global memory estate", ...readEstate(globalDir, new Set(), true) });
    // Native memory writes skip memory.ts's guards, so wear shows up machine-wide, never red.
    checks.push({ name: "Memory, this machine", ...machineMemoryRowNow() });
  }

  const { view, notes } = tracksLedger(argv) ? trackLedger(join(claudeConfigDir(), "doctor", `${slugOf(REPO)}.json`), checks, Date.now()) : { view: undefined, notes: [] as string[] };
  const table = renderChecks(checks, view);
  const resolved = view ? renderResolved(view) : "";
  const below = [resolved, NATIVE_EVIDENCE_NOTE].filter(Boolean).join("\n\n");
  console.log(table);
  for (const n of notes) console.log(n);
  console.log(`\n${below}`);
  if (mdFile) {
    writeFileSync(mdFile, `# poneglyph doctor, ${new Date().toISOString().slice(0, 10)}\n\n${table}\n\n${below}\n`);
    console.log(`\nmarkdown → ${mdFile}`);
  }
  process.exit(exitCodeFor(checks));
}

if (import.meta.main) {
  main().catch((e) => {
    console.error(e);
    process.exit(1);
  });
}
