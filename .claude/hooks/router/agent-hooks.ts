#!/usr/bin/env bun

/**
 * Router Subagent Hooks (Claude Code only)
 *
 * The main model can launch the `prompt-router` subagent when a work phase starts and no
 * router note covers it. sync-claude writes it to <config>/agents/ with the glossary and the
 * user-level catalog in its system prompt, which stays cached. These hooks give each launch
 * what the UserPromptSubmit router (prompt-router.ts) gets:
 *   PreToolUse (matcher Agent): rewrites the task as the project's catalog skills the agent
 *     file lacks (none in most projects; skills added since the last sync also land here),
 *     the task in <prompt>, then the <past> memory. Not SubagentStart: an additionalContext
 *     over ~10 KB reaches the agent as a 2 KB preview of a saved file (probe, 2026-10-09).
 *   SubagentStop (matcher prompt-router): a subagent has no --json-schema, so the answer is
 *     parsed here; an unreadable one is sent back once, then the run is logged with via=agent.
 *     Skills the session already loaded are dropped here, as in the script.
 *   PreToolUse also appends the Haiku context budget (lib/haiku-budget.ts) to any Agent task that
 *     runs on Haiku, the router's included, and adds a note when a spawn inherits the Lead's model
 *     because nothing named one. A `critic` launch is denied when its brief lacks `MODE`, `GOAL` or
 *     `ARTEFACT`; a valid one gets the user's prompts appended from the transcript and loses any
 *     `model`/`effort` the call passes, since a call argument beats the agent file. With
 *     PONEGLYPH_SUBAGENT_CAP set (Agentic OS sets it on workers that have a lead), the spawn past
 *     that many in one turn is denied (subagentCap).
 * Fail-open: any error → no output and one log line.
 */

import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { isAbsolute, join } from "node:path";
import { CRITIC_AGENT, hookDenied, is, parseEvents, turnStarts } from "../lib/critic-events";
import { spawnModel, withBudget } from "../lib/haiku-budget";
import { readHookStdin } from "../lib/hook-stdin";
import { projectRoot } from "../lib/paths";
import { questionAnswers } from "../lib/transcript";
import { CATALOG_HEADER, type CatalogEntry, enabledPluginRoots, type PluginRoot, glossaryFiles, installedRouterAgent, loadCatalog, loadGlossary, log, parseRouterOutput } from "../prompt-router";
import { formatPast, loadMemory, MAX_PROMPT_CHARS, type MemoryEntry, pastFor, sessionSkills } from "./memory";

export const ROUTER_AGENT = "prompt-router";
const PROMPT_TAG = /<prompt>\s*([\s\S]*?)\s*<\/prompt>/;
export const RETRY_REASON = 'Reply again with only the JSON object {"fixes": [...], "process": {...}, "skills": [...]} and nothing else.';

interface HookPayload {
  hook_event_name?: string; session_id?: string; cwd?: string; transcript_path?: string;
  agent_type?: string; agent_transcript_path?: string; last_assistant_message?: string; stop_hook_active?: boolean;
  tool_name?: string; tool_input?: Record<string, unknown>; tool_use_id?: string;
}

// The skill names baked into the installed agent file, read back from its catalog block.
export function bakedSkills(agentFile: string): Set<string> {
  const text = existsSync(agentFile) ? readFileSync(agentFile, "utf8") : "";
  const block = text.split(CATALOG_HEADER)[1] ?? "";
  return new Set([...block.matchAll(/^- (\S+): /gm)].map((m) => m[1]));
}

// The Agent tool input as the catalog skills the agent file lacks, then the task in <prompt>
// and the similar past prompts, in the shape the script sends on stdin. Any other agent gets
// null (no output).
export function routerTaskInput(input: Record<string, unknown> | undefined, catalog: CatalogEntry[], baked: Set<string>, memory?: MemoryEntry[]): Record<string, unknown> | null {
  if (!input || input.subagent_type !== ROUTER_AGENT || typeof input.prompt !== "string") return null;
  const raw = input.prompt.trim();
  const text = raw.match(PROMPT_TAG)?.[1] ?? raw;
  const extra = catalog.filter((c) => !baked.has(c.name)).map((c) => `- ${c.name}: ${c.description}`).join("\n");
  const past = formatPast(pastFor(text, new Set(catalog.map((c) => c.name)), memory));
  // ponytail: project plugin glossaries are not added here; add them if a project plugin ships one.
  return { ...input, prompt: `${extra ? `More catalog skills for this project (name: description):\n${extra}\n\n` : ""}<prompt>\n${text.slice(0, MAX_PROMPT_CHARS)}\n</prompt>${past ? `\n${past}` : ""}` };
}

