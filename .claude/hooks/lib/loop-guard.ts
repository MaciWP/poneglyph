// Host-neutral loop detector shared across Claude Code, Codex, Grok Build, Antigravity and FreeHand.
// No model calls, no transcript I/O, no in-place state-file rewrites (append-only JSONL + atomic
// rename rotation > 64 KB to prevent concurrent-write races such as microsoft/TokenEconomizer#142).
import { createHash } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

export type LoopHost = "claude" | "codex" | "grok" | "agy" | "freehand";

export interface FailureInput {
  host: LoopHost;
  session: string;
  agentId?: string;
  promptId?: string;
  toolName: string;
  toolInput: unknown;
  error: string;
  isInterrupt?: boolean;
  errorless?: boolean;
  cwd?: unknown;
  now?: number;
  stateDir?: string;
}

export interface LoopVerdict {
  warning: string | null;
  count: number;
  kind: "strict" | "shell-cycle" | "env-limit" | "errorless" | null;
}

export const MAX_BYTES = 8 * 1024;
export const WINDOW_MS = 10 * 60 * 1000;
export const FREEHAND_WINDOW_MS = 2 * 60 * 1000;
export const ROTATE_BYTES = 64 * 1024;
export const GC_MAX_AGE_MS = 24 * 60 * 60 * 1000;

const SHELL_TOOLS = new Set([
  "Bash",
  "exec_command",
  "shell",
  "shell_command",
  "run_shell_command",
  "run_terminal_command",
  "run_command",
]);

const EDIT_TOOLS = new Set([
  "Edit",
  "Write",
  "MultiEdit",
  "NotebookEdit",
  "edit_file",
  "write_file",
  "replace_file_content",
  "multi_replace_file_content",
  "apply_patch",
]);

const FREEHAND_POLL_RE = /^\s*(?:git\s+(?:status|diff|log|branch)|ls\b|ps\b|sleep\b|pwd\b|date\b|echo\b)/;
const EXIT_ONLY_RE = /^exit\s+(?:code|status)\s+\d+\s*$/i;

// Deterministic harness/environment constraint errors where varying the input never fixes the
// underlying block (measured across 4,050 transcripts: 18 turns >=3, 23 wasted calls, 0% FP on
// batch Read/WebFetch/gh-api probes).
export const ENV_ERROR_PATTERNS: readonly { id: string; re: RegExp }[] = [
  { id: "subagent-limit", re: /concurrent subagent limit reached/i },
  { id: "no-such-tool", re: /no such tool available/i },
  { id: "worktree-isolation", re: /this (?:session|agent) is isolated in the worktree/i },
  { id: "viewport-bounds", re: /region exceeds viewport boundaries/i },
  { id: "schema-mismatch", re: /output does not match required schema/i },
];

export function matchEnvError(raw: string): string | null {
  for (const p of ENV_ERROR_PATTERNS) if (p.re.test(raw)) return p.id;
  return null;
}

export const isShellTool = (toolName: string): boolean => SHELL_TOOLS.has(toolName);
export const isEditTool = (toolName: string): boolean => EDIT_TOOLS.has(toolName);
export const isErrorlessText = (error: string): boolean => EXIT_ONLY_RE.test(error.trim());

export function defaultStateDir(env: NodeJS.ProcessEnv = process.env): string {
  return env.PONEGLYPH_LOOP_GUARD_DIR || join(tmpdir(), "poneglyph-loop-guard");
}

const sha = (text: string, len = 16): string =>
  createHash("sha256").update(text.slice(0, MAX_BYTES)).digest("hex").slice(0, len);

