#!/usr/bin/env bun
// Reproducible latency benchmark for 048-loop-guard (Design A vs Design B, and
// native-hook.ts no-op PostToolUse vs thin standalone hook on Codex, Grok, agy).
// Usage: bun .claude/plans/048-loop-guard/bench-hooks.ts [--native-hook PATH]
// Writes temporary fixtures only under $TMPDIR; reports to stdout.
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { claudeConfigDir } from "../../hooks/lib/paths";
import { readTranscriptTail } from "../../hooks/lib/transcript";
import { readTail } from "../../hooks/turn-nudges";

const pct = (sorted: number[], p: number) => sorted[Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length))] ?? 0;

function summarizeHookRuns(cfgDir: string) {
  const dir = join(cfgDir, "learned", "hook-runs");
  if (!existsSync(dir)) return;
  const byHook = new Map<string, number[]>();
  for (const f of readdirSync(dir).filter((x) => x.endsWith(".jsonl")).sort()) {
    for (const line of readFileSync(join(dir, f), "utf8").split("\n")) {
      if (!line) continue;
      try {
        const r = JSON.parse(line);
        if (typeof r.ms !== "number") continue;
        const k = `${r.host}:${r.hook}:${r.event ?? "?"}`;
        const arr = byHook.get(k) ?? [];
        arr.push(r.ms);
        byHook.set(k, arr);
      } catch {}
    }
  }
  console.log("=== 1. Production hook-runs latency (~/.claude/learned/hook-runs/*.jsonl) ===");
  const interesting = [
    "claude:turn-nudges.ts:PostToolUse",
    "claude:design-file-hint.ts:PreToolUse",
    "claude:headless-model-gate.ts:PreToolUse",
    "claude:bash-output-shaper.ts:PreToolUse",
    "codex:native-hook.ts:PreToolUse",
    "agy:native-hook.ts:PreToolUse",
    "agy:native-hook.ts:PreInvocation",
  ];
  for (const k of interesting) {
    const arr = byHook.get(k);
    if (!arr?.length) continue;
    arr.sort((a, b) => a - b);
    const mean = arr.reduce((a, b) => a + b, 0) / arr.length;
    console.log(
      k.padEnd(42),
      `n=${String(arr.length).padStart(6)}`,
      `mean=${mean.toFixed(1).padStart(5)}ms`,
      `p50=${pct(arr, 50).toFixed(1).padStart(5)}ms`,
      `p95=${pct(arr, 95).toFixed(1).padStart(5)}ms`,
      `p99=${pct(arr, 99).toFixed(1).padStart(5)}ms`,
    );
  }
}

function timeRuns(fn: () => void, n: number) {
  fn(); // warmup
  const times: number[] = [];
  for (let i = 0; i < n; i++) {
    const t0 = performance.now();
    fn();
    times.push(performance.now() - t0);
  }
  times.sort((a, b) => a - b);
  return {
    mean: times.reduce((a, b) => a + b, 0) / times.length,
    p50: pct(times, 50),
    p95: pct(times, 95),
  };
}

function fmt(label: string, r: { mean: number; p50: number; p95: number }, digits = 1) {
  console.log(`${label.padEnd(46)} mean=${r.mean.toFixed(digits).padStart(6)}ms  p50=${r.p50.toFixed(digits).padStart(6)}ms  p95=${r.p95.toFixed(digits).padStart(6)}ms`);
}

function findTranscriptPair(cfgDir: string): { big?: string; small?: string } {
  const root = join(cfgDir, "projects");
  if (!existsSync(root)) return {};
  let big: string | undefined, small: string | undefined;
  for (const d of readdirSync(root)) {
    const full = join(root, d);
    try {
      for (const f of readdirSync(full)) {
        if (!f.endsWith(".jsonl")) continue;
        const p = join(full, f);
        const s = statSync(p).size;
        if (!big && s > 1_500_000 && s < 5_000_000) big = p;
        if (!small && s > 10_000 && s < 100_000) small = p;
        if (big && small) return { big, small };
      }
    } catch {}
  }
  return { big, small };
}