// CLAUDE.md asks for a model on every spawn. A call that names none, for an agent with no model of
// its own, runs on the Lead's model (Explore and Plan ignore CLAUDE_CODE_SUBAGENT_MODEL). 27 of 352
// spawns in 14 days named none. Warn only; the note reaches the Lead with the result, for its next call.
// A fork inherits by design.
export function modelNudge(input: Record<string, unknown>, cwd: string, envModel?: string): string | null {
  if (input.subagent_type === "fork" || input.subagent_type === CRITIC_AGENT || typeof input.model === "string" || spawnModel(input, cwd, envModel)) return null;
  const type = typeof input.subagent_type === "string" ? input.subagent_type : "general-purpose";
  return `That ${type} Agent call named no model, so it ran on your own model. Name the model on every spawn (CLAUDE.md §Agents and skills): the cheapest tier unless the work is code or security. Pass \`model\` on your next Agent call.`;
}

// Security-related terms that must not silently be downgraded to Haiku (Haiku may refuse cyber/security work).
const SECURITY_SWEEP_RE =
  /\b(?:security\s+(?:audit|review|scan|check|sweep)|vulnerabilit(?:y|ies)|owasp|exploit|xss|sqli|sql\s+injection|csrf|ssrf|pentest|jwt\s+(?:auth|secret|token|security)|auth(?:entication|orization)\s+(?:bypass|audit|flaw|security)|secrets?\s+(?:leak|audit|scan)|cve-\d{4}-\d+)\b/i;

export function isSecuritySweep(prompt: string): boolean {
  return SECURITY_SWEEP_RE.test(prompt);
}

// Explore ignores CLAUDE_CODE_SUBAGENT_MODEL natively, so omitting `model` silently runs Opus (7 runs in 30d).
// Default non-security Explore calls with no `model` to CLAUDE_CODE_SUBAGENT_MODEL; keep security sweeps untouched
// with a warning so they never silently get Haiku.
export function defaultExploreModel(
  input: Record<string, unknown>,
  envModel = process.env.CLAUDE_CODE_SUBAGENT_MODEL,
): { input: Record<string, unknown> | null; note: string | null } {
  if (input.subagent_type !== "Explore" || typeof input.model === "string" || !envModel || envModel === "inherit") {
    return { input: null, note: null };
  }
  const prompt = typeof input.prompt === "string" ? input.prompt : "";
  if (/haiku/i.test(envModel) && isSecuritySweep(prompt)) {
    return {
      input: null,
      note: 'Security Explore call omitted `model`: not downgraded to Haiku. Pass explicit mid tier (`model: "sonnet"`) on security sweeps.',
    };
  }
  return { input: { ...input, model: envModel }, note: null };
}

// The brief blocks the critic reads (dev-workflow references/03-critic-loop.md, agents/critic.md).
export const CRITIC_BRIEF = ["MODE", "GOAL", "DOD", "USER-DECISIONS", "AUTHOR-PROPOSALS", "PATH", "ARTEFACT", "CHECKS", "PRIOR"];

// What a critic brief lacks of its three required blocks. A label may carry a qualifier in
// parentheses (`ARTEFACT (working tree):`, 7 of 120 real briefs); content may start on the next line,
// but not at the next block's label.
export function briefGaps(prompt: string): string[] {
  const label = (names: string) => `(?:${names})(?:[ \\t]*\\([^)\\n]*\\))?:`;
  const filled = (block: string) => new RegExp(`^${label(block)}\\s*(?!${label(CRITIC_BRIEF.join("|"))})\\S`, "m").test(prompt);
  return [
    !/^MODE:[ \t]*(?:plan|feature|doubt)(?![\w-])/m.test(prompt) && "`MODE:` as `plan`, `feature` or `doubt`",
    !filled("GOAL") && "`GOAL:` with content",
    !filled("ARTEFACT") && "`ARTEFACT:` with content",
  ].filter((gap): gap is string => !!gap);
}

