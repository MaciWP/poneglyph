import { describe, expect, it } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { daysSinceConsolidation, machineMemoryRow, TOPIC_MAX_BYTES } from "../lib/memory-health";
import { complianceRow } from "../compliance";
import { NATIVE_EVIDENCE_NOTE, budgetKeys, complianceKeys, configKeys, estateKeys, exitCodeFor, findingId, loadLedger, machineMemoryKeys, renderChecks, renderResolved, rowKeys, saveLedger, summarizeConfig, summarizeEffortModels, summarizeUpstream, trackLedger, tracksLedger, statusFromSyncOutput, summarizeSessions, summarizeSyncOutput, summarizeTests, summarizeValidate, updateLedger, type Check, type Ledger } from "../doctor";

describe("doctor, sessions today", () => {
  it("is green for a handful of cheap sessions", () => {
    const r = summarizeSessions(["claude-sonnet-5", "claude-sonnet-5", "claude-haiku-4-5-20251001"]);
    expect(r.status).toBe("🟢");
    expect(r.detail).toBe("3 sessions today (sonnet-5 2 · haiku-4-5 1)");
  });
  it("warns above the daily threshold", () => {
    expect(summarizeSessions(Array(25).fill("claude-sonnet-5")).status).toBe("🟡");
  });
  it("warns when expensive tiers show up in more than a few sessions", () => {
    expect(summarizeSessions([...Array(5).fill("claude-sonnet-5"), "claude-fable-5-1"]).status).toBe("🟡");
    expect(summarizeSessions(["claude-fable-5-1", "claude-fable-5-1"]).status).toBe("🟢"); // the interactive session itself
  });
  it("reproduces the 2026-09-03 day as a warning", () => {
    const day = [...Array(44).fill("claude-opus-5"), ...Array(29).fill("claude-fable-5-1"), ...Array(5).fill("claude-sonnet-5"), ...Array(4).fill("claude-haiku-4-5-20251001")];
    const r = summarizeSessions(day);
    expect(r.status).toBe("🟡");
    expect(r.detail).toContain("82 sessions today (opus-5 44 · fable-5-1 29");
  });
});

describe("doctor, Log Pose models", () => {
  const managed = ["claude-opus-5-6"];
  it("warns on a main-tier model the mod does not manage, and ignores the cheaper tiers", () => {
    const r = summarizeEffortModels(["claude-opus-5-7", "claude-opus-5-7", "claude-opus-5-6"], managed);
    expect(r.status).toBe("🟡");
    expect(r.detail).toContain("claude-opus-5-7 (2 messages)");
    expect(summarizeEffortModels(["claude-opus-5-6", "claude-haiku-5-5", "<synthetic>"], managed).status).toBe("🟢");
  });
});

describe("doctor, upstream marks", () => {
  const table = ["## Upstream marks", "| Source | Location | Reviewed up to | Evidence |", "|---|---|---|---|", "| `claude-code` | x | 2.1.348 | seen 9.9.9 |", "| `codex` | x | 0.177.4 | |", "| `grok` | x | 1.0.112 | |", "| `freehand` | x | 0.1.10 | |"].join("\n");
  it("names each host installed past its mark", () => {
    const r = summarizeUpstream(table, { "claude-code": "2.1.358 (Claude Code)", codex: "codex-cli 0.180.0", grok: "grok 1.0.112 (87734434fd21) [stable]" });
    expect(r).toMatchObject({ status: "🟡", keys: ["claude-code", "codex"] });
    expect(r.detail).toContain("claude-code 2.1.348 → 2.1.358");
    expect(r.detail).not.toContain("grok");
  });
  it("compares numbers, not text, and an older install is not behind", () => {
    expect(summarizeUpstream(table, { freehand: "freehand 0.1.9" }).status).toBe("🟢");
    expect(summarizeUpstream(table, { freehand: "freehand 0.1.11" }).status).toBe("🟡");
  });
  it("says which host it could not compare instead of calling it reviewed", () => {
    const r = summarizeUpstream(table, { codex: "not runnable", agy: "1.6.4" });
    expect(r.status).toBe("🟡");
    expect(r.detail).toContain("not compared: codex, agy");
  });
});

