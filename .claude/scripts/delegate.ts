#!/usr/bin/env bun
// Cross-host role-based separate-terminal/process agent launcher (Plans 047 & 049).
// Usage:
//   bun .claude/scripts/delegate.ts --role <role> --task "<text>" [--cwd <dir>] [options]
//   bun .claude/scripts/delegate.ts --batch <tasks.json> [--concurrency 5] [options]
//   bun .claude/scripts/delegate.ts --list-roles
import { spawnSync } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { learnedLog } from "../hooks/lib/paths";
import {
  buildLaunchSpec,
  type DelegateEffort,
  type DelegateHarness,
  type DelegateTransport,
  listRoles,
  parseAgyStream,
  parseClaudeStream,
  resolveRoleProfile,
  WEB_TOOLS,
  type RoleProfile,
} from "./lib/delegate-roles";

export const INLINE_BYTE_LIMIT = 4096;
export const PREVIEW_LINES = 40;
export const DEFAULT_BATCH_CONCURRENCY = 5;
export const MAX_BATCH_CONCURRENCY = 5;
export const MAX_BATCH_TASKS = 20;

export interface WebTelemetry {
  tiers: { A: number; B: number; C: number; D: number };
  injectionFlags: number;
}

export interface BatchItem {
  id?: string;
  role?: string;
  task: string;
  cwd?: string;
  harness?: DelegateHarness;
  model?: string;
  effort?: DelegateEffort;
}

export interface BatchOutcome<R> {
  index: number;
  status: "fulfilled" | "rejected";
  value?: R;
  reason?: string;
}

export function gitStatusSnapshot(cwd: string): string | null {
  const res = spawnSync("git", ["-C", cwd, "--no-optional-locks", "status", "--porcelain"], { encoding: "utf8" });
  return res.status === 0 ? res.stdout : null;
}

export function detectReadOnlyMutation(before: string | null, after: string | null): string[] {
  if (before === null || after === null || before === after) return [];
  const prev = new Set(before.split("\n").filter(Boolean));
  return after.split("\n").filter((l) => l && !prev.has(l));
}

export function extractWebTelemetry(rawAnswer: string): WebTelemetry | null {
  const trimmed = rawAnswer.trim();
  if (!trimmed.startsWith("{")) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
  const obj = parsed as Record<string, unknown>;
  if (!Array.isArray(obj.sources) && !Array.isArray(obj.injection_flags)) return null;
  const tiers = { A: 0, B: 0, C: 0, D: 0 };
  if (Array.isArray(obj.sources)) {
    for (const s of obj.sources) {
      if (s && typeof s === "object" && !Array.isArray(s)) {
        const t = (s as Record<string, unknown>).tier;
        if (t === "A" || t === "B" || t === "C" || t === "D") tiers[t]++;
      }
    }
  }
  const injectionFlags = Array.isArray(obj.injection_flags) ? obj.injection_flags.length : 0;
  return { tiers, injectionFlags };
}

export function wrapProvenance(role: Pick<RoleProfile, "name" | "trust">, answer: string): string {
  if (role.trust !== "untrusted-web") return answer;
  const trimmed = answer.trim();
  if (!trimmed) return answer;
  if (trimmed.startsWith("<untrusted-web-findings ") && trimmed.endsWith("</untrusted-web-findings>")) {
    return trimmed;
  }
  return `<untrusted-web-findings role="${role.name}" trust="untrusted-web">\n${trimmed}\n</untrusted-web-findings>`;
}

export function formatDelegateOutput(header: string, answer: string, resultPath: string): string {
  const bytes = Buffer.byteLength(answer, "utf8");
  if (bytes <= INLINE_BYTE_LIMIT) return `${header}\n\n${answer.trim()}\n`;
  const preview = answer.split("\n").slice(0, PREVIEW_LINES).join("\n");
  return `${header}\n\n${preview}\n\n[truncated: ${bytes} bytes total — Read ${resultPath} for full output]\n`;
}