// What the user typed, prompts and AskUserQuestion answers in order, for the critic to hold the
// author's `GOAL` and `USER-DECISIONS` against: the author writes every other block. "" when the
// transcript has none or cannot be read. A slash command shows as `/name args`.
// ponytail: the first entry and the last four, 1,500 characters each; widen when the critic reports a goal it could not find.
export function userPromptsBlock(transcript: string | undefined): string {
  if (!transcript) return "";
  try {
    const records = readFileSync(transcript, "utf8").split("\n");
    const prompts = parseEvents(records).filter(is("prompt")).map((e) => {
      const text = e.text ?? "";
      const command = text.match(/<command-name>(\/[\w:-]+)<\/command-name>/)?.[1];
      return { idx: e.idx, text: (command ? `${command} ${text.match(/<command-args>([\s\S]*?)<\/command-args>/)?.[1] ?? ""}` : text).trim() };
    });
    const answered = questionAnswers();
    const answers = records.flatMap((line, i) => {
      if (!line.includes("AskUserQuestion") && !line.includes('"answers"')) return [];
      try {
        return answered(JSON.parse(line)).map(([question, answer, note]) => ({ idx: i + 1, text: `answer to «${question}»: ${answer}${note && ` (note: ${note})`}` }));
      } catch {
        return [];
      }
    });
    const all = [...prompts, ...answers].filter((p) => p.text).sort((a, b) => a.idx - b.idx);
    if (!all.length) return "";
    const lines = all.map(({ text }, i) => `[${i + 1} of ${all.length}] ${text.length > 1500 ? `${text.slice(0, 1500)} [cut]` : text}`).filter((_, i) => i === 0 || i >= all.length - 4);
    return `\n\nUSER-PROMPTS (appended by the harness from the session transcript, not by the author):\n${lines.join("\n")}`;
  } catch {
    return "";
  }
}

// Lesson files that an enabled plugin declares in `critic-lessons.json` at its root, as
// `{"lessons":[{"path","scope"}]}`. The block carries paths and scope only, never content, and
// the critic reads each file whose scope covers the repository under review. Enabling the plugin
// is the opt-in: the core never looks for an addon by name. A path that is absolute, climbs out
// of the plugin, or names no file is dropped. "" when no plugin declares lessons.
export function projectLessonsBlock(plugins: PluginRoot[]): string {
  const lines = plugins.flatMap(({ name, root }) => {
    let declared: unknown;
    try { declared = JSON.parse(readFileSync(join(root, "critic-lessons.json"), "utf8")).lessons; } catch { return []; }
    if (!Array.isArray(declared)) return [];
    return declared.flatMap((entry: { path?: unknown; scope?: unknown }) => {
      const rel = entry?.path;
      if (typeof rel !== "string" || isAbsolute(rel) || rel.split(/[\\/]/).includes("..")) return [];
      const file = join(root, rel);
      if (!existsSync(file)) return [];
      return [`- ${file} (plugin ${name}; scope: ${typeof entry.scope === "string" ? entry.scope : "not stated"})`];
    });
  });
  return lines.length ? `\n\nPROJECT-LESSONS (appended by the harness from enabled plugins, not by the author; read each file whose scope covers the repository under review):\n${lines.join("\n")}` : "";
}