describe("doctor, pure summaries", () => {
  it("does not reuse an earlier footer when the final run is incomplete", () => {
    expect(summarizeTests(' 2 pass\n 0 fail\nRan 2 tests across 1 file.\nRan 4 tests across 1 file.').status).toBe("🔴");
  });
  it("does not call an entirely skipped suite a verified pass", () => {
    expect(summarizeTests(' 0 pass\n 2 skip\n 0 fail\nRan 2 tests across 1 file.').status).toBe("🔴");
  });
  it("ignores test names and earlier runner summaries", () => {
    const out = ' 2 pass\n 1 fail\nRan 3 tests across 1 file.\n(pass) parser handles 2 pass + 1 fail\n 8 pass\n 0 fail\n 10 expect() calls\nRan 8 tests across 2 files. [1ms]';
    expect(summarizeTests(out)).toEqual({ status: "🟢", detail: "8 pass (8 tests)" });
  });
  it("rejects empty, inconsistent and incomplete counters", () => {
    for (const out of [' 0 pass\n 0 fail\nRan 0 tests across 0 files.', ' 3 pass\n 0 fail\nRan 4 tests across 1 file.', 'Ran 2 tests across 1 file.']) expect(summarizeTests(out).status).toBe("🔴");
    expect(summarizeTests(' 3 pass\r\n 1 skip\r\n 1 todo\r\n 0 fail\r\nRan 5 tests across 1 file.').status).toBe("🟢");
  });
  it("does not report missing inventory or failed native processes as green", () => {
    for (const out of ["", "unrecognized output"]) expect(statusFromSyncOutput(out)).toBe("🔴");
    expect(statusFromSyncOutput("🟢 skills: linked", 1)).toBe("🔴");
    expect(statusFromSyncOutput("linked  target", 0)).toBe("🟢");
    expect(statusFromSyncOutput("local  target", 0)).toBe("🔴");
    // sync-agy's addon rows: a missing managed manifest is red, a skipped marketplace yellow.
    const agy = "linked   /h/.gemini/config/AGENTS.md\nlinked   /h/.gemini/config/hooks.json";
    expect(statusFromSyncOutput(`${agy}\nmissing  /h/.gemini/poneglyph/skills.json\nlinked   /h/.gemini/config/skills.json`, 0)).toBe("🔴");
    expect(statusFromSyncOutput(`${agy}\nlinked   /h/.gemini/poneglyph/skills.json\n🟡 local marketplace m has no .claude-plugin/marketplace.json; its plugins are skipped`, 0)).toBe("🟡");
    expect(summarizeValidate("Validation passed", 1).status).toBe("🔴");
    expect(summarizeValidate("PRIVATE-SENTINEL", 1).detail).not.toContain("PRIVATE-SENTINEL");
  });
  it("reads bun test summaries: green needs exit 0 + a 'Ran N tests' total + zero failures (E13/E17)", () => {
    expect(summarizeTests(" 382 pass\n 0 fail\nRan 382 tests across 22 files.", 0)).toEqual({ status: "🟢", detail: "382 pass (382 tests)" });
    expect(summarizeTests(" 380 pass\n 2 fail\nRan 382 tests across 22 files.", 1).status).toBe("🔴");
    expect(summarizeTests(" 2 pass\n 0 fail", 0)).toEqual({ status: "🔴", detail: "no 'Ran N tests' line, the run did not complete" });
    expect(summarizeTests(" 397 pass\n 0 fail\nRan 397 tests across 23 files.", 137).detail).toContain("exited 137");
    expect(summarizeTests("bun: command not found", 127).status).toBe("🔴");
  });

  it("reads claude plugin validate", () => {
    expect(summarizeValidate("Validating components in: x\n\n✔ Validation passed\n").status).toBe("🟢");
    expect(summarizeValidate("✘ 2 errors\n  - bad frontmatter").status).toBe("🔴");
  });

  it("derives the sync status from row-leading icons, not from words inside prose", () => {
    expect(statusFromSyncOutput("🟢 skills: ✓\n🟢 settings.json: accepted")).toBe("🟢");
    expect(statusFromSyncOutput("🟢 skills: ✓\n🟡 grok twin: stale copy")).toBe("🟡");
    expect(statusFromSyncOutput("🟢 skills\n🔴 settings.json: REJECTED by claude doctor")).toBe("🔴");
    expect(statusFromSyncOutput("missing  C:\\Users\\x\\.codex\\AGENTS.md")).toBe("🔴");
    expect(statusFromSyncOutput("🟢 docs: linked (a file named missing-piece.md is fine)")).toBe("🟢");
    expect(summarizeSyncOutput("🟢 a\n🟢 b\n🟡 c")).toBe("1/3 items not 🟢");
  });

  it("summarizes the shared privacy gate without exposing paths or content", () => {
    const report = { kind: "core" as const, skills: 1, files: 2, findings: [{ path: "PRIVATE.md", rule: "privacy.term", message: "PRIVATE", severity: "error" as const }] };
    expect(summarizeConfig(report).status).toBe("🔴");
    expect(summarizeConfig(report).detail).not.toContain("PRIVATE");
    expect(summarizeConfig({ ...report, findings: [{ path: "policy", rule: "privacy.unchecked", message: "Missing", severity: "warning" }] }).detail).toContain("corporate privacy unchecked");
  });

  it("renders one pipe table and exits 1 only on 🔴", () => {
    const checks = [
      { name: "A", status: "🟢" as const, detail: "ok" },
      { name: "B", status: "🟡" as const, detail: "skipped" },
    ];
    expect(renderChecks(checks).split("\n")).toHaveLength(4);
    expect(exitCodeFor(checks)).toBe(0);
    expect(exitCodeFor([...checks, { name: "C", status: "🔴", detail: "x" }])).toBe(1);
  });
});