export function parseAosSessionId(stdout: string): string | null {
  try {
    const parsed = JSON.parse(stdout) as { id?: unknown; agentId?: unknown; sessionId?: unknown };
    const id = parsed.id ?? parsed.agentId ?? parsed.sessionId;
    if (typeof id === "string" && id.trim()) return id.trim();
  } catch {
    const m = stdout.match(/\b(?:id|agentId|sessionId)["']?\s*[:=]\s*["']?([a-zA-Z0-9_-]+)/);
    if (m?.[1]) return m[1];
  }
  return null;
}

export function buildAosCloseCommands(sessionId: string, timeoutSec: number): { wait: string[]; read: string[]; stop: string[]; rm: string[] } {
  return {
    wait: ["aos", "wait", sessionId, "--quiet-ms", "3000", "--timeout-ms", String(timeoutSec * 1000)],
    read: ["aos", "read", sessionId, "--lines", "200", "--plain"],
    stop: ["aos", "stop", sessionId],
    rm: ["aos", "rm", sessionId],
  };
}

/** Run up to `concurrency` async tasks in parallel with full fault isolation (never cancels siblings). */
export async function runBatchWithConcurrency<T, R>(
  items: T[],
  concurrency: number,
  worker: (item: T, index: number) => Promise<R>,
): Promise<BatchOutcome<R>[]> {
  if (!items.length) return [];
  const limit = Math.max(1, Math.min(MAX_BATCH_CONCURRENCY, Math.floor(concurrency) || DEFAULT_BATCH_CONCURRENCY));
  const results = new Array<BatchOutcome<R>>(items.length);
  let next = 0;

  async function lane(): Promise<void> {
    while (true) {
      const idx = next++;
      if (idx >= items.length) return;
      try {
        const value = await worker(items[idx], idx);
        results[idx] = { index: idx, status: "fulfilled", value };
      } catch (err) {
        results[idx] = {
          index: idx,
          status: "rejected",
          reason: err instanceof Error ? err.message : String(err),
        };
      }
    }
  }

  await Promise.allSettled(Array.from({ length: Math.min(limit, items.length) }, () => lane()));
  return results;
}

function resolveAosLocation(): string | undefined {
  const res = spawnSync("aos", ["self"], { encoding: "utf8" });
  if (res.status !== 0) return undefined;
  try {
    const parsed = JSON.parse(res.stdout) as { location?: string; locationId?: string };
    return parsed.location ?? parsed.locationId;
  } catch {
    const match = res.stdout.match(/location(?:Id)?["']?\s*[:=]\s*["']?([^\s"',}]+)/i);
    return match?.[1];
  }
}

function appendDelegationLog(cwd: string, line: string): void {
  try {
    const file = learnedLog(cwd, "delegation.log");
    mkdirSync(dirname(file), { recursive: true });
    appendFileSync(file, line + "\n");
  } catch {
    // best-effort telemetry
  }
}

export async function execChild(
  argv: string[],
  workDir: string,
  timeoutSec: number,
  stdinText?: string,
): Promise<{ stdout: string; stderr: string; exitCode: number; timedOut: boolean }> {
  const proc = Bun.spawn(argv, {
    cwd: workDir,
    stdin: stdinText !== undefined ? new TextEncoder().encode(stdinText) : "ignore",
    // Tells the child's own hooks they run inside a headless worker (native-hook.ts skips agy's
    // per-turn work).
    env: { ...process.env, PONEGLYPH_DELEGATE: "1" },
    stdout: "pipe",
    stderr: "pipe",
  });
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    try {
      proc.kill();
    } catch {
      // ignore if already exited
    }
  }, timeoutSec * 1000);
  try {
    const [stdout, stderr, exitCode] = await Promise.all([
      new Response(proc.stdout).text(),
      new Response(proc.stderr).text(),
      proc.exited,
    ]);
    return { stdout, stderr, exitCode: timedOut ? 124 : exitCode, timedOut };
  } finally {
    clearTimeout(timer);
  }
}

interface SingleRunInput {
  roleName: string;
  task: string;
  cwd: string;
  coreRoot: string;
  harness?: DelegateHarness;
  model?: string;
  effort?: DelegateEffort;
  via?: DelegateTransport;
  location?: string;
  worktree?: string;
  keepSession?: boolean;
  keepOpen?: boolean;
  resumeSessionId?: string;
  allowRoBash?: boolean;
  allowWrite?: boolean;
  allowExpensive?: boolean;
  providerApproved?: boolean;
  dryRun?: boolean;
}