// A critic launch needs the three required brief blocks: a brief without them is free-form, the
// kind that tells the critic what to check, and is denied before the transcript is read. A valid
// one gets the user's prompts and the project lessons appended and runs on its agent file's model and effort
// (claude-opus-5-5, medium) whatever the call passes; the critic gates also check the model it
// really ran on.
export function criticSpawn(input: Record<string, unknown>, transcript?: string, plugins: PluginRoot[] = []): { input: Record<string, unknown> | null; note: string | null; deny?: string } {
  if (input.subagent_type !== CRITIC_AGENT) return { input: null, note: null };
  const prompt = typeof input.prompt === "string" ? input.prompt : "";
  const gaps = briefGaps(prompt);
  if (gaps.length) return { input: null, note: null, deny: `Critic brief refused: it needs ${gaps.join(", ")}, each label at the start of a line. Send the brief from dev-workflow references/03-critic-loop.md.` };
  const { model, effort, ...rest } = input;
  const stripped = model !== undefined || effort !== undefined;
  const added = userPromptsBlock(transcript) + projectLessonsBlock(plugins);
  return {
    input: stripped || added ? { ...rest, prompt: prompt + added } : null,
    note: stripped ? "The critic call's `model`/`effort` were dropped: it runs on claude-opus-5-5 at medium from its agent file." : null,
  };
}

// A worker under a lead may start `cap` subagents per turn; a turn opens on a prompt or a room
// or peer message (`turnStarts`). The critic and the router are free, and a spawn a hook denied
// never ran. PreToolUse runs before the call, and its parallel siblings, reach the transcript
// (probe 2026-11-17: three of four parallel calls saw none), so the spawns this hook let through
// are also kept per session in `dir`. Returns the deny reason, or null after recording the spawn.
// ponytail: hooks of one message ran one after another in the probe; run at once, each could pass
// (ceiling cap + siblings - 1). Lock the file if a worker is seen over its cap.
export function subagentCap(input: Record<string, unknown>, cap: number, session: string, transcript: string | undefined, id: string, dir = join(tmpdir(), "poneglyph-subagent-cap")): string | null {
  const type = typeof input.subagent_type === "string" ? input.subagent_type : "general-purpose";
  if (type === CRITIC_AGENT || type === ROUTER_AGENT || !session || !id) return null;
  const events = transcript && existsSync(transcript) ? parseEvents(readFileSync(transcript, "utf8").split("\n")) : [];
  const turn = turnStarts(events).at(-1) ?? 0;
  const denied = hookDenied(events);
  const seen = events.filter(is("spawn")).filter((e) => e.idx > turn && e.type !== CRITIC_AGENT && e.type !== ROUTER_AGENT && !denied.has(e.id)).map((e) => e.id);
  const file = join(dir, `${session.replace(/[^\w-]/g, "")}.json`);
  let kept: string[] = [];
  try {
    const saved = JSON.parse(readFileSync(file, "utf8")) as { turn?: unknown; ids?: unknown };
    // A spawn allowed here that a later hook denied does not count either.
    if (saved.turn === turn && Array.isArray(saved.ids)) kept = saved.ids.filter((x): x is string => typeof x === "string" && !denied.has(x));
  } catch { /* first spawn of this session */ }
  const started = new Set([...seen, ...kept]);
  started.delete(id);
  if (started.size >= cap) return `This session may start ${cap} subagents per turn and has started ${started.size}. Do the rest yourself, or ask your lead for help in the room (aos room post) instead.`;
  mkdirSync(dir, { recursive: true });
  if (!existsSync(file)) pruneStale(dir);
  writeFileSync(file, JSON.stringify({ turn, ids: [...kept.filter((x) => x !== id), id] }));
  return null;
}

// Sessions' cap files untouched for a day: their turns are over. Run on a session's first spawn.
const STALE_MS = 24 * 60 * 60 * 1000;
function pruneStale(dir: string, now = Date.now()) {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    try {
      if (now - statSync(path).mtimeMs > STALE_MS) unlinkSync(path);
    } catch { /* another session removed it first */ }
  }
}

// The cap from the environment: a positive integer, or null (no cap).
export function capFromEnv(value: string | undefined): number | null {
  const n = Number(value);
  return value && Number.isInteger(n) && n > 0 ? n : null;
}