/** Deterministic JSON serialization with sorted object keys, safe on cycles and BigInt. */
export function stableStringify(value: unknown, seen = new WeakSet<object>()): string {
  if (value === null) return "null";
  if (value === undefined) return "undefined";
  if (typeof value === "bigint") return JSON.stringify(value.toString());
  if (typeof value !== "object") return JSON.stringify(value);
  if (seen.has(value)) return '"[Circular]"';
  seen.add(value);
  try {
    if (Array.isArray(value)) return "[" + value.map((v) => stableStringify(v, seen)).join(",") + "]";
    const obj = value as Record<string, unknown>;
    const keys = Object.keys(obj).sort();
    return "{" + keys.map((k) => JSON.stringify(k) + ":" + stableStringify(obj[k], seen)).join(",") + "}";
  } finally {
    seen.delete(value);
  }
}

/**
 * Normalize up to 8 KB of error text so volatile noise (ANSI codes, timestamps, UUIDs,
 * hex addresses, durations, line/col numbers) folds out while exit codes and 3-digit
 * HTTP/status codes (100-599) stay distinct.
 */
export function normalizeError(raw: string): string {
  const s = raw
    .slice(0, MAX_BYTES)
    .replace(/\x1b\[[0-9;]*m/g, "")
    .replace(/\b\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(?:\.\d+)?Z?\b/g, "<TS>")
    .replace(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi, "<UUID>")
    .replace(/\b0x[0-9a-f]+\b/gi, "<HEX>")
    .replace(/\b\d+(?:\.\d+)?\s*(?:ms|s|kb|mb|bytes?)\b/gi, "<DUR>")
    .replace(/(:\d+:\d+|line\s+\d+)/gi, "<LOC>");
  return s
    .replace(/\b(\d+)\b/g, (m, _g, offset, full) => {
      const before = full.slice(Math.max(0, offset - 14), offset).toLowerCase();
      if (/(?:exit\s+(?:code|status)\s+|status\s+|http[ /]+)$/.test(before)) return m;
      const n = Number(m);
      if (m.length === 3 && n >= 100 && n <= 599) return m;
      return "#";
    })
    .replace(/\s+/g, " ")
    .trim();
}

export function stateFilePath(
  host: LoopHost,
  session: string,
  agentId?: string,
  promptId?: string,
  stateDir = defaultStateDir(),
): string {
  return join(stateDir, `${sha(`${host}:${session}:${agentId || "main"}:${promptId || "turn"}`, 24)}.jsonl`);
}

export function noteFilePath(host: LoopHost, session: string, stateDir = defaultStateDir()): string {
  return join(stateDir, `${sha(`${host}:${session}`, 24)}.note`);
}

function gcOldFiles(dir: string, now: number): void {
  try {
    for (const name of readdirSync(dir)) {
      if (!name.endsWith(".jsonl") && !name.endsWith(".prev") && !name.endsWith(".note")) continue;
      const p = join(dir, name);
      try {
        if (statSync(p).mtimeMs < now - GC_MAX_AGE_MS) rmSync(p, { force: true });
      } catch {
        // best-effort
      }
    }
  } catch {
    // missing or unreadable dir
  }
}

/** Atomic rename rotation when a runaway turn exceeds 64 KB; never rewrites live JSONL in place. */
function maybeRotate(file: string, dir: string, now: number): void {
  try {
    if (existsSync(file) && statSync(file).size > ROTATE_BYTES) {
      renameSync(file, `${file}.prev`);
      gcOldFiles(dir, now);
    }
  } catch {
    // best-effort: concurrent rotation may have already renamed it
  }
}

interface StateRow {
  ts?: number;
  k?: string;
  s?: string;
  v?: string;
  t?: string;
  reset?: number;
  c?: string;
  warn?: string;
}

function readRows(file: string): StateRow[] {
  let text = "";
  try {
    text = readFileSync(file, "utf8");
  } catch {
    return [];
  }
  const rows: StateRow[] = [];
  for (const line of text.split("\n")) {
    if (!line) continue;
    try {
      const parsed = JSON.parse(line);
      if (parsed && typeof parsed === "object") rows.push(parsed as StateRow);
    } catch {
      // tolerate partial or corrupted lines
    }
  }
  return rows;
}

function logFire(
  host: LoopHost,
  session: string,
  agentId: string | undefined,
  toolName: string,
  kind: string,
  count: number,
  cwd: unknown,
  now: number,
): void {
  try {
    // Lazy-loaded on fire only so the 99.9% non-firing hot path never parses paths.ts or instructions-loaded.ts.
    const { learnedLog } = require("./paths") as typeof import("./paths");
    const { appendLog } = require("../instructions-loaded") as typeof import("../instructions-loaded");
    const line = `${new Date(now).toISOString()} ${host} ${session} ${agentId || "main"} ${toolName} ${kind} count=${count}`;
    appendLog(line, learnedLog(cwd, "loop-guard.log"));
  } catch {
    // best-effort: logging never breaks a hook
  }
}

/**
 * Defensive error extractor for Codex (snake_case) and Grok Build (camelCase) PostToolUse payloads.
 * Returns null on clean successes or unrecognized payloads (fail open).
 */
export function extractNativeError(
  host: "codex" | "grok",
  payload: Record<string, unknown>,
): { error: string; errorless: boolean } | null {
  if (typeof payload.error === "string" && payload.error.trim()) {
    const err = payload.error.trim();
    return { error: err, errorless: isErrorlessText(err) };
  }
  const resp = host === "grok" ? (payload.toolResponse ?? payload.tool_response) : (payload.tool_response ?? payload.toolResponse);
  if (typeof resp === "string") {
    const trimmed = resp.trim();
    if (/^Exit code [1-9]\d*/.test(trimmed) || /<tool_use_error>/.test(trimmed)) {
      return { error: trimmed, errorless: isErrorlessText(trimmed) };
    }
    return null;
  }
  if (!resp || typeof resp !== "object" || Array.isArray(resp)) return null;
  const r = resp as Record<string, unknown>;
  const exitRaw = r.exit_code ?? r.exitCode ?? r.status;
  const exitCode = typeof exitRaw === "number" && Number.isFinite(exitRaw) && exitRaw > 0 ? exitRaw : null;
  const detail = [r.error, r.stderr, r.message, r.output, r.content]
    .find((v): v is string => typeof v === "string" && v.trim().length > 0)?.trim() ?? "";

  if (r.is_error === true || r.isError === true) {
    const text = detail || (exitCode !== null ? `exit status ${exitCode}` : stableStringify(r));
    return { error: text, errorless: isErrorlessText(text) };
  }
  if (exitCode !== null) {
    if (detail) return { error: `Exit code ${exitCode}\n${detail}`, errorless: false };
    return { error: `exit status ${exitCode}`, errorless: true };
  }
  if (typeof r.error === "string" && r.error.trim()) {
    const err = r.error.trim();
    return { error: err, errorless: isErrorlessText(err) };
  }
  return null;
}

// Factual sentences only: imperative hook openers can trip prompt-injection defenses.
function buildWarning(kind: "strict" | "shell-cycle" | "env-limit" | "errorless", toolName: string, count: number, detail?: string): string {
  if (kind === "errorless") {
    return `Loop guard: ${toolName} has exited with the same failure status ${count} times within this turn since the last edit. The repeated failure suggests changing approach or inspecting the underlying error before retrying the same call.`;
  }
  if (kind === "env-limit") {
    return `Loop guard: ${toolName} has hit the same environment constraint (${detail ?? "limit"}) ${count} times within this turn (last 10 minutes) across different inputs. Varying the arguments does not clear this constraint: waiting, switching tools, or asking the user applies here.`;
  }
  if (kind === "shell-cycle") {
    return `Loop guard: ${toolName} has produced the same normalized error ${count} times within this turn (last 10 minutes) across retries or edits. Previous edits have not changed the failure: one change-of-technique pass with Skill(troubleshooting) §Stuck, or asking the user, applies here.`;
  }
  if (count === 2) {
    return `Loop guard: ${toolName} has failed 2 times within this turn (last 10 minutes) with the same input and normalized error. Doctrine (CLAUDE.md) avoids a third identical failure: one change-of-technique pass with Skill(troubleshooting) §Stuck, or asking the user, applies here.`;
  }
  return `Loop guard: ${toolName} has failed 3 times within this turn (last 10 minutes) with the same input and normalized error. Repeating the same call is not making progress: switching approach or asking the user through the host's question tool applies here.`;
}

/**
 * Record one tool failure and decide whether to emit a non-blocking warning.
 * Full-error hosts: strict warn once at 2, escalate once at 3, silent at >=4; shell-cycle warn once at 3.
 * Errorless hosts (e.g. Antigravity "exit status 1"): reset on successful edits, warn once at 3.
 */
export function recordFailure(input: FailureInput): LoopVerdict {
  const { host, session, agentId, promptId, toolName, toolInput, error, isInterrupt, cwd } = input;
  if (isInterrupt || !session || !toolName || typeof error !== "string" || !error.trim()) {
    return { warning: null, count: 0, kind: null };
  }
  const now = input.now ?? Date.now();
  const dir = input.stateDir ?? defaultStateDir();
  const file = stateFilePath(host, session, agentId, promptId, dir);
  const errorless = Boolean(input.errorless || host === "agy" || isErrorlessText(error));

  const normErr = normalizeError(error);
  if (!normErr) return { warning: null, count: 0, kind: null };
  const inputHash = sha(`${toolName}\0${stableStringify(toolInput)}`);
  const errorHash = sha(normErr);
  const strictKey = `${inputHash}:${errorHash}`;
  const shellKey = !errorless && isShellTool(toolName) ? `sh:${errorHash}` : "";
  const envId = !errorless ? matchEnvError(error) : null;
  const envKey = envId ? `${toolName}:${envId}` : "";

  mkdirSync(dir, { recursive: true });
  maybeRotate(file, dir, now);
  appendFileSync(file, JSON.stringify({ ts: now, k: strictKey, s: shellKey, v: envKey, t: toolName }) + "\n");

  const allRows = readRows(file);
  const cutoff = now - WINDOW_MS;
  let rows = allRows.filter((r) => typeof r.ts === "number" && r.ts >= cutoff);

  if (errorless) {
    let lastReset = -1;
    for (let i = rows.length - 1; i >= 0; i--) {
      if (rows[i].reset === 1) { lastReset = i; break; }
    }
    if (lastReset >= 0) rows = rows.slice(lastReset + 1);
    const count = rows.filter((r) => r.k === strictKey).length;
    if (count === 3) {
      logFire(host, session, agentId, toolName, "errorless", count, cwd, now);
      return { warning: buildWarning("errorless", toolName, count), count, kind: "errorless" };
    }
    return { warning: null, count, kind: null };
  }

  const strictCount = rows.filter((r) => r.k === strictKey).length;
  if (strictCount === 2 || strictCount === 3) {
    logFire(host, session, agentId, toolName, "strict", strictCount, cwd, now);
    return { warning: buildWarning("strict", toolName, strictCount), count: strictCount, kind: "strict" };
  }
  if (strictCount >= 4) return { warning: null, count: strictCount, kind: null };

  if (shellKey) {
    const shellCount = rows.filter((r) => r.s === shellKey).length;
    if (shellCount === 3) {
      logFire(host, session, agentId, toolName, "shell-cycle", shellCount, cwd, now);
      return { warning: buildWarning("shell-cycle", toolName, shellCount), count: shellCount, kind: "shell-cycle" };
    }
  }
  if (envKey) {
    const envCount = rows.filter((r) => r.v === envKey).length;
    if (envCount === 3) {
      logFire(host, session, agentId, toolName, "env-limit", envCount, cwd, now);
      return { warning: buildWarning("env-limit", toolName, envCount, envId!), count: envCount, kind: "env-limit" };
    }
  }
  return { warning: null, count: strictCount, kind: null };
}

/** Append an edit-reset marker (pure append-only) for errorless hosts when an edit succeeds. */
export function recordEditReset(host: LoopHost, session: string, stateDir = defaultStateDir(), now = Date.now()): void {
  if (!session) return;
  const file = stateFilePath(host, session, undefined, undefined, stateDir);
  if (!existsSync(file)) return;
  try {
    appendFileSync(file, JSON.stringify({ ts: now, reset: 1 }) + "\n");
  } catch {
    // best-effort
  }
}

/**
 * FreeHand pre_bash fallback: soft one-shot block on the 4th consecutive identical non-polling
 * command within 2 minutes; records the warning so a 5th attempt passes.
 */
export function recordFreehandPreBash(
  session: string,
  command: string,
  cwd?: unknown,
  now = Date.now(),
  stateDir = defaultStateDir(),
): string | null {
  const trimmed = command.trim();
  if (!session || !trimmed) return null;
  const dir = stateDir;
  const file = stateFilePath("freehand", session, undefined, undefined, dir);
  const cmdHash = sha(trimmed);

  mkdirSync(dir, { recursive: true });
  maybeRotate(file, dir, now);
  appendFileSync(file, JSON.stringify({ ts: now, c: cmdHash }) + "\n");

  if (FREEHAND_POLL_RE.test(trimmed)) return null;

  const cutoff = now - FREEHAND_WINDOW_MS;
  const rows = readRows(file).filter((r) => typeof r.ts === "number" && r.ts >= cutoff);

  let runCount = 0;
  let alreadyWarned = false;
  for (let i = rows.length - 1; i >= 0; i--) {
    const r = rows[i];
    if (r.warn === cmdHash) { alreadyWarned = true; continue; }
    if (typeof r.c !== "string") continue;
    if (r.c === cmdHash) runCount++;
    else break;
  }

  if (runCount === 4 && !alreadyWarned) {
    appendFileSync(file, JSON.stringify({ ts: now, warn: cmdHash }) + "\n");
    logFire("freehand", session, undefined, "pre_bash", "freehand-consec", runCount, cwd, now);
    return "Loop guard: the same shell command has been attempted 4 times consecutively within 2 minutes. If it is failing or not making progress, changing approach is recommended; repeating it once more will be allowed.";
  }
  return null;
}

/** Stage a pending loop-guard warning for two-stage hosts (Grok PreToolUse, Antigravity PreInvocation). */
export function stageLoopNote(host: LoopHost, session: string, warning: string, stateDir = defaultStateDir()): void {
  if (!session || !warning) return;
  try {
    mkdirSync(stateDir, { recursive: true });
    writeFileSync(noteFilePath(host, session, stateDir), warning, "utf8");
  } catch {
    // best-effort
  }
}

/** Pop and delete a staged loop-guard warning once, or null when none is waiting. */
export function takeLoopNote(host: LoopHost, session: string, stateDir = defaultStateDir()): string | null {
  if (!session) return null;
  const file = noteFilePath(host, session, stateDir);
  let text = "";
  try {
    text = readFileSync(file, "utf8");
  } catch {
    return null;
  }
  try {
    rmSync(file, { force: true });
  } catch {
    // best-effort
  }
  return text.trim() || null;
}

/** Clear a session's turn failure state and opportunistically GC files older than 24 h. */
export function resetLoopState(host: LoopHost, session: string, stateDir = defaultStateDir(), now = Date.now()): void {
  if (!session) return;
  const file = stateFilePath(host, session, undefined, undefined, stateDir);
  try { rmSync(file, { force: true }); } catch {}
  try { rmSync(`${file}.prev`, { force: true }); } catch {}
  try { rmSync(noteFilePath(host, session, stateDir), { force: true }); } catch {}
  gcOldFiles(stateDir, now);
}