if (import.meta.main) {
  const { values } = parseArgs({ options: { "native-hook": { type: "string" } } });
  const cfgDir = claudeConfigDir();
  summarizeHookRuns(cfgDir);

  const repoRoot = resolve(import.meta.dir, "../../..");
  const turnNudges = join(repoRoot, ".claude/hooks/turn-nudges.ts");
  const nativeHook = values["native-hook"] ? resolve(values["native-hook"]) : join(repoRoot, ".claude/hooks/native-hook.ts");
  const dir = mkdtempSync(join(tmpdir(), "lg-bench-"));
  const env = { ...process.env, NODE_ENV: "test" };

  try {
    const thinHook = join(dir, "thin-loop-guard.ts");
    const stateFile = join(dir, "state.jsonl");
    writeFileSync(
      thinHook,
      `import { createHash } from "node:crypto";
import { appendFileSync, readFileSync } from "node:fs";
const raw = await new Response(Bun.stdin.stream()).text();
const p = JSON.parse(raw);
const err = typeof p.error === "string" ? p.error : (p.tool_response?.is_error ? String(p.tool_response.error ?? "") : "");
if (!err) process.exit(0);
const h = createHash("sha256").update(err).digest("hex").slice(0, 16);
appendFileSync(${JSON.stringify(stateFile)}, JSON.stringify({ ts: Date.now(), h }) + "\\n");
readFileSync(${JSON.stringify(stateFile)}, "utf8");
`,
    );

    const { big, small } = findTranscriptPair(cfgDir);
    if (big && small) {
      console.log("\n=== 2. In-process readTail vs append-only JSONL (30 runs) ===");
      fmt("readTail(1MB) [turn-nudges]", timeRuns(() => { readTail(readTranscriptTail(big, 1024 * 1024)); }, 30), 2);
      fmt("readTail(small ~15-100KB)", timeRuns(() => { readTail(readTranscriptTail(small, 1024 * 1024)); }, 30), 2);
      fmt("append-only JSONL append+read", timeRuns(() => {
        const { appendFileSync, readFileSync } = require("node:fs");
        appendFileSync(stateFile, `{"ts":${Date.now()},"k":"a:b","t":"Bash"}\n`);
        readFileSync(stateFile, "utf8");
      }, 30), 3);

      console.log("\n=== 3. End-to-end spawn: turn-nudges vs thin hook (15 runs) ===");
      const payBig = JSON.stringify({ hook_event_name: "PostToolUse", session_id: "b", cwd: dir, transcript_path: big, tool_name: "Bash", tool_input: { command: "git status" } });
      const paySmall = JSON.stringify({ hook_event_name: "PostToolUse", session_id: "b", cwd: dir, transcript_path: small, tool_name: "Bash", tool_input: { command: "git status" } });
      fmt("bun turn-nudges.ts (1MB tail)", timeRuns(() => { execFileSync("bun", [turnNudges], { input: payBig, env }); }, 15));
      fmt("bun turn-nudges.ts (small)", timeRuns(() => { execFileSync("bun", [turnNudges], { input: paySmall, env }); }, 15));
    }

    console.log("\n=== 4. Per-call no-op PostToolUse cost: native-hook.ts vs thin hook (20 runs) ===");
    const codexNoop = JSON.stringify({ session_id: "s1", tool_name: "read_file", tool_input: { path: "a.ts" }, tool_response: { ok: true } });
    const grokNoop = JSON.stringify({ sessionId: "s1", toolName: "read_file", toolInput: { path: "a.ts" }, toolResponse: { ok: true } });
    const agyNoop = JSON.stringify({ conversationId: "s1", toolCall: { name: "view_file", args: { AbsolutePath: "/a.ts" } } });
    const agyErr = JSON.stringify({ conversationId: "s1", toolCall: { name: "run_command", args: { CommandLine: "bun test" } }, error: "exit status 1" });

    fmt("bun -e '' (Bun floor)", timeRuns(() => { execFileSync("bun", ["-e", ""], { env }); }, 20));
    fmt("native-hook.ts (codex no-op)", timeRuns(() => { execFileSync("bun", [nativeHook, "--host", "codex", "--event", "PreToolUse"], { input: codexNoop, env }); }, 20));
    fmt("native-hook.ts (grok no-op)", timeRuns(() => { execFileSync("bun", [nativeHook, "--host", "grok", "--event", "PreToolUse"], { input: grokNoop, env }); }, 20));
    fmt("native-hook.ts (agy no-op)", timeRuns(() => { execFileSync("bun", [nativeHook, "--host", "agy", "--event", "PreToolUse"], { input: agyNoop, env }); }, 20));
    fmt("thin loop-guard (codex no-op Post)", timeRuns(() => { execFileSync("bun", [thinHook, "--host", "codex", "--event", "PostToolUse"], { input: codexNoop, env }); }, 20));
    fmt("thin loop-guard (grok no-op Post)", timeRuns(() => { execFileSync("bun", [thinHook, "--host", "grok", "--event", "PostToolUse"], { input: grokNoop, env }); }, 20));
    fmt("thin loop-guard (agy no-op Post)", timeRuns(() => { execFileSync("bun", [thinHook, "--host", "agy", "--event", "PostToolUse"], { input: agyNoop, env }); }, 20));
    fmt("thin loop-guard (agy error Post)", timeRuns(() => { execFileSync("bun", [thinHook, "--host", "agy", "--event", "PostToolUse"], { input: agyErr, env }); }, 20));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
