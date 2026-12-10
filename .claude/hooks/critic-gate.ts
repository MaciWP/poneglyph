#!/usr/bin/env bun

// Critic gates (CLAUDE.md §Agents and skills; brief in dev-workflow references/03-critic-loop.md).
// Two moments need a completed, answered review by the `critic` subagent on claude-opus-5-5:
// - PreToolUse `ExitPlanMode`: deny until a `plan-` review counts.
// - PreToolUse `Bash` opening a PR (`remoteActions`, shared with remote-git-gate): deny until the
//   last `feature-` review covers the branch as `ARTEFACT: <base>...<sha>`, `<sha>` being the commit
//   the PR proposes (`proposedHead`), is answered and is not a BLOCK. A commit git cannot read lets
//   the PR through with a warning.
// - Stop: block the end of a turn that edited files with no `feature-` review, unless an agent is
//   still running, the session is in plan mode, or the session's unreviewed edits add up to
//   SMALL_UNREVIEWED_LINES or fewer (logged as `close skip-small`). Workboard feature closes are not gated: a
//   settings PreToolUse hook never fired for the mod's `mcp__workboard__progress` tool.
//
// A review stays valid for its fixes until a new turn opens (a human prompt, or a plugin or peer
// message delivered while idle); only a BLOCK asks for one more review of the fix (see `recheck`).
//
// Off when PONEGLYPH_CRITIC_GATE=0, in headless runs unless PONEGLYPH_CRITIC_GATE=1, and in a
// session whose first prompt (an orchestrator's brief) carries `[critic-gate: off]`.
// Each decision is one line (an opted-out session logs `optout`) in `<project>/.claude/learned/critic-gate.log`.
import { appendFileSync, mkdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, resolve } from "node:path";
import { BASH_EDIT, type CriticMode, criticUnavailable, criticReviews, type Event, gateOptedOut, is, isWorkingNote, lastMode, parseEvents, pendingAgents, PLAN_PATH, type Review, reviewMismatch, rowLines, rowsProblem, turnStarts, withPlanRows } from "./lib/critic-events";
import { readHookStdin } from "./lib/hook-stdin";
import { learnedLog } from "./lib/paths";
import { factoryReading, type Git, realGit, remoteActions } from "./lib/remote-git";
import { isHeadlessSession } from "./lib/session-kind";

const ROW = "one row `| H1 | ✅ aceptado / ❌ en disputa | fix or evidence |`.";
// The mode is named: a close that asked for "a review" got four `doubt` ones, which never count for it.
const HOW = (events: Event[], mode: CriticMode) => {
  const last = criticReviews(events).at(-1);
  const other = last && last.mode !== mode ? ` The last review ran as \`MODE: ${last.mode}\`, which does not count for this gate.` : "";
  return `Launch the \`critic\` agent (Agent tool, subagent_type \`critic\`, no \`model\` parameter) with a \`MODE: ${mode}\` brief from dev-workflow references/03-critic-loop.md, wait for its result, then answer every finding with ${ROW}${other}`;
};

// Observed, not proven: in 14 days, 3 of 3 plan exits whose only rows shared the calling message
// were denied, and PreToolUse has no `last_assistant_message`; `main` re-reads once to cover it.
// 28 of the 30 exits denied for missing rows in 8 days had no visible rows (thinking or a summary).
const PLAN_ROWS = "Write the rows into the plan file (a `## Critic answers` section, with any tool), then call ExitPlanMode: rows in thinking or in a summary sentence are not seen.";
// The probe saw a visible text block reach the transcript 13 ms after its tool call started.
const REREAD_MS = 300;

export type Verdict = { allow: true; note?: string; small?: true } | { allow: false; reason: string };

const reviewable = (e: Of<"edit">) => !isWorkingNote(e.path);
type Of<K extends Event["kind"]> = Extract<Event, { kind: K }>;

const sum = (edits: Of<"edit">[]) => edits.reduce((n, e) => n + e.lines, 0);

const MAX_ROUNDS = 2;

// 26 of the 101 turns the gate blocked in 14 days changed 20 lines or fewer, at about 1.70 US$ a
// review. Counted over every edit since the last review, so a run of small turns still gets one.
// ponytail: a small change can still be a harmful one, and a `Write` that truncates a file counts only its new length; re-run the critic audit over the skipped closes and lower this if it finds any.
const SMALL_UNREVIEWED_LINES = 20;
// A shell write's size is an estimate (`sed -i` over a tree counts 5 lines), so it never passes as small.
const small = (edits: Of<"edit">[]) => (edits.every((e) => e.path !== BASH_EDIT) && sum(edits) <= SMALL_UNREVIEWED_LINES ? { small: true as const } : {});