interface SingleRunResult {
  dryRun?: boolean;
  meta: Record<string, unknown>;
  header: string;
  answer: string;
  resultPath: string;
  stderr: string;
  exitCode: number;
}

async function executeSingle(input: SingleRunInput): Promise<SingleRunResult> {
  const role = resolveRoleProfile(input.roleName, input.cwd, input.coreRoot);
  const runId = `${new Date().toISOString().replace(/[:.]/g, "-")}-${role.name}-${Math.random().toString(36).slice(2, 6)}`;
  const runDir = join(tmpdir(), "poneglyph-delegate", runId);
  const briefPath = join(runDir, "brief.md");
  const resultPath = join(runDir, "result.md");
  const metaPath = join(runDir, "meta.json");
  const workDir = role.workspace === "empty-tmp" ? join(runDir, "workspace") : input.cwd;
  const transport = input.via ?? role.transport;
  const location = transport === "aos" ? (input.location ?? resolveAosLocation()) : undefined;

  const spec = buildLaunchSpec({
    role,
    task: input.task,
    cwd: input.cwd,
    workDir,
    briefPath,
    harness: input.harness,
    model: input.model,
    effort: input.effort,
    transport,
    location,
    worktree: input.worktree,
    keepSession: input.keepSession,
    resumeSessionId: input.resumeSessionId,
    allowRoBash: input.allowRoBash,
    allowWrite: input.allowWrite,
    allowExpensive: input.allowExpensive,
    providerApproved: input.providerApproved,
  });

  if (input.dryRun) {
    const dryMeta = {
      dryRun: true,
      role: role.name,
      trust: role.trust,
      outputSchema: role.outputSchema,
      harness: spec.harness,
      transport: spec.transport,
      model: spec.model,
      effort: spec.effort,
      loadSettings: spec.loadSettings,
      tools: spec.tools,
      workDir: spec.workDir,
      argv: spec.argv,
    };
    return { dryRun: true, meta: dryMeta, header: "", answer: "", resultPath, stderr: "", exitCode: 0 };
  }

  mkdirSync(runDir, { recursive: true });
  if (role.workspace === "empty-tmp") mkdirSync(workDir, { recursive: true });
  writeFileSync(briefPath, spec.briefText);

  const beforeGit = role.readOnly && role.workspace === "cwd" ? gitStatusSnapshot(input.cwd) : null;
  const t0 = Date.now();
  const proc = await execChild(spec.argv, spec.workDir, role.timeoutSec, spec.stdin);
  const wallMs = Date.now() - t0;

  const rawOut = proc.stdout ?? "";
  let firstCtx = 0;
  let turns = 0;
  let costUsd: number | null = null;
  let sessionId: string | undefined;
  let rawAnswer = rawOut;
  let childError: string | undefined;
  let webCalls: number | undefined;

  if (spec.transport === "headless" && spec.harness === "claude") {
    const parsed = parseClaudeStream(rawOut);
    firstCtx = parsed.firstCtx;
    turns = parsed.turns;
    costUsd = parsed.costUsd;
    sessionId = parsed.sessionId;
    childError = parsed.error;
    if (role.trust === "untrusted-web") {
      webCalls = [...WEB_TOOLS].reduce((n, t) => n + (parsed.toolCalls?.[t] ?? 0), 0);
      // An answer with no search or fetch behind it is the model's memory, not research.
      if (!childError && webCalls === 0) childError = "no web tool call";
    }
    // An error result has no answer: never hand back the raw stream as one.
    rawAnswer = childError ? parsed.answer : parsed.answer || rawOut;
  } else if (spec.transport === "headless" && spec.harness === "agy") {
    const parsed = parseAgyStream(rawOut);
    firstCtx = parsed.firstCtx;
    turns = parsed.turns;
    sessionId = parsed.sessionId;
    childError = parsed.error;
    // An error result has no answer: never hand back the raw stream as one.
    rawAnswer = childError ? parsed.answer : parsed.answer || rawOut;
  } else if (spec.transport === "aos" && proc.exitCode === 0) {
    const aosId = parseAosSessionId(rawOut);
    if (aosId) sessionId = aosId;
    if (aosId && !input.keepOpen) {
      const cmds = buildAosCloseCommands(aosId, role.timeoutSec);
      spawnSync(cmds.wait[0], cmds.wait.slice(1), { encoding: "utf8", timeout: (role.timeoutSec + 10) * 1000 });
      const readRes = spawnSync(cmds.read[0], cmds.read.slice(1), { encoding: "utf8", timeout: 15_000 });
      if (readRes.status === 0 && readRes.stdout?.trim()) rawAnswer = readRes.stdout;
      spawnSync(cmds.stop[0], cmds.stop.slice(1), { stdio: "ignore", timeout: 10_000 });
      spawnSync(cmds.rm[0], cmds.rm.slice(1), { stdio: "ignore", timeout: 10_000 });
    }
  }

  const exitCode = childError && proc.exitCode === 0 ? 1 : proc.exitCode;
  // Source tiers count only in a run that really searched: a denied run still self-reports sources.
  const webTelemetry = childError ? null : extractWebTelemetry(rawAnswer);
  let answer = wrapProvenance(role, rawAnswer);

  const mutations = role.readOnly && role.workspace === "cwd" ? detectReadOnlyMutation(beforeGit, gitStatusSnapshot(input.cwd)) : [];
  if (mutations.length) {
    answer = `WARNING: read-only role "${role.name}" modified working tree:\n${mutations.map((m) => `- ${m}`).join("\n")}\n\n${answer}`;
  }

  writeFileSync(resultPath, answer);
  const meta: Record<string, unknown> = {
    at: new Date().toISOString(),
    runId,
    role: role.name,
    trust: role.trust,
    harness: spec.harness,
    transport: spec.transport,
    model: spec.model,
    effort: spec.effort,
    firstCtx,
    turns,
    wallMs,
    costUsd,
    ...(sessionId ? { sessionId } : {}),
    ...(webTelemetry ? { tiers: webTelemetry.tiers, injectionFlags: webTelemetry.injectionFlags } : {}),
    ...(webCalls !== undefined ? { webCalls } : {}),
    exitCode,
    ...(childError ? { error: childError } : {}),
    timedOut: proc.timedOut,
    mutations,
    resultPath,
  };
  writeFileSync(metaPath, JSON.stringify(meta, null, 2) + "\n");

  const tierSuffix = (webCalls !== undefined ? ` webCalls=${webCalls}` : "") + (webTelemetry
    ? ` tiers=A:${webTelemetry.tiers.A},B:${webTelemetry.tiers.B},C:${webTelemetry.tiers.C},D:${webTelemetry.tiers.D} injectionFlags=${webTelemetry.injectionFlags}`
    : "");
  appendDelegationLog(
    input.cwd,
    `${meta.at} role=${role.name} harness=${spec.harness} transport=${spec.transport} model=${spec.model} firstCtx=${firstCtx} turns=${turns} wallMs=${wallMs} cost=${costUsd === null ? "-" : costUsd.toFixed(6)} rc=${exitCode}${tierSuffix}`,
  );

  const sessionToken = sessionId && (input.keepSession || input.resumeSessionId) ? ` session=${sessionId}` : "";
  const header = `[delegate] role=${role.name} harness=${spec.harness} transport=${spec.transport} model=${spec.model} firstCtx=${firstCtx} wall=${(wallMs / 1000).toFixed(1)}s cost=${costUsd === null ? "-" : `$${costUsd.toFixed(4)}`}${tierSuffix}${sessionToken} result=${resultPath}`;
  const stderr = proc.timedOut
    ? `delegate timed out after ${role.timeoutSec}s${proc.stderr ? `\n${proc.stderr}` : ""}`
    : childError
      ? `${spec.harness} error: ${childError}${proc.stderr ? `\n${proc.stderr}` : ""}`
      : proc.stderr;

  return { meta, header, answer, resultPath, stderr, exitCode };
}

