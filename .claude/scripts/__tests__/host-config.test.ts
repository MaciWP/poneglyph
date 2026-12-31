import { describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { parse } from "smol-toml";
import { CLAUDE_DESIRED, CONTEXT_POLICY, codexConfigPlan, codexDesired, codexMemoryRoots, grokConfigPlan, grokDesired, grokSkillIgnores, percentOfWindow, tomlPlan } from "../lib/host-config";
import { MAIN_DEFAULTS } from "../../../plugins/log-pose/hooks/core";

const REPO = join(import.meta.dir, "..", "..", "..");

describe("tomlPlan (one context policy for every host)", () => {
  it("merges only the desired keys and preserves foreign scalars, arrays, tables and array tables", () => {
    const original = 'model = "x"\nnotify = ["a", "b"]\n\n[mcp_servers.ctx]\nurl = "https://e"\n\n[[hooks.Stop]]\nmatcher = ""\n';
    const r = tomlPlan(original, { model_reasoning_effort: "high", session: { pct: 40 } });
    expect(r.changed).toBe(true);
    const out = parse(r.content) as any;
    expect(out.model).toBe("x");
    expect(out.notify).toEqual(["a", "b"]);
    expect(out.mcp_servers.ctx.url).toBe("https://e");
    expect(out.hooks.Stop[0].matcher).toBe("");
    expect(out.model_reasoning_effort).toBe("high");
    expect(out.session.pct).toBe(40);
  });

  it("is byte-stable once satisfied and accepts an empty file", () => {
    const desired = { a: 1, t: { b: "c" } };
    const r = tomlPlan("", desired);
    expect(r.changed).toBe(true);
    expect(tomlPlan(r.content, desired)).toEqual({ changed: false, content: r.content });
  });

  it("turns a scalar into a table when the policy needs a nested key", () => {
    const out = parse(tomlPlan("session = 5\n", { session: { pct: 40 } }).content) as any;
    expect(out.session).toEqual({ pct: 40 });
  });
});

describe("host plans", () => {
  it("codex: effort high, plan mode xhigh, compaction at the default ceiling, a names-sized skill catalog; the model key is untouched", () => {
    expect(codexDesired()).toEqual({ model_reasoning_effort: "high", plan_mode_reasoning_effort: "xhigh", model_auto_compact_token_limit: 300_000, skills: { max_context_tokens: 1200 }, project_doc_fallback_filenames: ["CLAUDE.md"], features: { memories: false } });
    const out = parse(codexConfigPlan('model = "gpt-6-astra"\nmodel_reasoning_effort = "xhigh"\nmodel_context_window = 872000\nmodel_auto_compact_token_limit = 800000\n[[skills.config]]\npath = "/x"\nenabled = false\n').content) as any;
    expect(out.skills.max_context_tokens).toBe(1200);
    expect(out.project_doc_fallback_filenames).toEqual(["CLAUDE.md"]);
    expect(out.skills.config).toEqual([{ path: "/x", enabled: false }]);
    expect(out.model).toBe("gpt-6-astra");
    expect(out.model_context_window).toBe(872000);
    expect(out.model_reasoning_effort).toBe("high");
    expect(out.model_auto_compact_token_limit).toBe(300_000);
  });

  it("codex: a cheap default for subagents and the status line, only where the user set nothing", () => {
    const fresh = parse(codexConfigPlan("").content) as any;
    expect(fresh.agents.default_subagent_model).toBe("gpt-6-luna");
    expect(fresh.tui.status_line).toContain("five-hour-limit");
    const his = parse(codexConfigPlan('[agents]\ndefault_subagent_model = "gpt-6.2-sol"\n[tui]\nstatus_line = []\ntheme = "x"\n').content) as any;
    expect(his.agents).toEqual({ default_subagent_model: "gpt-6.2-sol" });
    expect(his.tui).toEqual({ status_line: [], theme: "x" });
    const once = codexConfigPlan("").content;
    expect(codexConfigPlan(once)).toEqual({ changed: false, content: once });
  });

  it("grok: inherited hooks off, effort high, threshold = ceiling as a percent of the model window", () => {
    expect(percentOfWindow(200_000, 500_000)).toBe(40);
    expect(percentOfWindow(300_000, 500_000)).toBe(60);
    expect(percentOfWindow(400_000, 500_000)).toBe(80);
    expect(percentOfWindow(1, 500_000)).toBe(1);
    expect(grokDesired()).toEqual({ compat: { claude: { hooks: false } }, models: { default_reasoning_effort: "high" }, model: { "grok-4.6": { context_window: 500_000 } }, session: { auto_compact_threshold_percent: 60 }, subagents: { toggle: { "prompt-router": false } }, memory_v2: { enabled: false } });
    const original = '[permissions]\nmode = "ask"\n[compat.claude]\nskills = true\nhooks = true\n[models]\ndefault = "grok-4.6"\ndefault_reasoning_effort = "xhigh"\n';
    const out = parse(grokConfigPlan(original).content) as any;
    expect(out.permissions.mode).toBe("ask");
    expect(out.compat.claude).toEqual({ skills: true, hooks: false });
    expect(out.models).toEqual({ default: "grok-4.6", default_reasoning_effort: "high" });
    expect(out.model["grok-4.6"].context_window).toBe(500_000); // percent anchored to a stated window
    expect(out.session.auto_compact_threshold_percent).toBe(60);
  });

  it("grok: hides the catalog's .trash through the repo and ~/.claude, keeps the user's own ignores", () => {
    const machine = grokSkillIgnores("/repo", "/home/u");
    const original = '[skills]\nignore = ["/home/u/wip"]\ndisabled = ["old"]\n';
    const plan = grokConfigPlan(original, machine);
    const out = parse(plan.content) as any;
    expect(out.skills.ignore).toEqual(["/home/u/wip", join("/repo", ".claude", "skills", ".trash"), join("/home/u", ".claude", "skills", ".trash")]);
    expect(out.skills.disabled).toEqual(["old"]);
    expect(grokConfigPlan(plan.content, machine)).toEqual({ changed: false, content: plan.content });
  });
});

describe("the repo carries the same policy for every host (single source)", () => {
  it("settings.global.json (Claude) names the same ceiling and effort", () => {
    const s = JSON.parse(readFileSync(join(REPO, ".claude", "settings.global.json"), "utf8"));
    expect(s.autoCompactWindow).toBe(CLAUDE_DESIRED.autoCompactWindow);
    expect(s.effortLevel).toBe(CLAUDE_DESIRED.effortLevel);
    // Opus 5.5+ ignore the top-level key in user settings; their effort and Haiku's window are per model.
    expect(s.modelSettings).toEqual(CLAUDE_DESIRED.modelSettings);
    // Log Pose reads a level other than its model's default (or `medium`) as the user's floor, so
    // its copy of each default must match the settings.
    for (const [m, level] of Object.entries(MAIN_DEFAULTS)) expect(s.modelSettings[m]?.effortLevel).toBe(level);
    expect(s.modelSettings["claude-opus-5-6"].effortLevel).toBe(CONTEXT_POLICY.claudeMainEffort);
    expect(CONTEXT_POLICY.claudeMainEffort).toBe("high");
    expect(s.modelSettings["claude-haiku-5-5"].autoCompactWindow).toBe(CONTEXT_POLICY.claudeHaikuTokens);
    expect(CLAUDE_DESIRED.autoCompactWindow).toBe(CONTEXT_POLICY.defaultTokens);
  });

  // Claude Code 2.1.275 validates the settings key as an integer (100k-1M) and drops an
  // invalid value with `.catch(undefined)`: the "200k" string shipped earlier never
  // took effect and sessions compacted at the [1m] default (~967k; measured 2026-09-18).
  it("writes the Claude ceiling as an integer, the only form the settings schema accepts", () => {
    const s = JSON.parse(readFileSync(join(REPO, ".claude", "settings.global.json"), "utf8"));
    expect(typeof s.autoCompactWindow).toBe("number");
    expect(Number.isInteger(s.autoCompactWindow)).toBe(true);
    expect(s.autoCompactWindow).toBeGreaterThanOrEqual(100_000);
    expect(s.autoCompactWindow).toBeLessThanOrEqual(1_000_000);
  });

  it("adds the machine's memory roots to Codex once, keeping the user's own roots", () => {
    const roots = codexMemoryRoots("/h/.claude/projects", "/h/.claude/memory-global");
    const first = codexConfigPlan('[sandbox_workspace_write]\nwritable_roots = ["/mine"]\n', roots);
    expect(first.changed).toBe(true);
    expect((parse(first.content) as any).sandbox_workspace_write.writable_roots).toEqual(["/mine", "/h/.claude/projects", "/h/.claude/memory-global"]);
    expect(codexConfigPlan(first.content, roots)).toEqual({ changed: false, content: first.content });
  });
});