// sync-claude prints an unlinked local copy as
// `🔵 <name>: local folder/file`. The parser did not know 🔵, so a layer holding a stale
// local copy instead of a link was reported green.
describe("doctor, local copies are not green", () => {
  it("degrades to yellow when the engine reports a local folder", () => {
    expect(statusFromSyncOutput("🟢 skills: linked\n🔵 CLAUDE.md: local folder/file\n")).toBe("🟡");
  });

  it("stays green when every entry is linked", () => {
    expect(statusFromSyncOutput("🟢 skills: linked\n🟢 CLAUDE.md: linked\n")).toBe("🟢");
  });

  it("stays red when an entry is missing", () => {
    expect(statusFromSyncOutput("🟢 skills: linked\n🔴 CLAUDE.md: missing\n")).toBe("🔴");
  });
});

// "Native execution evidence" was pushed as a check
// row with a hardcoded 🟡 on every run. A row whose status can never change is not a check:
// it teaches the eye to skip yellow, which is the one colour the other rows use to warn.
// The caveat is true and worth printing, as a note under the table, with no semaphore.
describe("doctor, a permanent caveat is a note, not a check row", () => {
  it("carries the native-execution caveat without a status icon", () => {
    expect(NATIVE_EVIDENCE_NOTE).not.toMatch(/🟢|🟡|🔴|⚪|🔵/);
    expect(NATIVE_EVIDENCE_NOTE.length).toBeGreaterThan(40);
  });

  it("no longer builds it as a row", () => {
    const source = readFileSync(join(import.meta.dir, "..", "doctor.ts"), "utf8");
    expect(source).not.toMatch(/name:\s*"Native execution evidence"/);
  });
});

