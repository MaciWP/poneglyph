#!/usr/bin/env bun

// PostToolUse: one reminder per turn when the last visible note is in English. The next note goes back
// to Spanish 59 % of the time with it and 19 % without (45 days, 975 English notes, 2026-12). A Stop
// block would cost a whole model turn; this rides the next request. The line in
// `<project>/.claude/learned/turn-nudges.log` is both the log and the marker. Claude only.
import { readFileSync } from "node:fs";
import { queuedPromptOf, readTranscriptTail, userPromptOf } from "./lib/transcript";
import { stopwordCounts } from "./lib/language";
import { appendLog } from "./instructions-loaded";
import { learnedLog } from "./lib/paths";
import { readHookStdin } from "./lib/hook-stdin";
import { noteRun } from "./lib/run-log";

export interface TurnState {
  key: string; // prompt timestamp, the per-turn marker
  lastText: string | null;
}

export function readTail(jsonl: string): TurnState | null {
  let turn: TurnState | null = null;
  let count = 0;
  for (const line of jsonl.split("\n")) {
    let e: any;
    try {
      e = JSON.parse(line);
    } catch {
      continue;
    }
    if (e?.isSidechain) continue;
    const prompt = userPromptOf(e) ?? queuedPromptOf(e);
    if (prompt !== null && !/^\s*<task-notification>/.test(prompt)) {
      turn = { key: String(e.timestamp ?? count), lastText: null };
      count++;
      continue;
    }
    if (e?.type !== "assistant" || !Array.isArray(e.message?.content)) continue;
    if (e.isApiErrorMessage || e.message.model === "<synthetic>") continue; // the host's own English error, not a note
    for (const b of e.message.content) {
      if (turn && b?.type === "text" && typeof b.text === "string" && b.text.trim()) turn.lastText = b.text;
    }
  }
  return turn;
}

const CODE_RE = /```[\s\S]*?```|`[^`\n]*`/g;

/** A visible note of 8+ words where English stopwords outnumber Spanish ones. */
export function isEnglishNote(text: string | null): boolean {
  if (!text) return false;
  const { es, en, words: n } = stopwordCounts(text.replace(CODE_RE, " "));
  return n >= 8 && en > es;
}

// A factual sentence: Claude Code docs warn that imperative hook text can trip prompt-injection defenses.
export const ENGLISH_NOTE = "The last visible note was written in English; the house style keeps every visible text in es-ES, progress notes included.";

function nudge(payload: Record<string, any>, logPath: string): string | null {
  // A subagent's tool calls fire PostToolUse too, often with the main transcript: the reminder
  // would reach the subagent and spend the main thread's once-per-turn marker.
  if (payload.hook_event_name !== "PostToolUse" || typeof payload.transcript_path !== "string" || payload.agent_id) return null;
  // 1 MB: large tool results push a long turn's prompt out of a smaller tail.
  const turn = readTail(readTranscriptTail(payload.transcript_path, 1024 * 1024));
  if (!turn || !isEnglishNote(turn.lastText)) return null;
  const mark = `${String(payload.session_id ?? "unknown")} english ${turn.key}`;
  try {
    if (readFileSync(logPath, "utf8").split("\n").some((l) => l.endsWith(` ${mark}`))) return null;
  } catch {
    // no log yet: nothing nudged
  }
  noteRun({ nudges: ["english"] });
  try {
    appendLog(`${new Date().toISOString()} ${mark}`, logPath);
  } catch {
    // best-effort: the reminder still goes out
  }
  return ENGLISH_NOTE;
}

if (import.meta.main) {
  try {
    const payload = JSON.parse(await readHookStdin()) as Record<string, any>;
    const text = nudge(payload, learnedLog(payload.cwd, "turn-nudges.log"));
    if (text) process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: payload.hook_event_name, additionalContext: text } }) + "\n");
  } catch {
    // best-effort: a reminder never breaks a turn
  }
  process.exit(0);
}