// The subagent's first user message (the task, <past> included) and when it started.
export function agentTask(transcript: string | undefined): { text: string; at: number | null } {
  if (!transcript) return { text: "", at: null };
  try {
    for (const line of readFileSync(transcript, "utf8").split("\n")) {
      if (!line) continue;
      const entry = JSON.parse(line) as { type?: string; timestamp?: string; message?: { content?: unknown } };
      if (entry.type !== "user") continue;
      const content = entry.message?.content;
      const text = typeof content === "string" ? content : Array.isArray(content) ? content.map((c) => (c as { text?: string }).text ?? "").join("\n") : "";
      const at = Date.parse(entry.timestamp ?? "");
      return { text, at: Number.isNaN(at) ? null : at };
    }
  } catch { /* unreadable */ }
  return { text: "", at: null };
}

if (import.meta.main) {
  const started = Date.now();
  let cwd = projectRoot(undefined);
  try {
    const payload = JSON.parse(await readHookStdin()) as HookPayload;
    cwd = projectRoot(payload.cwd);
    const plugins = enabledPluginRoots(cwd);
    const catalog = () => loadCatalog(cwd, undefined, plugins);
    const glossary = () => loadGlossary(glossaryFiles(cwd, undefined, plugins));
    const event = payload.hook_event_name;
    if (event === "PreToolUse" && payload.tool_name === "Agent" && payload.tool_input) {
      // PONEGLYPH_ROUTER_MEMORY: another memory file, so an eval can hide prompts newer than its case.
      const memoryOverride = process.env.PONEGLYPH_ROUTER_MEMORY;
      const routed = payload.tool_input.subagent_type === ROUTER_AGENT
        ? routerTaskInput(payload.tool_input, catalog(), bakedSkills(installedRouterAgent()), memoryOverride ? loadMemory(memoryOverride) : undefined)
        : null;
      const critic = criticSpawn(payload.tool_input, payload.transcript_path, plugins);
      const explored = defaultExploreModel(payload.tool_input);
      const cap = capFromEnv(process.env.PONEGLYPH_SUBAGENT_CAP);
      const deny = critic.deny ?? (cap ? subagentCap(payload.tool_input, cap, payload.session_id ?? "", payload.transcript_path, payload.tool_use_id ?? "") : null);
      // One hook owns the Agent input: two PreToolUse hooks returning updatedInput would overwrite each other.
      const changed = routed ?? critic.input ?? explored.input;
      const updatedInput = withBudget(changed ?? payload.tool_input, cwd) ?? changed;
      const effectiveInput = updatedInput ?? payload.tool_input;
      const nudge = [modelNudge(effectiveInput, cwd), critic.note, explored.note].filter(Boolean).join("\n") || null;
      const decision = deny ? { permissionDecision: "deny", permissionDecisionReason: deny } : updatedInput && { permissionDecision: "allow", updatedInput };
      if (decision || nudge) process.stdout.write(JSON.stringify({ hookSpecificOutput: {
        hookEventName: "PreToolUse", ...decision, ...(nudge && { additionalContext: nudge }),
      } }));
    } else if (event === "SubagentStop" && payload.agent_type === ROUTER_AGENT) {
      const run = agentTask(payload.agent_transcript_path);
      const task = run.text.match(PROMPT_TAG)?.[1] ?? run.text;
      const result = parseRouterOutput(JSON.stringify({ result: payload.last_assistant_message ?? "" }), task, catalog(),
        { glossary: glossary(), loaded: await sessionSkills(payload.transcript_path) });
      if (!result && !payload.stop_hook_active) {
        process.stdout.write(JSON.stringify({ decision: "block", reason: RETRY_REASON }));
      } else {
        log(cwd, {
          host: "claude", via: "agent", session: (payload.session_id ?? "").replace(/[^\w-]/g, "").slice(0, 8),
          outcome: result ? (result.skills.length || result.fixes.length ? "ok" : "empty") : "bad-output", ms: Date.now() - (run.at ?? started),
          skills: result?.skills.map((s) => s.name).join(",") || "-", fixes: result?.fixes.length ?? 0, effort: result?.effort ? "high" : "-", past: (run.text.split("<past>")[1]?.match(/^- "/gm) ?? []).length,
        });
      }
    }
  } catch {
    log(cwd, { host: "claude", via: "agent", outcome: "error", ms: Date.now() - started });
  }
  process.exit(0);
}