/**
 * Whether the fixes after review `r` need one more review: only after a BLOCK, and never past
 * MAX_ROUNDS reviews of that mode in the turn. Fixes after PROCEED or REVISE are covered at any
 * size: the 30 % allowance it replaces made answering findings well trigger the next round (36 of
 * 41 plan reviews in a week repeated). "capped" is a BLOCK fix the cap leaves unreviewed.
 */
function recheck(events: Event[], reviews: Review[], r: Review): "yes" | "capped" | "no" {
  if (r.verdict !== "BLOCK") return "no";
  const turnStart = turnStarts(events).filter((i) => i < r.spawnIdx).at(-1) ?? -1;
  return reviews.filter((x) => x.spawnIdx > turnStart).length < MAX_ROUNDS ? "yes" : "capped";
}

type Gap = { why: string; rows?: true; capped?: true; small?: true };

/**
 * Whether the session's `target` edits are covered by its last `mode` review.
 * Returns null when covered, else the reason; `rows` when answer rows alone would cover them,
 * so missing rows are checked last and never hide a gap a new review must close; `capped` when
 * only the review cap lets the edits pass, which the caller allows with a visible note; `small`
 * when the only gap is unreviewed edits of SMALL_UNREVIEWED_LINES or fewer, never when findings
 * wait for rows or a BLOCK waits for its fix review.
 */
function coverage(events: Event[], mode: CriticMode, target: (e: Of<"edit">) => boolean, answers = (r: Review) => r): Gap | null {
  const edits = events.filter(is("edit")).filter(target);
  const reviews = criticReviews(events).filter((r) => r.mode === mode);
  const r = reviews.at(-1);
  if (!r && mode === "plan") return { why: "no completed `plan-` review in this session" };
  if (!r) return edits.length ? { why: `${edits.length} edits (${sum(edits)} lines) have no critic review`, ...small(edits) } : null;
  const mismatch = reviewMismatch(r, mode);
  if (mismatch) return { why: `the last critic review does not count: ${mismatch}` };
  const nextPrompt = turnStarts(events).find((i) => i > r.resultIdx) ?? Infinity;
  const after = edits.filter((e) => e.idx > r.spawnIdx);
  const late = after.filter((e) => e.idx > nextPrompt);
  if (late.length) {
    const settled = recheck(events, reviews, r) !== "yes" && !rowsProblem(answers(r));
    return { why: `${late.length} edits came in a later turn than the last review`, ...(settled ? small(after) : {}) };
  }
  const again = after.length ? recheck(events, reviews, r) : "no";
  if (again === "yes") return { why: `the last review was BLOCK and ${sum(after)} lines changed after it; the fix needs one more review` };
  const rows = rowsProblem(answers(r));
  if (rows) return { why: `the last critic review does not count: ${rows}`, rows: true };
  return again === "capped" ? { why: `the fix of a second BLOCK went unreviewed: ${MAX_ROUNDS} reviews is the cap per turn`, capped: true } : null;
}

// Missing rows need the rows, not a new review: a relaunch for them cost 9c840d3a a second review.
const ANSWER = `Answer every finding with ${ROW}`;
const CAPPED = (why: string): Verdict => ({ allow: true, note: `Tope de revisiones: ${why}. Consulta al usuario con AskUserQuestion.` });
const isPlanEdit = (e: Of<"edit">) => PLAN_PATH.test(e.path);

/** `plan` is the text ExitPlanMode submits: its `| H# |` rows answer the review too (`withPlanRows`). */
export function judgePlanExit(events: Event[], plan = ""): Verdict {
  let repeated: string[] = [];
  const gap = coverage(events, "plan", isPlanEdit, (r) => {
    const w = withPlanRows(r, plan, events);
    repeated = w.repeated;
    return w;
  });
  if (!gap) return { allow: true };
  if (gap.capped) return CAPPED(gap.why);
  // H# ids restart in every review, so a terse row can repeat an earlier review's word for word.
  const stale = gap.rows && repeated.length ? ` The plan's rows for ${repeated.join(", ")} repeat rows written before this review was delivered; write this review's fix or evidence in them.` : "";
  return { allow: false, reason: `Critic gate (plan): ${gap.why}.${stale} ${gap.rows ? ANSWER : HOW(events, "plan")} ${PLAN_ROWS}` };
}

