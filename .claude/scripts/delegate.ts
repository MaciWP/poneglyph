#!/usr/bin/env bun
// Launches cheap read-only headless workers by role, on Claude, Codex or Antigravity.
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

/** Pages the worker reported as prompt injection; null when its answer is not the web role's JSON. */
export function countInjectionFlags(rawAnswer: string): number | null {
  try {
    const flags = JSON.parse(rawAnswer)?.injection_flags;
    return Array.isArray(flags) ? flags.length : null;
  } catch {
    return null;
  }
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

function appendDelegationLog(cwd: string, line: string): void {
  try {
    const file = learnedLog(cwd, "delegation.log");
    mkdirSync(dirname(file), { recursive: true });
    appendFileSync(file, line + "\n");
  } catch {
    // best-effort telemetry
  }
}

const KILL_GRACE_MS = 2000;

/** Reads a pipe as it arrives, so a run cut by its time limit keeps its partial output. */
function drain(stream: ReadableStream<Uint8Array>): { done: Promise<void>; text: () => string; cancel: () => void } {
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  let text = "";
  const done = (async () => {
    for (let r = await reader.read(); !r.done; r = await reader.read()) text += decoder.decode(r.value, { stream: true });
  })();
  return { done, text: () => text + decoder.decode(), cancel: () => void reader.cancel().catch(() => {}) };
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
  let expire = () => {};
  const expired = new Promise<void>((done) => { expire = done; });
  let grace: ReturnType<typeof setTimeout> | undefined;
  const timer = setTimeout(() => {
    timedOut = true;
    proc.kill();
    // A process the child left behind keeps the pipes open: stop waiting for it and keep what was read.
    grace = setTimeout(() => {
      proc.kill("SIGKILL");
      expire();
    }, KILL_GRACE_MS);
  }, timeoutSec * 1000);
  const out = drain(proc.stdout);
  const err = drain(proc.stderr);
  try {
    await Promise.race([Promise.all([out.done, err.done, proc.exited]), expired]);
    return { stdout: out.text(), stderr: err.text(), exitCode: timedOut ? 124 : await proc.exited, timedOut };
  } finally {
    clearTimeout(timer);
    clearTimeout(grace);
    out.cancel();
    err.cancel();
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

export async function executeSingle(input: SingleRunInput): Promise<SingleRunResult> {
  const role = resolveRoleProfile(input.roleName, input.coreRoot);
  const runId = `${new Date().toISOString().replace(/[:.]/g, "-")}-${role.name}-${Math.random().toString(36).slice(2, 6)}`;
  const runDir = join(tmpdir(), "poneglyph-delegate", runId);
  const resultPath = join(runDir, "result.md");
  const metaPath = join(runDir, "meta.json");
  const workDir = role.workspace === "empty-tmp" ? join(runDir, "workspace") : input.cwd;

  const spec = buildLaunchSpec({
    role,
    task: input.task,
    cwd: input.cwd,
    workDir,
    harness: input.harness,
    model: input.model,
    effort: input.effort,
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
      model: spec.model,
      effort: spec.effort,
      tools: spec.tools,
      workDir: spec.workDir,
      argv: spec.argv,
    };
    return { dryRun: true, meta: dryMeta, header: "", answer: "", resultPath, stderr: "", exitCode: 0 };
  }

  mkdirSync(runDir, { recursive: true });
  if (role.workspace === "empty-tmp") mkdirSync(workDir, { recursive: true });

  const beforeGit = role.workspace === "cwd" ? gitStatusSnapshot(input.cwd) : null;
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

  if (spec.harness === "claude") {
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
    // The raw stream is never an answer.
    rawAnswer = parsed.answer;
  } else if (spec.harness === "agy") {
    const parsed = parseAgyStream(rawOut);
    firstCtx = parsed.firstCtx;
    turns = parsed.turns;
    sessionId = parsed.sessionId;
    childError = parsed.error;
    // The raw stream is never an answer.
    rawAnswer = parsed.answer;
  }

  if (!childError && proc.exitCode === 0 && !rawAnswer.trim()) childError = "empty response";
  const exitCode = childError && proc.exitCode === 0 ? 1 : proc.exitCode;
  const injectionFlags = childError || role.trust !== "untrusted-web" ? null : countInjectionFlags(rawAnswer);
  let answer = wrapProvenance(role, rawAnswer);

  const mutations = role.workspace === "cwd" ? detectReadOnlyMutation(beforeGit, gitStatusSnapshot(input.cwd)) : [];
  if (mutations.length) {
    answer = `WARNING: read-only role "${role.name}" modified working tree:\n${mutations.map((m) => `- ${m}`).join("\n")}\n\n${answer}`;
  }

  writeFileSync(resultPath, answer);
  // What a run cut short had printed: kept apart, because it is not an answer.
  const partialPath = proc.timedOut && !rawAnswer.trim() && rawOut.trim() ? join(runDir, "partial.txt") : undefined;
  if (partialPath) writeFileSync(partialPath, wrapProvenance(role, rawOut));
  const meta: Record<string, unknown> = {
    at: new Date().toISOString(),
    runId,
    role: role.name,
    trust: role.trust,
    harness: spec.harness,
    model: spec.model,
    effort: spec.effort,
    firstCtx,
    turns,
    wallMs,
    costUsd,
    ...(sessionId ? { sessionId } : {}),
    ...(injectionFlags !== null ? { injectionFlags } : {}),
    ...(webCalls !== undefined ? { webCalls } : {}),
    exitCode,
    ...(childError ? { error: childError } : {}),
    timedOut: proc.timedOut,
    mutations,
    resultPath,
  };
  writeFileSync(metaPath, JSON.stringify(meta, null, 2) + "\n");

  const webSuffix = (webCalls !== undefined ? ` webCalls=${webCalls}` : "") + (injectionFlags !== null ? ` injectionFlags=${injectionFlags}` : "");
  appendDelegationLog(
    input.cwd,
    `${meta.at} role=${role.name} harness=${spec.harness} model=${spec.model} firstCtx=${firstCtx} turns=${turns} wallMs=${wallMs} cost=${costUsd === null ? "-" : costUsd.toFixed(6)} rc=${exitCode}${webSuffix}`,
  );

  const header = `[delegate] role=${role.name} harness=${spec.harness} model=${spec.model} firstCtx=${firstCtx} wall=${(wallMs / 1000).toFixed(1)}s cost=${costUsd === null ? "-" : `$${costUsd.toFixed(4)}`}${webSuffix} result=${resultPath}`;
  const stderr = proc.timedOut
    ? `delegate timed out after ${role.timeoutSec}s${partialPath ? `; what it printed is in ${partialPath}` : ""}${proc.stderr ? `\n${proc.stderr}` : ""}`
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
    "  --harness <id>         Override harness: claude | agy | codex",
    "  --model <id>           Override model ID/alias",
    "  --effort <level>       Override effort: low | medium | high",
    "  --allow-expensive      Explicit opt-in required for Opus/Fable models",
    "  --provider-approved    Confirms user consent for a cross-provider launch",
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
      "allow-expensive": { type: "boolean" },
      "provider-approved": { type: "boolean" },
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
  const shared = {
    cwd,
    coreRoot,
    harness: values.harness as DelegateHarness | undefined,
    model: values.model,
    effort: values.effort as DelegateEffort | undefined,
    allowExpensive: values["allow-expensive"],
    providerApproved: values["provider-approved"],
    dryRun: values["dry-run"],
  };

  if (values["list-roles"]) {
    const roles = listRoles(coreRoot);
    if (values.json) {
      console.log(
        JSON.stringify(
          roles.map((r) => ({
            name: r.name,
            harness: r.harness,
            model: r.model,
            effort: r.effort,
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
        console.log(`${r.name.padEnd(16)} ${String(r.harness).padEnd(8)} ${r.model.padEnd(20)}  ${r.description}`);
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
        ...shared,
        roleName: itemRole,
        task: item.task,
        cwd: resolve(item.cwd ?? cwd),
        harness: item.harness ?? shared.harness,
        model: item.model ?? shared.model,
        effort: item.effort ?? shared.effort,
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

  const res = await executeSingle({ ...shared, roleName: values.role, task });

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
