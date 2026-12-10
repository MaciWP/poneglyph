#!/usr/bin/env bun
// Thin standalone loop-guard hook:
//   - Claude Code: PostToolUseFailure (turn-scoped via prompt_id; 0 ms on successes)
//   - Codex / Grok Build / Antigravity: --host codex|grok|agy --event PostToolUse
//     (avoids native-hook.ts's six heavy static module imports on every tool call)
// Non-blocking and fail-open on every error.
import { parseArgs } from "node:util";
import { readHookStdin } from "./lib/hook-stdin";
import {
  extractNativeError,
  isEditTool,
  isErrorlessText,
  recordEditReset,
  recordFailure,
  stageLoopNote,
  type LoopHost,
} from "./lib/loop-guard";
import { noteRun } from "./lib/run-log";

type Payload = Record<string, unknown>;

export interface LoopHookResult {
  stdout: string | null;
  staged?: boolean;
}

export function handleLoopGuardEvent(
  host: LoopHost,
  event: string,
  payload: Payload,
  stateDir?: string,
): LoopHookResult {
  if (host === "claude") {
    if (event !== "PostToolUseFailure") return { stdout: null };
    const session = typeof payload.session_id === "string" ? payload.session_id : "";
    const toolName = typeof payload.tool_name === "string" ? payload.tool_name : "";
    const error = typeof payload.error === "string" ? payload.error : "";
    const agentId = typeof payload.agent_id === "string" && payload.agent_id ? payload.agent_id : undefined;
    const promptId = typeof payload.prompt_id === "string" && payload.prompt_id ? payload.prompt_id : undefined;
    const verdict = recordFailure({
      host: "claude",
      session,
      agentId,
      promptId,
      toolName,
      toolInput: payload.tool_input ?? {},
      error,
      isInterrupt: payload.is_interrupt === true,
      cwd: payload.cwd,
      stateDir,
    });
    if (!verdict.warning) return { stdout: null };
    noteRun({ loopCount: verdict.count, loopTool: toolName });
    return {
      stdout: JSON.stringify({
        hookSpecificOutput: { hookEventName: "PostToolUseFailure", additionalContext: verdict.warning },
      }),
    };
  }

  if (event !== "PostToolUse") return { stdout: null };

  if (host === "agy") {
    const session = typeof payload.conversationId === "string" ? payload.conversationId : "";
    const call = payload.toolCall && typeof payload.toolCall === "object" && !Array.isArray(payload.toolCall)
      ? (payload.toolCall as Payload)
      : null;
    const toolName = typeof call?.name === "string" ? call.name : "";
    const error = typeof payload.error === "string" && payload.error.trim() ? payload.error.trim() : null;
    if (!session || !toolName) return { stdout: null };
    if (!error) {
      if (isEditTool(toolName)) recordEditReset("agy", session, stateDir);
      return { stdout: null };
    }
    const verdict = recordFailure({
      host: "agy",
      session,
      toolName,
      toolInput: call?.args ?? {},
      error,
      errorless: isErrorlessText(error),
      cwd: payload.cwd,
      stateDir,
    });
    if (!verdict.warning) return { stdout: null };
    noteRun({ loopCount: verdict.count, loopTool: toolName });
    stageLoopNote("agy", session, verdict.warning, stateDir);
    return { stdout: null, staged: true };
  }

  if (host === "codex" || host === "grok") {
    const rawSession = host === "grok" ? (payload.sessionId ?? payload.session_id) : (payload.session_id ?? payload.sessionId);
    const session = typeof rawSession === "string" ? rawSession : "";
    const rawTool = host === "grok" ? (payload.toolName ?? payload.tool_name) : (payload.tool_name ?? payload.toolName);
    const toolName = typeof rawTool === "string" ? rawTool : "";
    const toolInput = (host === "grok" ? (payload.toolInput ?? payload.tool_input) : (payload.tool_input ?? payload.toolInput)) ?? {};
    if (!session || !toolName) return { stdout: null };
    const extracted = extractNativeError(host, payload);
    if (!extracted) {
      if (isEditTool(toolName)) recordEditReset(host, session, stateDir);
      return { stdout: null };
    }
    const verdict = recordFailure({
      host,
      session,
      toolName,
      toolInput,
      error: extracted.error,
      errorless: extracted.errorless,
      cwd: payload.cwd,
      stateDir,
    });
    if (!verdict.warning) return { stdout: null };
    noteRun({ loopCount: verdict.count, loopTool: toolName });
    if (host === "grok") {
      stageLoopNote("grok", session, verdict.warning, stateDir);
      return { stdout: null, staged: true };
    }
    return {
      stdout: JSON.stringify({
        hookSpecificOutput: { hookEventName: "PostToolUse", additionalContext: verdict.warning },
      }),
    };
  }

  return { stdout: null };
}

if (import.meta.main) {
  try {
    const { values } = parseArgs({
      options: {
        host: { type: "string" },
        event: { type: "string" },
        "state-dir": { type: "string" },
      },
      strict: false,
    });
    const raw = await readHookStdin();
    if (raw.trim()) {
      const payload = JSON.parse(raw) as Payload;
      const host = (typeof values.host === "string" && ["claude", "codex", "grok", "agy"].includes(values.host)
        ? values.host
        : "claude") as LoopHost;
      const event = typeof values.event === "string" && values.event
        ? values.event
        : typeof payload.hook_event_name === "string"
          ? payload.hook_event_name
          : typeof payload.hookEventName === "string"
            ? payload.hookEventName
            : "";
      const stateDir = typeof values["state-dir"] === "string" ? values["state-dir"] : undefined;
      const { stdout } = handleLoopGuardEvent(host, event, payload, stateDir);
      if (stdout) process.stdout.write(stdout + "\n");
    }
  } catch {
    // best-effort: a loop warning never breaks a turn
  }
  process.exit(0);
}