export function judgeStop(events: Event[], stopHookActive: boolean): Verdict {
  if (lastMode(events) === "plan" || pendingAgents(events).length) return { allow: true };
  // Only a turn that edited something is gated; a question after a warned close is not.
  // A courier message opens a turn too: without this, every message re-blocks old edits.
  const turnStart = turnStarts(events).at(-1) ?? -1;
  if (!events.some((e) => e.kind === "edit" && e.idx > turnStart && reviewable(e))) return { allow: true };
  const gap = coverage(events, "feature", reviewable);
  if (!gap) return { allow: true };
  if (gap.capped) return CAPPED(gap.why);
  if (gap.small) return { allow: true, small: true };
  // One retry only: a second block would trap the user in a loop they did not ask for.
  if (stopHookActive) return { allow: true, note: gap.rows ? `Cierre con hallazgos sin responder (${gap.why}).` : `Cierre sin revisar: el crítico no revisó los cambios de este turno (${gap.why}).` };
  return { allow: false, reason: `Critic gate (close): ${gap.why}. ${gap.rows ? ANSWER : HOW(events, "feature")}` };
}

/**
 * The commit a `gh pr create` proposes: its `--head` branch, else HEAD, read in the directory a
 * leading `cd <dir> &&` moves to, else in `cwd`; null when git cannot read it.
 */
export function proposedHead(command: string, cwd: string | undefined, git: Git = realGit): string | null {
  const to = command.match(/^\s*cd\s+(?:"([^"]+)"|'([^']+)'|([^\s;&|]+))\s*&&/);
  const target = to ? (to[1] ?? to[2] ?? to[3]).replace(/^~(?=\/|$)/, homedir()) : "";
  const dir = resolve(cwd || ".", target);
  const head = factoryReading(command).flatMap((i) => (i.kind === "pr-create" && i.head ? [i.head] : []))[0];
  return head ? (git(dir, ["rev-parse", "--verify", `${head}^{commit}`]) ?? git(dir, ["rev-parse", "--verify", `origin/${head}^{commit}`])) : git(dir, ["rev-parse", "HEAD"]);
}

/**
 * Before a PR: the last `feature` review must name the commit being proposed, as
 * `ARTEFACT: <base>...<sha>`, and count (mode, model, rows, ASK-USER). A BLOCK needs its fix
 * reviewed first. A commit made after the review, in this session or another, needs a new one.
 */
export function judgePrCreate(events: Event[], head: string | null): Verdict {
  if (!head) return { allow: true, note: "Gate de PR: no pude leer HEAD; la PR pasa sin comprobar su revisión." };
  const how = "Launch a `feature` review of the whole branch with `ARTEFACT: <base>...<sha>`, where <sha> is `git rev-parse HEAD`, answer it, then open the PR.";
  const r = criticReviews(events).filter((x) => x.mode === "feature").at(-1);
  if (!r) return { allow: false, reason: `Critic gate (PR): no \`feature\` review in this session. ${how}` };
  const range = r.artefact?.match(/(\S+?)\.\.\.?([0-9a-f]{7,40})\b/i);
  const sha = range?.[2].toLowerCase();
  if (!range || !sha) return { allow: false, reason: `Critic gate (PR): the last review's ARTEFACT (\`${r.artefact ?? "none"}\`) is not a commit range ending in a sha. ${how}` };
  // The base is the PR's base branch; `HEAD~1...` or `@^...` covers only the last commits.
  if (/^(?:HEAD|@)|[~^]/.test(range[1])) return { allow: false, reason: `Critic gate (PR): the last review covers \`${range[1]}...\`, part of the branch. ${how}` };
  if (!head.toLowerCase().startsWith(sha)) return { allow: false, reason: `Critic gate (PR): the last review covers ${sha}, but HEAD is ${head.slice(0, 10)}; the commits after it are unreviewed. ${how}` };
  const problem = reviewMismatch(r, "feature") ?? (r.verdict === "BLOCK" ? "it is a BLOCK, and its fix needs one more review" : null) ?? rowsProblem(r);
  return problem ? { allow: false, reason: `Critic gate (PR): the last review does not count: ${problem}.` } : { allow: true };
}

/** A Bash call that opens a PR, as `remote-git` reads it: `gh -R o/r pr create`, `gh pr new`, nested shells; never a quoted mention. */
const opensPr = (payload: Payload) => remoteActions(String(payload.tool_input?.command ?? "")).includes("pr-create");

export function gateEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  if (env.PONEGLYPH_CRITIC_GATE === "0") return false;
  if (env.PONEGLYPH_CRITIC_GATE === "1") return true;
  return !isHeadlessSession(env);
}

