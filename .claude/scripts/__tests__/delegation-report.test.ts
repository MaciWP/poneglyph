import { describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  classifyTools,
  type DelegationContext,
  type DelegationRowDef,
  isStateChangingBash,
  parseDelegationLog,
  parseSubagentTranscript,
  renderReport,
  summarizeBrakeLog,
  WEB_RESEARCHER_ROWS,
} from "../delegation-report";

describe("isStateChangingBash & classifyTools", () => {
  test("separates read-only bash from state-changing bash", () => {
    expect(isStateChangingBash("git status --short")).toBe(false);
    expect(isStateChangingBash("git log -5 --oneline")).toBe(false);
    expect(isStateChangingBash("rg -n BRAKE_TOKENS .claude/")).toBe(false);
    expect(isStateChangingBash("bun test ./.claude/hooks/")).toBe(false);
    expect(isStateChangingBash("cmd 2>/dev/null")).toBe(false);

    expect(isStateChangingBash("git commit -m 'x'")).toBe(true);
    expect(isStateChangingBash("rm foo.txt")).toBe(true);
    expect(isStateChangingBash("sed -i '' 's/a/b/' x.ts")).toBe(true);
    expect(isStateChangingBash("echo hi > out.txt")).toBe(true);
    expect(isStateChangingBash("bun install")).toBe(true);
    expect(isStateChangingBash("aos create --harness claude")).toBe(true);
  });

  test("classifies tool profiles into disjoint buckets", () => {
    expect(classifyTools(new Set(["Read", "Edit"]), [])).toBe("edit");
    expect(classifyTools(new Set(["Read", "Bash"]), ["git commit -m x"])).toBe("bash-write");
    expect(classifyTools(new Set(["Read", "mcp__atlassian__get"]), [])).toBe("mcp");
    expect(classifyTools(new Set(["WebSearch", "WebFetch"]), [])).toBe("web");
    expect(classifyTools(new Set(["Read", "Bash"]), ["git diff HEAD"])).toBe("bash-ro");
    expect(classifyTools(new Set(["Read", "Grep"]), [])).toBe("local-ro");
  });
});

describe("parseSubagentTranscript, logs, and sibling rows", () => {
  test("deduplicates assistant message usage and counts compactions & >100k messages", () => {
    const lines = [
      JSON.stringify({ entrypoint: "cli", type: "assistant", message: { id: "m1", model: "claude-haiku-5-5", content: [{ id: "t1", type: "tool_use", name: "Bash", input: { command: "git status" } }], usage: { input_tokens: 10, cache_creation_input_tokens: 12000, cache_read_input_tokens: 0 } } }),
      JSON.stringify({ entrypoint: "cli", type: "assistant", message: { id: "m1", model: "claude-haiku-5-5", content: [{ id: "t1", type: "tool_use", name: "Bash", input: { command: "git status" } }], usage: { input_tokens: 10, cache_creation_input_tokens: 12000, cache_read_input_tokens: 0 } } }),
      JSON.stringify({ type: "system", subtype: "compact_boundary" }),
      JSON.stringify({ entrypoint: "cli", type: "assistant", message: { id: "m2", model: "claude-haiku-5-5", content: [], usage: { input_tokens: 1000, cache_creation_input_tokens: 0, cache_read_input_tokens: 105000 } } }),
    ];
    const run = parseSubagentTranscript(lines, "Explore", true)!;
    expect(run.firstCtx).toBe(12010);
    expect(run.maxCtx).toBe(106000);
    expect(run.turns).toBe(2);
    expect(run.compactions).toBe(1);
    expect(run.over100k).toBe(1);
    expect(run.toolClass).toBe("bash-ro");
    expect(run.bashCommands).toBe(1);
    expect(run.bashWriteCommands).toBe(0);
  });

  test("computes Plan 047 web-researcher sibling rows and custom pluggable rows", () => {
    const mk = (agentType: string, tools: string[]) => ({
      agentType,
      isBuiltIn: agentType !== "web-researcher",
      model: "claude-haiku-5-5",
      modelFamily: "haiku",
      entrypoint: "cli",
      firstCtx: 6000,
      maxCtx: 10000,
      turns: 2,
      compactions: 0,
      over100k: 0,
      toolClass: "web" as const,
      tools,
      hasBash: tools.includes("Bash"),
      hasMcp: false,
      hasWeb: tools.includes("WebSearch") || tools.includes("WebFetch"),
      hasEdit: false,
      hasToolSearch: tools.includes("ToolSearch"),
      bashCommands: 0,
      bashWriteCommands: 0,
    });
    const ctx: DelegationContext = {
      days: 14,
      main: { sessions: 5, firstCtxP50: 50000, firstCtxP90: 70000, directWebSearchCalls: 4, directWebFetchCalls: 3, largeWebFetchCalls10k: 1 },
      runs: [
        mk("web-researcher", ["WebSearch", "WebFetch"]),
        mk("web-fetch", ["WebFetch"]),
        mk("Explore", ["WebSearch", "ToolSearch"]),
        mk("web-researcher", ["WebSearch", "Bash"]), // deliberate purity violation
      ],
      brakeLog: summarizeBrakeLog(["2026-12-10T00:00:00Z s1 Explore narrow haiku 88000+5000"]),
      delegateRuns: parseDelegationLog([
        "2026-12-10T10:00:00Z role=code-explorer harness=claude transport=headless model=claude-haiku-5-5 firstCtx=6480 turns=2 wallMs=5117 cost=0.001997 rc=0",
      ]),
    };

    const custom: DelegationRowDef = { id: "custom-check", owner: "099-sibling", label: "Custom", compute: (c) => `n=${c.runs.length}` };
    const report = renderReport(ctx, [...WEB_RESEARCHER_ROWS, custom]);
    expect(report).toContain("[047-web-researcher] web-isolation-rate: 66.7% (2/3)");
    expect(report).toContain("[047-web-researcher] web-researcher-purity: 1 of 2 runs");
    expect(report).toContain("[047-web-researcher] web-researcher-toolsearch: web-researcher: 0/2 · all pure-web: 1/3");
    expect(report).toContain("[047-web-researcher] lead-web-bleed: WebSearch 4 · WebFetch 3 (>=10 KB: 1)");
    expect(report).toContain("[099-sibling] custom-check: n=4");
    expect(report).toContain("code-explorer|claude|claude-haiku-5-5 | 1 | 6480 | 5117 | $0.0020");
    expect(report).toContain("Explore | narrow: 1");
  });

  test("CLI accepts --rows <module.ts> from a sibling plan", () => {
    const dir = mkdtempSync(join(tmpdir(), "delegation-rows-"));
    const modPath = join(dir, "extra-rows.ts");
    writeFileSync(
      modPath,
      'export const rows = [{ id: "sibling-ping", owner: "048-test", label: "Ping", compute: () => "ok-48" }];\n',
    );
    const script = join(import.meta.dir, "..", "delegation-report.ts");
    const res = spawnSync(process.execPath, [script, "--days", "1", "--rows", modPath], {
      env: { ...process.env, CLAUDE_CONFIG_DIR: join(dir, "empty-claude") },
      encoding: "utf8",
    });
    expect(res.status).toBe(0);
    expect(res.stdout).toContain("[048-test] sibling-ping: ok-48");
  });
});