describe("doctor, memory on this machine", () => {
  const clean = { slug: "-Users-u-repo-a", dir: "/c/projects/-Users-u-repo-a/memory", errors: 0, orphan: false, indexBytes: 100, files: [{ name: "a.md", text: "x" }] };

  it("is green with clean estates and a recent consolidation, yellow with no marker, never red", () => {
    expect(machineMemoryRow([clean], 3)).toEqual({ status: "🟢", detail: "1 estates clean; consolidated 3 day(s) ago" });
    expect(machineMemoryRow([clean], null).status).toBe("🟡");
    expect(machineMemoryRow([clean], 31).detail).toContain("31 days since the last consolidation");
    expect(machineMemoryRow([clean], 30).status).toBe("🟢");
  });

  it("names only this repository and the global estate; every other estate is a count", () => {
    const row = machineMemoryRow([
      { ...clean, errors: 2 },
      { ...clean, slug: "-Users-u-x-poneglyph", dir: "/c/projects/-Users-u-x-poneglyph/memory", indexBytes: 3585 },
      { ...clean, slug: "C--Users-u-wide", files: [{ name: "big.md", text: "y".repeat(TOPIC_MAX_BYTES + 1) }] },
      { ...clean, slug: "-Users-u-gone", orphan: true },
      { ...clean, slug: "memory-global", dir: null, globalOver: "global index over its ceiling: 21 lines" },
    ], 1, "-Users-u-x-poneglyph");
    expect(row.status).toBe("🟡");
    expect(row.detail).toContain("this repository: index 3585 B over its 3584 B ceiling");
    expect(row.detail).toContain("global: global index over its ceiling: 21 lines");
    expect(row.detail).toContain("3 other estate(s) need attention");
    expect(row.detail).toContain("memory-audit.ts --consolidate");
    for (const leak of ["repo-a", "wide", "gone", "big.md", "poneglyph"]) expect(row.detail).not.toContain(leak);
  });

  it("reads the days since consolidation from the marker's mtime", () => {
    const marker = join(mkdtempSync(join(tmpdir(), "consol-")), ".last-consolidation");
    expect(daysSinceConsolidation(marker)).toBeNull();
    writeFileSync(marker, "2026-12-01\n");
    const now = Date.now();
    utimesSync(marker, new Date(now - 5 * 86_400_000), new Date(now - 5 * 86_400_000));
    expect(daysSinceConsolidation(marker, now)).toBe(5);
  });
});