interface Payload {
  hook_event_name?: string;
  tool_name?: string;
  tool_input?: Record<string, unknown>;
  transcript_path?: string;
  stop_hook_active?: boolean;
  agent_id?: string;
  session_id?: string;
  cwd?: string;
  last_assistant_message?: string;
}

/** The hook's stdout ("" to stay silent) and its log line (null when nothing was gated). */
export function decide(payload: Payload, events: Event[], git: Git = realGit): { out: string; log: string | null } {
  const event = payload.hook_event_name;
  // An orchestrator that reserves review for a person opts its worker out in the prompt.
  if (gateOptedOut(events)) return { out: "", log: event === "Stop" || payload.tool_name === "ExitPlanMode" ? "optout allow" : null };
  let v: Verdict = { allow: true };
  let kind: string | null = null;
  if (event === "PreToolUse" && payload.tool_name === "ExitPlanMode") {
    const plan = typeof payload.tool_input?.plan === "string" ? payload.tool_input.plan : "";
    // `plan:rows<N>` shows in the log whether the host's payload carried the plan's rows.
    kind = `plan:rows${rowLines(plan).length}`;
    v = judgePlanExit(events, plan);
  } else if (event === "PreToolUse" && payload.tool_name === "Bash" && opensPr(payload)) {
    kind = "pr";
    v = judgePrCreate(events, proposedHead(String(payload.tool_input?.command), payload.cwd, git));
  } else if (event === "Stop") {
    // The final answer, which carries the answer rows, is often not in the transcript yet at Stop.
    const last = payload.last_assistant_message;
    const seen = events.filter((e) => e.kind === "text").at(-1);
    if (last && !(seen?.kind === "text" && seen.text === last)) events = [...events, { kind: "text", idx: events.length ? events.at(-1)!.idx + 1 : 0, text: last }];
    v = judgeStop(events, payload.stop_hook_active === true);
    if (!v.allow || v.note || v.small) kind = "close";
  }
  // Fails open with a warning: a gate the session cannot satisfy would trap it.
  const unavailable = v.allow ? null : criticUnavailable(events);
  if (unavailable) v = { allow: true, note: `Crítico no disponible, paso sin revisar: ${unavailable}.` };
  const log = kind && `${kind} ${v.allow ? (v.small ? "skip-small" : v.note ? "warn" : "allow") : `deny ${v.reason.split(". ")[0]}`}`;
  if (v.allow) return { out: v.note ? JSON.stringify({ systemMessage: v.note }) : "", log };
  if (event === "Stop") return { out: JSON.stringify({ decision: "block", reason: v.reason }), log };
  return { out: JSON.stringify({ hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: v.reason } }), log };
}

const denied = (out: string) => out.includes('"permissionDecision":"deny"');

/** `decide` on a fresh read; a plan deny is re-read once, since rows in the calling message may land just after the hook starts. */
export async function gateRun(payload: Payload, read: () => Event[], sleep: (ms: number) => Promise<unknown>) {
  const first = decide(payload, read());
  if (payload.tool_name !== "ExitPlanMode" || !denied(first.out)) return first;
  await sleep(REREAD_MS);
  try {
    const again = decide(payload, read());
    return denied(again.out) ? again : { ...again, log: `${again.log} reread` };
  } catch {
    return first;
  }
}

if (import.meta.main) {
  let payload: Payload = {};
  try {
    payload = JSON.parse(await readHookStdin()) as Payload;
  } catch {
    process.exit(0);
  }
  // Subagents have their own transcript and never close the Lead's plan, feature or turn.
  if (payload.agent_id || !gateEnabled() || !payload.transcript_path) process.exit(0);
  // Every Bash call reaches this hook: only `gh pr create` is worth reading the transcript for.
  if (payload.tool_name === "Bash" && !opensPr(payload)) process.exit(0);
  let run: { out: string; log: string | null };
  try {
    run = await gateRun(payload, () => parseEvents(readFileSync(payload.transcript_path!, "utf8").split("\n")), Bun.sleep);
  } catch {
    process.exit(0);
  }
  const { out, log } = run;
  if (out) process.stdout.write(out + "\n");
  if (log) {
    try {
      const file = learnedLog(payload.cwd, "critic-gate.log");
      mkdirSync(dirname(file), { recursive: true });
      appendFileSync(file, `${new Date().toISOString()} ${(payload.session_id ?? "-").slice(0, 8)} ${log}\n`);
    } catch {
      // the log never blocks a gate
    }
  }
  process.exit(0);
}