function usage(): string {
  return [
    "delegate.ts --role <name> (--task <text> | --task-file <path>) [options]",
    "delegate.ts --batch <tasks.json> [--concurrency 5] [options]",
    "",
    "Options:",
    "  --role <name>          Role profile (e.g. code-explorer, doc-reader, web-researcher)",
    "  --task <text>          Task brief text (or pass --task-file <path>)",
    "  --task-file <path>     Read task brief from file",
    "  --batch <path.json>    Run up to 20 tasks in parallel with isolated failure handling",
    "  --concurrency <N>      Max parallel workers for --batch (default: 5, cap: 5)",
    "  --cwd <path>           Target repository directory (default: process.cwd())",
    "  --harness <id>         Override harness: claude | agy | codex | grok | freehand",
    "  --model <id>           Override model ID/alias",
    "  --effort <level>       Override effort: low | medium | high",
    "  --via <mode>           Transport: headless (default) | aos",
    "  --location <id>        Agentic OS location ID (auto-detected via `aos self` when omitted)",
    "  --worktree <name>      Claude git worktree name",
    "  --keep-session         Keep headless session persisted and print session_id for --resume",
    "  --resume <id>          Resume a persisted headless session by session_id",
    "  --allow-ro-bash        Add Bash to read-only Claude role (flips loadSettings: true for hooks)",
    "  --allow-write          Explicit opt-in required for custom write-capable roles",
    "  --allow-expensive      Explicit opt-in required for Opus/Fable models",
    "  --provider-approved    Confirms user consent for a cross-provider launch",
    "  --keep-open            Leave AOS terminal open after creation (for multi-turn steering)",
    "  --dry-run              Print resolved command and metadata without spawning",
    "  --list-roles           List available role profiles and exit",
    "  --json                 Emit JSON metadata to stdout",
    "  --help                 Show this help",
  ].join("\n");
}

