import { describe, expect, it } from "bun:test";
import { mkdtempSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { daysSinceConsolidation, machineMemoryRow, TOPIC_MAX_BYTES } from "../lib/memory-health";
import { exitCodeFor, renderChecks, statusFromSyncOutput, summarizeConfig, summarizeEffortModels, summarizeHookRuns, summarizeSyncOutput, summarizeTests, summarizeUpstream, summarizeValidate } from "../doctor";

describe("doctor, Log Pose models", () => {
  const managed = ["claude-opus-5-6"];
  it("warns on a main-tier model the mod does not manage, and ignores the cheaper tiers", () => {
    const r = summarizeEffortModels(["claude-opus-5-7", "claude-opus-5-7", "claude-opus-5-6"], managed);
    expect(r.status).toBe("🟡");
    expect(r.detail).toContain("claude-opus-5-7 (2 messages)");
    expect(summarizeEffortModels(["claude-opus-5-6", "claude-haiku-5-5", "<synthetic>"], managed).status).toBe("🟢");
  });
});

describe("doctor, hooks seen running", () => {
  const since = Date.parse("2026-12-24T00:00:00Z");
  const line = (host: string, at: string, outcome = "ok") => JSON.stringify({ at, host, hook: "native-hook.ts", outcome });
  it("counts each host's runs in the window and says when an installed one has none", () => {
    const log = [line("agy", "2026-12-23T23:59:59Z"), line("agy", "2026-12-25T00:00:00Z"), line("agy", "2026-12-26T00:00:00Z", "block"), "{cut"].join("\n");
    const r = summarizeHookRuns(log, ["agy", "codex"], since);
    expect(r).toEqual({ status: "🟢", detail: "agy 2 · codex none (not used, or its hooks are not trusted)" });
  });
  it("warns when more than one run in twenty failed", () => {
    const r = summarizeHookRuns([line("codex", "2026-12-25T00:00:00Z", "error"), line("codex", "2026-12-25T00:00:01Z")].join("\n"), ["codex"], since);
    expect(r).toEqual({ status: "🟡", detail: "codex 2 (1 failed)" });
  });
});

describe("doctor, upstream marks", () => {
  const table = ["## Upstream marks", "| Source | Location | Reviewed up to | Evidence |", "|---|---|---|---|", "| `claude-code` | x | 2.1.348 | seen 9.9.9 |", "| `codex` | x | 0.177.4 | |", "| `grok` | x | 1.0.112 | |", "| `freehand` | x | 0.1.10 | |"].join("\n");
  it("names each host installed past its mark", () => {
    const r = summarizeUpstream(table, { "claude-code": "2.1.358 (Claude Code)", codex: "codex-cli 0.180.0", grok: "grok 1.0.112 (87734434fd21) [stable]" });
    expect(r.status).toBe("🟡");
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
  it("needs exit 0 and the final total", () => {
    expect(summarizeTests(" 380 pass\n 2 fail\nRan 382 tests across 22 files.", 1).status).toBe("🔴");
    expect(summarizeTests(" 2 pass\n 0 fail", 0).detail).toContain("did not complete");
    expect(summarizeTests(" 397 pass\n 0 fail\nRan 397 tests across 23 files.", 137).detail).toContain("exited 137");
  });

  it("reads claude plugin validate", () => {
    expect(summarizeValidate("Validating components in: x\n\n✔ Validation passed\n").status).toBe("🟢");
    expect(summarizeValidate("✘ 2 errors\n  - bad frontmatter").status).toBe("🔴");
  });

  it("reads the state that starts each sync row, not the words inside it", () => {
    expect(statusFromSyncOutput("🟢 settings.json: accepted\nlinked   /h/missing-piece.md")).toBe("🟢");
    expect(statusFromSyncOutput("linked   a\n🟡 settings.json: differs")).toBe("🟡");
    for (const row of ["missing  a", "stale    a", "local    a", "conflict a", "🔴 settings.json: rejected"]) expect(statusFromSyncOutput(`linked   b\n${row}`)).toBe("🔴");
    // Exit 2 is yellow only when the acceptance check could not run, and never hides a broken row.
    const unchecked = "linked   a\n🟡 settings.json: not validated, timeout";
    expect(statusFromSyncOutput(unchecked, 2)).toBe("🟡");
    expect(statusFromSyncOutput(`${unchecked}\nmissing  b`, 2)).toBe("🔴");
    expect(statusFromSyncOutput("linked   a", 2)).toBe("🔴");
    expect(summarizeSyncOutput("🟢 a\nlinked   b\n🟡 c")).toBe("1 of 3 entries not 🟢");
    expect(summarizeSyncOutput("sync-codex failed: why\n")).toBe("sync-codex failed: why");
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
    // A pipe or a line break inside a cell would break the row.
    expect(renderChecks([{ name: "C", status: "🟡", detail: "a\nb | c \\| d" }]).split("\n")[2]).toBe("| C | 🟡 | a b \\| c \\\\\\| d |");
    expect(exitCodeFor(checks)).toBe(0);
    expect(exitCodeFor([...checks, { name: "C", status: "🔴", detail: "x" }])).toBe(1);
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
