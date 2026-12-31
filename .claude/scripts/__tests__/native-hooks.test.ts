import { describe, expect, it } from "bun:test";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parse } from "smol-toml";
import { hookFilePlan, installHookFile, mergeNativeHooks, nativeHookConfig } from "../lib/native-hooks";
import { grokConfigPlan } from "../sync-grok";

describe("host-owned configuration preservation", () => {
  it("preserves foreign handlers and group metadata through repeated sync", () => {
    const foreign = { description: "User settings", hooks: {
      PreToolUse: [{ matcher: "Bash", timeout: 42, hooks: [{ type: "command", command: "local-integration" }] }],
      SessionStart: [{ hooks: [{ type: "command", command: "session-integration" }] }],
    } };
    const desired = nativeHookConfig("codex", "/source with spaces/poneglyph");
    const result = mergeNativeHooks(foreign, desired);
    expect(result.hooks.PreToolUse[0]).toEqual(foreign.hooks.PreToolUse[0]);
    expect(result.hooks.SessionStart).toEqual(foreign.hooks.SessionStart);
    expect(result.description).toBe(foreign.description);
    expect(mergeNativeHooks(result, desired)).toEqual(result);
    expect(foreign.hooks.PreToolUse).toHaveLength(1);
  });

  it("T5.4 hooks every tool call and the prompt on both hosts, and merges idempotently", () => {
    const desired = nativeHookConfig("codex", "/source");
    expect(desired.hooks.PreToolUse.map((g: any) => g.matcher)).toEqual([undefined]);
    expect(Object.keys(desired.hooks)).toEqual(["PreToolUse", "UserPromptSubmit", "Stop"]);
    const merged = mergeNativeHooks({}, desired);
    expect(mergeNativeHooks(merged, desired)).toEqual(merged);
    const grok = nativeHookConfig("grok", "/source");
    expect(grok.hooks.PreToolUse.map((g: any) => g.matcher)).toEqual([undefined]);
    expect(Object.keys(grok.hooks)).toEqual(["PreToolUse", "UserPromptSubmit"]);
  });

  it("drops the loop-guard hook an older version installed, and keeps the foreign one beside it", () => {
    const old = { hooks: { PostToolUse: [{ hooks: [{ type: "command", command: 'bun "/old/.claude/hooks/loop-guard.ts" --host codex --event PostToolUse' }, { type: "command", command: "local" }] }] } };
    expect(mergeNativeHooks(old, nativeHookConfig("codex", "/source")).hooks.PostToolUse).toEqual([{ hooks: [{ type: "command", command: "local" }] }]);
    old.hooks.PostToolUse[0].hooks.pop();
    expect(mergeNativeHooks(old, nativeHookConfig("codex", "/source")).hooks).not.toHaveProperty("PostToolUse");
  });

  it("rejects malformed settings and a previous core's hook before overwriting", () => {
    const desired = nativeHookConfig("codex", "/new-core");
    expect(() => mergeNativeHooks({ hooks: { Stop: {} } }, desired)).toThrow();
    expect(() => mergeNativeHooks(nativeHookConfig("codex", "/old-core"), desired)).toThrow("different Poneglyph");
    expect(() => nativeHookConfig("codex", "/unsafe$root")).toThrow("quoted");
  });

  it("writes a native hook file once and preserves its bytes on subsequent sync", () => {
    const dir = mkdtempSync(join(tmpdir(), "native-hook-config-"));
    const file = join(dir, "hooks.json");
    const desired = nativeHookConfig("grok", "/source");
    expect(hookFilePlan(file, desired).status).toBe("missing");
    installHookFile(file, desired);
    const before = readFileSync(file, "utf8");
    expect(Object.keys(JSON.parse(before).hooks)).toEqual(["PreToolUse", "UserPromptSubmit"]);
    expect(hookFilePlan(file, desired).status).toBe("linked");
    installHookFile(file, desired);
    expect(readFileSync(file, "utf8")).toBe(before);
    writeFileSync(file, "{broken");
    expect(() => installHookFile(file, desired)).toThrow();
    expect(readFileSync(file, "utf8")).toBe("{broken");
  });

  it("owns Grok's inherited-hook flag, the context policy, the router agent toggle and native memory off, preserves the rest, and becomes byte-stable", () => {
    const original = '[permissions]\nmode = "ask"\n[compat.claude]\nskills = true\nhooks = true\n[plugins]\npaths = ["custom"]\n';
    const result = grokConfigPlan(original);
    expect(result.changed).toBe(true);
    const before = parse(original) as any;
    before.compat.claude.hooks = false;
    before.models = { default_reasoning_effort: "high" };
    before.model = { "grok-4.6": { context_window: 500000 } };
    before.session = { auto_compact_threshold_percent: 60 };
    before.subagents = { toggle: { "prompt-router": false } };
    before.memory_v2 = { enabled: false };
    expect(parse(result.content)).toEqual(before);
    expect(grokConfigPlan(result.content)).toEqual({ changed: false, content: result.content });
  });
});