async function main() {
  const { values } = parseArgs({
    options: {
      role: { type: "string" },
      task: { type: "string" },
      "task-file": { type: "string" },
      batch: { type: "string" },
      concurrency: { type: "string" },
      cwd: { type: "string" },
      harness: { type: "string" },
      model: { type: "string" },
      effort: { type: "string" },
      via: { type: "string" },
      location: { type: "string" },
      worktree: { type: "string" },
      "keep-session": { type: "boolean" },
      resume: { type: "string" },
      "allow-ro-bash": { type: "boolean" },
      "allow-write": { type: "boolean" },
      "allow-expensive": { type: "boolean" },
      "provider-approved": { type: "boolean" },
      "keep-open": { type: "boolean" },
      "dry-run": { type: "boolean" },
      "list-roles": { type: "boolean" },
      json: { type: "boolean" },
      help: { type: "boolean" },
    },
  });

  if (values.help) {
    console.log(usage());
    return;
  }

  const coreRoot = resolve(import.meta.dir, "..", "..");
  const cwd = resolve(values.cwd ?? process.cwd());

  if (values["list-roles"]) {
    const roles = listRoles(cwd, coreRoot);
    if (values.json) {
      console.log(
        JSON.stringify(
          roles.map((r) => ({
            name: r.name,
            harness: r.harness,
            model: r.model,
            effort: r.effort,
            readOnly: r.readOnly,
            workspace: r.workspace,
            trust: r.trust,
            outputSchema: r.outputSchema,
            description: r.description,
          })),
          null,
          2,
        ),
      );
    } else {
      for (const r of roles) {
        console.log(`${r.name.padEnd(16)} ${String(r.harness).padEnd(8)} ${r.model.padEnd(20)} ${r.readOnly ? "ro" : "rw"}  ${r.description}`);
      }
    }
    return;
  }

  if (values.batch) {
    if (!existsSync(values.batch)) throw new Error(`Batch file not found: ${values.batch}`);
    const parsed = JSON.parse(readFileSync(values.batch, "utf8")) as unknown;
    if (!Array.isArray(parsed) || parsed.length === 0) {
      throw new Error("Batch file must be a non-empty JSON array of task objects.");
    }
    if (parsed.length > MAX_BATCH_TASKS) {
      throw new Error(`Batch size ${parsed.length} exceeds cap of ${MAX_BATCH_TASKS} tasks.`);
    }
    const items = parsed as BatchItem[];
    const concurrency = values.concurrency ? Number(values.concurrency) : DEFAULT_BATCH_CONCURRENCY;
    const outcomes = await runBatchWithConcurrency(items, concurrency, async (item, index) => {
      const itemRole = item.role ?? values.role;
      if (!itemRole) throw new Error(`Batch item #${index} missing role (set item.role or --role).`);
      if (typeof item.task !== "string" || !item.task.trim()) {
        throw new Error(`Batch item #${index} missing non-empty task.`);
      }
      return executeSingle({
        roleName: itemRole,
        task: item.task,
        cwd: resolve(item.cwd ?? cwd),
        coreRoot,
        harness: item.harness ?? (values.harness as DelegateHarness | undefined),
        model: item.model ?? values.model,
        effort: item.effort ?? (values.effort as DelegateEffort | undefined),
        via: values.via as DelegateTransport | undefined,
        location: values.location,
        worktree: values.worktree,
        keepSession: values["keep-session"],
        allowRoBash: values["allow-ro-bash"],
        allowWrite: values["allow-write"],
        allowExpensive: values["allow-expensive"],
        providerApproved: values["provider-approved"],
        dryRun: values["dry-run"],
      });
    });

    const failed = outcomes.filter((o) => o.status === "rejected" || (o.value && o.value.exitCode !== 0));
    if (failed.length) process.exitCode = 1;

    if (values.json || values["dry-run"]) {
      console.log(
        JSON.stringify(
          outcomes.map((o, i) => ({
            id: items[i].id ?? `#${i}`,
            status: o.status,
            ...(o.status === "fulfilled" && o.value
              ? {
                  ...o.value.meta,
                  answer: Buffer.byteLength(o.value.answer) <= INLINE_BYTE_LIMIT ? o.value.answer : undefined,
                }
              : { error: o.reason }),
          })),
          null,
          2,
        ),
      );
      return;
    }

    for (let i = 0; i < outcomes.length; i++) {
      const o = outcomes[i];
      const tag = items[i].id ?? `#${i}`;
      if (o.status === "rejected" || !o.value) {
        process.stdout.write(`[batch:${tag}] ERROR: ${o.reason}\n`);
      } else {
        process.stdout.write(`[batch:${tag}] ${o.value.header}\n`);
        if (o.value.exitCode !== 0 && o.value.stderr) {
          process.stderr.write(`[batch:${tag}] ${o.value.stderr.trim()}\n`);
        }
      }
    }
    process.stdout.write(
      `[batch] total=${outcomes.length} ok=${outcomes.length - failed.length} failed=${failed.length}\n`,
    );
    return;
  }

  if (!values.role) throw new Error("--role is required (or pass --list-roles / --batch).");
  let task = values.task ?? "";
  if (values["task-file"]) {
    if (!existsSync(values["task-file"])) throw new Error(`Task file not found: ${values["task-file"]}`);
    task = readFileSync(values["task-file"], "utf8");
  }
  if (!task.trim()) throw new Error("Provide --task <text> or --task-file <path>.");

  const res = await executeSingle({
    roleName: values.role,
    task,
    cwd,
    coreRoot,
    harness: values.harness as DelegateHarness | undefined,
    model: values.model,
    effort: values.effort as DelegateEffort | undefined,
    via: values.via as DelegateTransport | undefined,
    location: values.location,
    worktree: values.worktree,
    keepSession: values["keep-session"],
    resumeSessionId: values.resume,
    allowRoBash: values["allow-ro-bash"],
    allowWrite: values["allow-write"],
    allowExpensive: values["allow-expensive"],
    providerApproved: values["provider-approved"],
    keepOpen: values["keep-open"],
    dryRun: values["dry-run"],
  });

  if (res.dryRun) {
    console.log(JSON.stringify(res.meta, null, 2));
    return;
  }

  if (res.exitCode !== 0) {
    process.stderr.write((res.stderr || `delegate exited with status ${res.exitCode}`).trim() + "\n");
    process.exitCode = res.exitCode;
  }

  if (values.json) {
    console.log(
      JSON.stringify(
        { ...res.meta, answer: Buffer.byteLength(res.answer) <= INLINE_BYTE_LIMIT ? res.answer : undefined },
        null,
        2,
      ),
    );
    return;
  }

  process.stdout.write(formatDelegateOutput(res.header, res.answer, res.resultPath));
}

if (import.meta.main) {
  main().catch((err) => {
    console.error(`delegate failed: ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  });
}