describe("doctor, finding ledger", () => {
  const DAY = 86_400_000;
  const t0 = Date.parse("2026-12-19T19:00:00.000Z");
  const empty = (): Ledger => ({ version: 1, findings: {} });
  const row = (name: string, keys?: string[], status: Check["status"] = "🟡"): Check => ({ name, status, detail: "d", ...(keys ? { keys } : {}) });

  it("gives each finding a stable 6-hex id that depends on the check and the key", () => {
    expect(findingId("Memory estate", "a.md: x")).toMatch(/^[0-9a-f]{6}$/);
    expect(findingId("Memory estate", "a.md: x")).toBe(findingId("Memory estate", "a.md: x"));
    expect(findingId("Memory estate", "a.md: y")).not.toBe(findingId("Memory estate", "a.md: x"));
    expect(findingId("Global memory estate", "a.md: x")).not.toBe(findingId("Memory estate", "a.md: x"));
  });

  it("keeps a compliance finding's id when its rate moves", () => {
    const at = (pass: number) => complianceRow([{ id: "C-READS", source: "CLAUDE.md", rule: "r", pass, n: 20 }, { id: "S-ROBIN", source: "style", rule: "r", pass: 20, n: 20 }], 50).detail;
    expect(complianceKeys(at(3))).toEqual(["C-READS"]);
    expect(complianceKeys(at(4))).toEqual(complianceKeys(at(3)));
  });

  it("keys every memory finding, untruncated, with only a leading count removed", () => {
    const findings = ["a.md", "b.md", "c.md", "d.md"].map((file) => ({ level: "error" as const, file, message: "file has no entry in MEMORY.md" }));
    expect(estateKeys({ findings, indexBytes: 1, entries: 1 })).toHaveLength(4);
    const dup = (n: number) => estateKeys({ findings: [{ level: "error", file: "MEMORY.md", message: `${n} entries point at x.md; one fact, one entry` }], indexBytes: 1, entries: 1 });
    expect(dup(3)).toEqual(dup(2));
    const named = (file: string) => estateKeys({ findings: [{ level: "error", file, message: "description carries a token that names a moment" }], indexBytes: 1, entries: 1 });
    expect(named("a-2026-11.md")).not.toEqual(named("a-2026-12.md"));
    expect(estateKeys({ findings: [], indexBytes: 9999, entries: 30 }, true)).toEqual(["global-over"]);
  });

  it("keys machine memory by estate and reason, one key per wide topic file", () => {
    const big = "y".repeat(TOPIC_MAX_BYTES + 1);
    const base = { slug: "-Users-u-x-poneglyph", dir: "/c/projects/-Users-u-x-poneglyph/memory", errors: 2, orphan: false, indexBytes: 100 };
    const two = machineMemoryKeys([{ ...base, files: [{ name: "a.md", text: big }, { name: "b.md", text: big }] }], 1);
    expect(two).toHaveLength(3);
    expect(two[0]).toMatch(/^estate#[0-9a-f]{6}: lint$/);
    expect(two[1]).toMatch(/^estate#[0-9a-f]{6}: topic#[0-9a-f]{6}$/);
    expect(two[1]).not.toBe(two[2]);
    expect(two.join()).not.toMatch(/poneglyph|a\.md|b\.md/);
    const three = machineMemoryKeys([{ ...base, files: [{ name: "a.md", text: big }, { name: "b.md", text: big }, { name: "c.md", text: big }] }], 1);
    expect(three.slice(0, 3)).toEqual(two);
    expect(three).toHaveLength(4);
    const other = machineMemoryKeys([{ ...base, slug: "-Users-u-other", files: [] }], 1);
    expect(other[0]).not.toBe(two[0]);
    expect(machineMemoryKeys([{ ...base, errors: 0, files: [] }], 31)).toEqual(["consolidation"]);
    expect(machineMemoryKeys([{ ...base, errors: 0, files: [] }], null)).toEqual(["consolidation"]);
    expect(machineMemoryKeys([{ ...base, errors: 0, files: [] }], 30)).toEqual([]);
  });

  it("keys configuration findings by rule and a hash of the path, never the path or message", () => {
    const report = { kind: "core" as const, skills: 1, files: 2, findings: [{ path: "docs/PRIVATE-PATH.md", rule: "privacy.term", message: "PRIVATE-MSG", severity: "error" as const }] };
    const keys = configKeys(report);
    expect(keys).toHaveLength(1);
    expect(keys[0]).toMatch(/^privacy\.term#[0-9a-f]{6}$/);
    expect(keys.join()).not.toMatch(/PRIVATE/);
    expect(budgetKeys([{ key: "always-loaded TOTAL" }], 0)).toEqual(["always-loaded TOTAL"]);
    expect(budgetKeys([], 40)).toEqual(["slack"]);
  });

  it("marks a new finding 🆕, ages it by whole days and is idempotent within a day", () => {
    const checks = [row("Skills (7d, this machine)")];
    const id = findingId("Skills (7d, this machine)", "Skills (7d, this machine)");
    const first = updateLedger(empty(), checks, t0);
    expect(first.view.rows["Skills (7d, this machine)"]).toEqual([{ id, age: 0 }]);
    const again = updateLedger(first.next, checks, t0 + 3_600_000);
    expect(again.view).toEqual(first.view);
    expect(again.next.findings[id].firstSeen).toBe(new Date(t0).toISOString());
    expect(updateLedger(first.next, checks, t0 + DAY).view.rows["Skills (7d, this machine)"]).toEqual([{ id, age: 1 }]);
  });

  it("lists a finding that left an evaluated check as resolved, and prunes it after 7 days", () => {
    const first = updateLedger(empty(), [row("A", ["k"])], t0);
    const id = findingId("A", "k");
    const gone = updateLedger(first.next, [row("A", undefined, "🟢")], t0 + 2 * DAY);
    expect(gone.next.findings[id].resolvedAt).toBe(new Date(t0 + 2 * DAY).toISOString());
    expect(gone.view.resolved).toEqual([{ id, check: "A", key: "k", days: 0 }]);
    expect(renderResolved(updateLedger(gone.next, [row("A", undefined, "🟢")], t0 + 4 * DAY).view)).toBe(`Resueltos (7 d):\n✔ hace 2 d · ${id} · A: k`);
    const later = updateLedger(gone.next, [row("A", undefined, "🟢")], t0 + 10 * DAY);
    expect(later.next.findings[id]).toBeUndefined();
    expect(renderResolved(later.view)).toBe("");
  });

  it("carries an open finding whose check is absent or untracked, without a ✔", () => {
    const first = updateLedger(empty(), [row("A", ["k"]), row("B", ["j"])], t0);
    const next = updateLedger(first.next, [{ ...row("A"), untracked: true }], t0 + DAY);
    expect(next.view.resolved).toEqual([]);
    expect(next.next.findings[findingId("A", "k")]).toEqual(first.next.findings[findingId("A", "k")]);
    expect(next.next.findings[findingId("B", "j")]).toEqual(first.next.findings[findingId("B", "j")]);
    expect(next.view.rows.A).toBeUndefined();
  });

  it("counts a finding that comes back after a ✔ as new", () => {
    const first = updateLedger(empty(), [row("A", ["k"])], t0);
    const gone = updateLedger(first.next, [row("A", undefined, "🟢")], t0 + DAY);
    const back = updateLedger(gone.next, [row("A", ["k"])], t0 + 3 * DAY);
    const e = back.next.findings[findingId("A", "k")];
    expect(e.firstSeen).toBe(new Date(t0 + 3 * DAY).toISOString());
    expect(e.resolvedAt).toBeNull();
    expect(back.view.rows.A).toEqual([{ id: findingId("A", "k"), age: 0 }]);
    expect(back.view.resolved).toEqual([]);
  });

  it("falls back to the check name when a warning row yields no key, and merges duplicate keys", () => {
    expect(rowKeys(row("A", []))).toEqual(["A"]);
    expect(rowKeys(row("A", ["k", "k"]))).toEqual(["k"]);
    expect(rowKeys(row("A", ["k"], "🟢"))).toEqual([]);
    expect(rowKeys({ ...row("A", ["k"]), untracked: true })).toEqual([]);
    const first = updateLedger(empty(), [row("A", ["k"])], t0);
    const unmatched = updateLedger(first.next, [row("A", [])], t0 + DAY);
    expect(unmatched.view.resolved).toEqual([]);
    expect(Object.keys(updateLedger(empty(), [row("A", ["k", "k"])], t0).next.findings)).toHaveLength(1);
  });

  it("drops an open finding of a check absent for more than 7 days, without a ✔", () => {
    const first = updateLedger(empty(), [row("Codex adapter (/old)", ["x"])], t0);
    const later = updateLedger(first.next, [row("A", undefined, "🟢")], t0 + 8 * DAY);
    expect(later.next.findings[findingId("Codex adapter (/old)", "x")]).toBeUndefined();
    expect(later.view.resolved).toEqual([]);
  });

  it("renders 3 columns without a view, and a Seguimiento column oldest first with +N", () => {
    const checks = [row("A", ["a", "b", "c", "d", "e"]), row("B", undefined, "🟢")];
    expect(renderChecks(checks).split("\n")[0]).toBe("| Check | Estado | Detalle |");
    const first = updateLedger(empty(), [row("A", ["a"])], t0);
    const { view } = updateLedger(first.next, checks, t0 + 21 * DAY);
    const lines = renderChecks(checks, view).split("\n");
    expect(lines[0]).toBe("| Check | Estado | Detalle | Seguimiento |");
    const cell = lines[2].split(" | ").at(-1)!.replace(/ \|$/, "");
    const fresh = ["b", "c", "d", "e"].map((k) => findingId("A", k)).sort();
    expect(cell).toBe(`⏳ 21 d ${findingId("A", "a")} · 🆕 ${fresh[0]} · 🆕 ${fresh[1]} · +2`);
    expect(lines[3]).toBe("| B | 🟢 | d |  |");
    expect(renderChecks([{ ...row("C", undefined, "🟡"), detail: "x: a | y: b" }]).split("\n")[2]).toBe("| C | 🟡 | x: a \\| y: b |");
    expect(renderChecks([{ ...row("C", undefined, "🟡"), detail: "a\nb \\| c" }]).split("\n")[2]).toBe("| C | 🟡 | a b \\\\\\| c |");
  });

  it("loads a missing or corrupt ledger as empty with a note, and round-trips atomically", () => {
    const dir = mkdtempSync(join(tmpdir(), "ledger-"));
    const path = join(dir, "sub", "repo.json");
    const missing = loadLedger(path);
    expect(missing.ledger).toEqual(empty());
    expect(missing.note).toContain("Ledger nuevo");
    const ledger = updateLedger(empty(), [row("A", ["k"])], t0).next;
    saveLedger(path, ledger);
    expect(loadLedger(path)).toEqual({ ledger });
    expect(readdirSync(join(dir, "sub"))).toEqual(["repo.json"]);
    writeFileSync(path, "{not json");
    const corrupt = loadLedger(path);
    expect(corrupt.ledger).toEqual(empty());
    expect(corrupt.note).toBeDefined();
    expect(existsSync(`${path}.corrupt`)).toBe(true);
    writeFileSync(path, JSON.stringify({ version: 2, findings: {} }));
    expect(loadLedger(path).ledger).toEqual(empty());
    // When it cannot be moved aside, the unreadable ledger is never saved over.
    writeFileSync(path, "{still not json");
    rmSync(`${path}.corrupt`, { force: true });
    mkdirSync(join(`${path}.corrupt`, "keep"), { recursive: true });
    expect(loadLedger(path)).toMatchObject({ readFailed: true });
  });

  it("gives a colliding finding a longer id, and an open finding keeps its id", () => {
    const first = updateLedger(empty(), [row("A", ["k"])], t0);
    const id = findingId("A", "k");
    // Plant another finding on k's 6-char id, as a 24-bit collision would.
    const squatter = { ...first.next.findings[id], key: "other" };
    const prev: Ledger = { version: 1, findings: { [id]: squatter } };
    const next = updateLedger(prev, [row("A", ["k", "other"])], t0 + DAY);
    expect(next.next.findings[id]).toEqual({ ...squatter, lastSeen: new Date(t0 + DAY).toISOString() });
    const longer = findingId("A", "k", 8);
    expect(next.next.findings[longer].key).toBe("k");
    expect(updateLedger(next.next, [row("A", ["k", "other"])], t0 + 2 * DAY).view.rows.A.map((r) => r.id).sort()).toEqual([id, longer].sort());
  });

  it("never shows a negative age when the clock goes back", () => {
    const first = updateLedger(empty(), [row("A", ["k"])], t0);
    const back = updateLedger(first.next, [row("A", ["k"])], t0 - 2 * DAY);
    expect(back.view.rows.A).toEqual([{ id: findingId("A", "k"), age: 0 }]);
    const gone = updateLedger(first.next, [row("A", undefined, "🟢")], t0);
    expect(updateLedger(gone.next, [row("A", undefined, "🟢")], t0 - DAY).view.resolved[0].days).toBe(0);
  });

  it("leaves no temp file when the save fails", () => {
    const dir = mkdtempSync(join(tmpdir(), "ledger-"));
    const path = join(dir, "target.json");
    mkdirSync(join(path, "blocker"), { recursive: true });
    expect(() => saveLedger(path, empty())).toThrow();
    expect(readdirSync(dir)).toEqual(["target.json"]);
  });

  it("tracks the ledger only outside --ci and --fast", () => {
    expect(tracksLedger([])).toBe(true);
    expect(tracksLedger(["--md", "out.md"])).toBe(true);
    expect(tracksLedger(["--ci"])).toBe(false);
    expect(tracksLedger(["--fast"])).toBe(false);
    expect(tracksLedger(["--fast", "--md", "x"])).toBe(false);
  });

  it("never overwrites a ledger it could not read, and a bad entry is a note, not a crash", () => {
    const dir = mkdtempSync(join(tmpdir(), "ledger-"));
    const unreadable = join(dir, "is-a-dir.json");
    mkdirSync(unreadable);
    const r = trackLedger(unreadable, [row("A", ["k"])], t0);
    expect(r.notes.join(" ")).toContain("sin guardar");
    expect(statSync(unreadable).isDirectory()).toBe(true);
    expect(readdirSync(dir)).toEqual(["is-a-dir.json"]);
    const path = join(dir, "bad.json");
    const bad = JSON.stringify({ version: 1, findings: { abc123: null } });
    writeFileSync(path, bad);
    const b = trackLedger(path, [row("A", ["k"])], t0);
    expect(b.view).toBeUndefined();
    expect(b.notes.join(" ")).toContain("entradas inválidas");
    expect(readFileSync(path, "utf8")).toBe(bad);
    const ok = trackLedger(join(dir, "ok.json"), [row("A", ["k"])], t0);
    expect(ok.view).toBeDefined();
    expect(loadLedger(join(dir, "ok.json")).ledger).toEqual(updateLedger(empty(), [row("A", ["k"])], t0).next);
  });
});
