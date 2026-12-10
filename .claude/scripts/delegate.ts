#!/usr/bin/env bun
// Cross-host role-based separate-terminal/process agent launcher (Plan 049).
// Usage:
//   bun .claude/scripts/delegate.ts --role <role> --task "<text>" [--cwd <dir>] [options]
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
} from "./lib/delegate-roles";

export const INLINE_BYTE_LIMIT = 4096;
export const PREVIEW_LINES = 40;

export function gitStatusSnapshot(cwd: string): string | null {
  const res = spawnSync("git", ["-C", cwd, "--no-optional-locks", "status", "--porcelain"], { encoding: "utf8" });
  return res.status === 0 ? res.stdout : null;
}

export function detectReadOnlyMutation(before: string | null, after: string | null): string[] {
  if (before === null || after === null || before === after) return [];
  const prev = new Set(before.split("\n").filter(Boolean));
  return after.split("\n").filter((l) => l && !prev.has(l));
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

function usage(): string {
  return [
    "delegate.ts --role <name> (--task <text> | --task-file <path>) [options]",
    "",
    "Options:",
    "  --role <name>          Role profile (e.g. code-explorer, doc-reader, web-researcher, code-writer)",
    "  --task <text>          Task brief text (or pass --task-file <path>)",
    "  --task-file <path>     Read task brief from file",
    "  --cwd <path>           Target repository directory (default: process.cwd())",
    "  --harness <id>         Override harness: claude | agy | codex | grok | freehand",
    "  --model <id>           Override model ID/alias",
    "  --effort <level>       Override effort: low | medium | high",
    "  --via <mode>           Transport: headless (default) | aos",
    "  --location <id>        Agentic OS location ID (auto-detected via `aos self` when omitted)",
    "  --worktree <name>      Claude git worktree name (for write roles)",
    "  --allow-ro-bash        Add Bash to read-only Claude role (flips loadSettings: true for hooks)",
    "  --allow-write          Explicit opt-in required for write-capable roles (P8)",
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
      cwd: { type: "string" },
      harness: { type: "string" },
      model: { type: "string" },
      effort: { type: "string" },
      via: { type: "string" },
      location: { type: "string" },
      worktree: { type: "string" },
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
      console.log(JSON.stringify(roles.map((r) => ({ name: r.name, harness: r.harness, model: r.model, effort: r.effort, readOnly: r.readOnly, workspace: r.workspace, description: r.description })), null, 2));
    } else {
      for (const r of roles) {
        console.log(`${r.name.padEnd(16)} ${String(r.harness).padEnd(8)} ${r.model.padEnd(20)} ${r.readOnly ? "ro" : "rw"}  ${r.description}`);
      }
    }
    return;
  }

  if (!values.role) throw new Error("--role is required (or pass --list-roles).");
  let task = values.task ?? "";
  if (values["task-file"]) {
    if (!existsSync(values["task-file"])) throw new Error(`Task file not found: ${values["task-file"]}`);
    task = readFileSync(values["task-file"], "utf8");
  }
  if (!task.trim()) throw new Error("Provide --task <text> or --task-file <path>.");

  const role = resolveRoleProfile(values.role, cwd, coreRoot);
  const runId = `${new Date().toISOString().replace(/[:.]/g, "-")}-${role.name}-${Math.random().toString(36).slice(2, 6)}`;
  const runDir = join(tmpdir(), "poneglyph-delegate", runId);
  const briefPath = join(runDir, "brief.md");
  const resultPath = join(runDir, "result.md");
  const metaPath = join(runDir, "meta.json");
  const workDir = role.workspace === "empty-tmp" ? join(runDir, "workspace") : cwd;
  const transport = (values.via as DelegateTransport | undefined) ?? role.transport;
  const location = transport === "aos" ? (values.location ?? resolveAosLocation()) : undefined;

  const spec = buildLaunchSpec({
    role,
    task,
    cwd,
    workDir,
    briefPath,
    harness: values.harness as DelegateHarness | undefined,
    model: values.model,
    effort: values.effort as DelegateEffort | undefined,
    transport,
    location,
    worktree: values.worktree,
    allowRoBash: values["allow-ro-bash"],
    allowWrite: values["allow-write"],
    allowExpensive: values["allow-expensive"],
    providerApproved: values["provider-approved"],
  });

  if (values["dry-run"]) {
    const out = { dryRun: true, role: role.name, harness: spec.harness, transport: spec.transport, model: spec.model, effort: spec.effort, loadSettings: spec.loadSettings, tools: spec.tools, workDir: spec.workDir, argv: spec.argv };
    console.log(JSON.stringify(out, null, 2));
    return;
  }

  mkdirSync(runDir, { recursive: true });
  if (role.workspace === "empty-tmp") mkdirSync(workDir, { recursive: true });
  writeFileSync(briefPath, spec.briefText);

  const beforeGit = role.readOnly && role.workspace === "cwd" ? gitStatusSnapshot(cwd) : null;
  const t0 = Date.now();
  const proc = spawnSync(spec.argv[0], spec.argv.slice(1), {
    cwd: spec.workDir,
    input: spec.stdin,
    encoding: "utf8",
    timeout: role.timeoutSec * 1000,
    maxBuffer: 20 * 1024 * 1024,
  });
  const wallMs = Date.now() - t0;

  if (proc.error) throw new Error(`Failed to spawn ${spec.argv[0]}: ${proc.error.message}`);

  const rawOut = proc.stdout ?? "";
  let firstCtx = 0;
  let turns = 0;
  let costUsd: number | null = null;
  let answer = rawOut;

  if (spec.transport === "headless" && spec.harness === "claude") {
    const parsed = parseClaudeStream(rawOut);
    firstCtx = parsed.firstCtx;
    turns = parsed.turns;
    costUsd = parsed.costUsd;
    answer = parsed.answer || rawOut;
  } else if (spec.transport === "headless" && spec.harness === "agy") {
    const parsed = parseAgyStream(rawOut);
    firstCtx = parsed.firstCtx;
    turns = parsed.turns;
    answer = parsed.answer || rawOut;
  } else if (spec.transport === "aos" && proc.status === 0) {
    const sessionId = parseAosSessionId(rawOut);
    if (sessionId && !values["keep-open"]) {
      const cmds = buildAosCloseCommands(sessionId, role.timeoutSec);
      spawnSync(cmds.wait[0], cmds.wait.slice(1), { encoding: "utf8", timeout: (role.timeoutSec + 10) * 1000 });
      const readRes = spawnSync(cmds.read[0], cmds.read.slice(1), { encoding: "utf8", timeout: 15_000 });
      if (readRes.status === 0 && readRes.stdout?.trim()) answer = readRes.stdout;
      spawnSync(cmds.stop[0], cmds.stop.slice(1), { stdio: "ignore", timeout: 10_000 });
      spawnSync(cmds.rm[0], cmds.rm.slice(1), { stdio: "ignore", timeout: 10_000 });
    }
  }

  const mutations = role.readOnly && role.workspace === "cwd" ? detectReadOnlyMutation(beforeGit, gitStatusSnapshot(cwd)) : [];
  if (mutations.length) {
    answer = `WARNING: read-only role "${role.name}" modified working tree:\n${mutations.map((m) => `- ${m}`).join("\n")}\n\n${answer}`;
  }

  writeFileSync(resultPath, answer);
  const meta = {
    at: new Date().toISOString(),
    runId,
    role: role.name,
    harness: spec.harness,
    transport: spec.transport,
    model: spec.model,
    effort: spec.effort,
    firstCtx,
    turns,
    wallMs,
    costUsd,
    exitCode: proc.status ?? 1,
    mutations,
    resultPath,
  };
  writeFileSync(metaPath, JSON.stringify(meta, null, 2) + "\n");
  appendDelegationLog(
    cwd,
    `${meta.at} role=${role.name} harness=${spec.harness} transport=${spec.transport} model=${spec.model} firstCtx=${firstCtx} turns=${turns} wallMs=${wallMs} cost=${costUsd === null ? "-" : costUsd.toFixed(6)} rc=${meta.exitCode}`,
  );

  if (proc.status !== 0) {
    process.stderr.write((proc.stderr || `delegate exited with status ${proc.status}`).trim() + "\n");
    process.exitCode = proc.status ?? 1;
  }

  if (values.json) {
    console.log(JSON.stringify({ ...meta, answer: Buffer.byteLength(answer) <= INLINE_BYTE_LIMIT ? answer : undefined }, null, 2));
    return;
  }

  const header = `[delegate] role=${role.name} harness=${spec.harness} transport=${spec.transport} model=${spec.model} firstCtx=${firstCtx} wall=${(wallMs / 1000).toFixed(1)}s cost=${costUsd === null ? "-" : `$${costUsd.toFixed(4)}`} result=${resultPath}`;
  process.stdout.write(formatDelegateOutput(header, answer, resultPath));
}

if (import.meta.main) {
  main().catch((err) => {
    console.error(`delegate failed: ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  });
}
