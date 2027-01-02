import type { EngineInterface, Register } from "claude-code";
import {
  applyTaskStates,
  assembleHandoff,
  cleanTitle,
  CLEAR_TIMEOUT_MS,
  scanCompactBoundaries,
  releasedTaskIds,
  TRANSCRIPT_CHUNK,
  COOLDOWN_MS,
  COOLDOWN_TURNS,
  effectiveContext,
  evaluateTriggers,
  newPlanTitle,
  chainTitle,
  handedMessage,
  handedTitle,
  formatLastAnswer,
  formatUserWords,
  handoffHeading,
  handoffPaths,
  inheritedRules,
  handoffWriterPrompt,
  isHandoffRequest,
  lastAnswerReader,
  logDetail,
  MAX_ARCHIVE_FILES,
  parseSemanticSections,
  redactSecrets,
  RESUME_BACKOFF_MS,
  resumeMarker,
  resumePrompt,
  scrub,
  reloadedMessage,
  reloadingMessage,
  registryLists,
  staleInstall,
  staleMessage,
  triggerLabel,
  userWordsReader,
  validateHandoffDoc,
  type Handed,
  type LastAnswer,
  type ResumeInfo,
  type TriggerReason,
  type UserWords,
  type WorkboardSnapshot,
  type WorkboardTask,
} from "./core.ts";

const EDIT_TOOLS = new Set(["Edit", "Write", "MultiEdit", "NotebookEdit"]);
const LIVE_AGENT = new Set(["pending", "running", "waiting"]);
// One title for a whole chain of handoffs: the session's own (a /rename) or the first writer's.
// ponytail: one key per titled session is never pruned; prune when $.store keys pass a few thousand.
const titleKey = (id: string) => `title:${id}`;
// Where a session was handed off to. While its /clear is on the way, `back`: the name it goes back
// to if nobody takes the work over.
const handedKey = (id: string) => `handed:${id}`;
// The document a session started from, whose rules its own handoff carries on.
const sourceKey = (id: string) => `source:${id}`;

type PendingResume = ResumeInfo & {
  doc: string;
  workboard?: { ticket: string | null; tasks: WorkboardTask[] } | null;
  // Top-level titles of the handed-off plan, finished or not: what a new plan is compared with.
  planTitles?: string[];
  // The last turn the document covers: a /clear after a later one must not resume from it.
  turn: number;
  // The old session carries the "(traspasada)" name, which /clear copies to the new one.
  renamed?: boolean;
  // The /clear landed, and the resume message is on its way to the new session.
  cleared?: boolean;
};

let active = false;
// How often the mod looks at the transcript between turns, and the most it reads per look.
const SCAN_INTERVAL_MS = 15_000;
const MAX_SCAN_READS = 8;
// A message queued behind a turn starts its own within a second of the end: wait it out.
const SETTLE_MS = 2_000;
const WRITER_TIMEOUT_MS = 180_000;
let sessionId = "";
let projectRoot = "";
let model: string | undefined;
let compactWindow: number | undefined;
let lastContext: { tokens?: number; percent?: number; window?: number } = {};
let effectiveContextPct: number | undefined;
let compactions = 0;
// `skipPath` is the cleared session's file, which session.info may still name for a moment.
type TranscriptCursor = { path: string; offset: number; skipPath?: string };
let cursor: TranscriptCursor | null = null;
let clearedPath = "";
const boundaryIds = new Set<string>();
// Bumped on every session change: async work started before it commits nothing after it.
let generation = 0;
let scanning: Promise<void> = Promise.resolve();
let evaluating: Promise<void> = Promise.resolve();
let scanError = "";
let previousPlan: WorkboardSnapshot | null = null;
// null means no request. A bridge request has no local composer text to remove.
let requestedText: string | null = null;
let working = false;
const backgroundTasks = new Set<string>();
let wakeupPending = false;
let turnSequence = 0;
// A turn ended and SETTLE_MS has not passed.
let settling = false;
let turnsSinceReset = COOLDOWN_TURNS;
let cooldownUntilMs = 0;
// A level trigger the cooldown held back is evaluated again when the cooldown ends.
let cooldownRecheck = false;
// Something no evaluation has looked at yet: a count seen during a turn, or a turn cut short.
let countDirty = false;
let inFlight = false;
let pendingReasons: TriggerReason[] = [];
// A failed handoff gets one more try, when the next turn ends.
let retryReasons: TriggerReason[] = [];
let failedOnce = false;
let pendingResume: PendingResume | null = null;
// Set by a resume until this session's first board: its plan titles, to tell new work apart.
let handedOffPlan: string[] = [];
let clearedSeq = 0;
// How the last session ended, until the new session id is seen: a /clear starts a new
// transcript, a /resume returns to one whose past compactions are not this run's.
let pendingFollow: "clear" | "resume" | null = null;
let draftToastShown = false;
let lastIdle = "idle";
const touchedFiles = new Set<string>();
let failedCalls: string[] = [];

// A reload of the mod's code starts from empty variables in a session that goes on: its
// compactions, files and waits would be forgotten. The host keeps this across a reload, and not
// across a restart, whose past compactions are not this run's.
type Memory = {
  session: string;
  cursor: TranscriptCursor | null;
  boundaryIds: string[];
  compactions: number;
  previousPlan: WorkboardSnapshot | null;
  handedOffPlan: string[];
  requestedText: string | null;
  backgroundTasks: string[];
  wakeupPending: boolean;
  turnsSinceReset: number;
  cooldownUntilMs: number;
  pendingReasons: TriggerReason[];
  touchedFiles: string[];
  failedCalls: string[];
};

/** Leaves the memory for the copy a reload is about to load. */
async function keepMemory($: EngineInterface) {
  const memory: Memory = {
    session: sessionId,
    cursor,
    boundaryIds: [...boundaryIds],
    compactions,
    previousPlan,
    handedOffPlan,
    requestedText,
    backgroundTasks: [...backgroundTasks],
    wakeupPending,
    turnsSinceReset,
    cooldownUntilMs,
    pendingReasons: [...new Set([...pendingReasons, ...retryReasons])],
    touchedFiles: [...touchedFiles],
    failedCalls,
  };
  await $.state
    .set({ plugin: "handoff", key: "memory" }, memory)
    .catch((err) => appendLog($, { ev: "memory-missing", reason: logDetail(err) }));
}

/** Takes what the copy before this reload left, once. Another version may have written it. */
async function restoreMemory($: EngineInterface) {
  const held = (await $.state.get({ plugin: "handoff", key: "memory" })).value as Partial<Memory> | null | undefined;
  if (!held) return;
  await $.state.set({ plugin: "handoff", key: "memory" }, null);
  if (!sessionId || held.session !== sessionId) return;
  cursor = held.cursor ?? null;
  for (const id of held.boundaryIds ?? []) boundaryIds.add(id);
  compactions = held.compactions ?? 0;
  previousPlan = held.previousPlan ?? null;
  handedOffPlan = held.handedOffPlan ?? [];
  requestedText = held.requestedText ?? null;
  for (const id of held.backgroundTasks ?? []) backgroundTasks.add(id);
  wakeupPending = held.wakeupPending ?? false;
  turnsSinceReset = held.turnsSinceReset ?? COOLDOWN_TURNS;
  cooldownUntilMs = held.cooldownUntilMs ?? 0;
  pendingReasons = held.pendingReasons ?? [];
  for (const file of held.touchedFiles ?? []) touchedFiles.add(file);
  failedCalls = held.failedCalls ?? [];
  // The turn that ended just before the reload may not have been evaluated.
  countDirty = true;
  await appendLog($, { ev: "memory-restored", compactions, files: touchedFiles.size });
}

function armCooldown(now: number) {
  turnsSinceReset = 0;
  cooldownUntilMs = now + COOLDOWN_MS;
}

function resetSessionState(now: number, cooldown: boolean) {
  compactions = 0;
  cursor = null;
  boundaryIds.clear();
  generation++;
  lastContext = {};
  effectiveContextPct = undefined;
  previousPlan = null;
  handedOffPlan = [];
  requestedText = null;
  // `working` stays: a turn running across a /resume is still running.
  backgroundTasks.clear();
  wakeupPending = false;
  countDirty = false;
  pendingReasons = [];
  retryReasons = [];
  failedOnce = false;
  draftToastShown = false;
  lastIdle = "idle";
  touchedFiles.clear();
  failedCalls = [];
  cooldownRecheck = false;
  if (cooldown) armCooldown(now);
  else turnsSinceReset = COOLDOWN_TURNS;
}

// Commands see only paths. Refuse links or a foreign owner before changing modes.
// Both BSD and GNU stat report the permission bits, which $.fs.stat omits.
const PRIVATE_DIRS = `set -eu
umask 077
[ ! -L "$2" ] || exit 1
for dir in "$1" "\${2%/*}"; do
  [ ! -L "$dir" ] || exit 1
  mkdir -p "$dir"
  [ -O "$dir" ] || exit 1
  chmod 700 "$dir"
  mode=$(stat -f %Lp "$dir" 2>/dev/null) || mode=$(stat -c %a "$dir")
  [ "$mode" = 700 ] || exit 1
  [ "$dir" != "\${2%/*}" ] || break
done`;

// The engine checks text as a Write and the atomic replacement as a rename.
// The only process calls prepare the directories and restrict the temporary file.
async function publishPrivate($: EngineInterface, path: string, text: string, append = false) {
  const dir = path.slice(0, path.lastIndexOf("/"));
  const base = append ? dir : dir.slice(0, dir.lastIndexOf("/"));
  const ready = await $.process.run(["/bin/sh", "-c", PRIVATE_DIRS, "sh", base, path]);
  if (ready.exitCode !== 0) return ready;
  if (append && (await $.fs.exists(path))) text = (await $.fs.read(path)) + text;
  const temp = `${path}.tmp-${crypto.randomUUID()}`;
  const created = await $.fs.write(temp, text, { ifVersion: 0 });
  if (!created.isSet) throw new Error("Temporary file already exists");
  let published = false;
  try {
    const mode = await $.process.run(["chmod", "600", temp]);
    if (mode.exitCode === 0) {
      await $.fs.rename(temp, path);
      published = true;
    }
    return mode;
  } finally {
    if (!published) await $.fs.remove(temp).catch(() => {});
  }
}

// The engine replaces whole files. Serialize concurrent events in this mod so
// their read-modify-rename cycles preserve each other's rows and prior sessions.
let logging = Promise.resolve();
async function appendLog($: EngineInterface, row: Record<string, unknown>, logId?: string) {
  const home = (await $.env.get("HOME")) || (await $.env.get("USERPROFILE"));
  const id = logId || sessionId || (await $.session.id().catch(() => ""));
  if (!home || !id) return;
  const file = `${home}/.cache/poneglyph/handoff/${id}.jsonl`;
  const line = JSON.stringify({ at: new Date(await $.clock.now()).toISOString(), session: id, ...row });
  logging = logging.then(async () => {
    await publishPrivate($, file, `${line}\n`, true);
  }).catch(() => {});
  return logging;
}

// Every piece of work the mod starts outside a hook leaves a line when it throws: an
// unobserved rejection was invisible, and the mod looked idle while it was broken.
function background($: EngineInterface, step: string, work: () => Promise<unknown>) {
  void work().catch((err) =>
    appendLog($, { ev: "error", step, error: logDetail(err) }).catch(() => {}),
  );
}

/** Writes the document and reads it back. Never falls back to a write without mode 0600. */
async function writePrivate(
  $: EngineInterface,
  path: string,
  content: string,
  log: (row: Record<string, unknown>) => Promise<void>,
): Promise<boolean> {
  let failure: Record<string, unknown>;
  try {
    const { exitCode, stderr } = await publishPrivate($, path, content);
    if (exitCode === 0 && (await $.fs.read(path)) === content) return true;
    failure = { exitCode, stderr: logDetail(stderr) };
  } catch (err) {
    failure = { error: logDetail(err) };
  }
  await log({ ev: "error", step: "archive", path, ...failure });
  return false;
}

async function pruneArchives($: EngineInterface, dir: string) {
  const entries = await $.fs.list(dir).catch(() => []);
  const archives = entries
    .filter((e) => e.kind === "file" && /^\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-[\w-]+\.md$/.test(e.name))
    .sort((a, b) => b.name.localeCompare(a.name));
  for (const old of archives.slice(MAX_ARCHIVE_FILES)) {
    await $.fs.remove(`${dir}/${old.name}`).catch(() => {});
  }
}

function applyContext(ctx: { tokens?: number; percent?: number; window?: number }) {
  lastContext = ctx;
  const eff = effectiveContext(ctx, compactWindow);
  if (eff.percent !== undefined) effectiveContextPct = eff.percent;
}

async function refreshCompactWindow($: EngineInterface) {
  try {
    const u = await $.session.usage({ breakdown: "summary" }).catch(() => $.session.usage());
    compactWindow = u.context.breakdown?.rawMaxTokens;
    const source = lastContext.tokens !== undefined || lastContext.percent !== undefined ? lastContext : u.context;
    const eff = effectiveContext(source, compactWindow);
    if (eff.percent !== undefined) effectiveContextPct = eff.percent;
  } catch {
    compactWindow = undefined;
  }
}

// `session.compact`, `session.append` and `classic.PostCompact` never reach a mod the person
// installed where Claude Code seats its security default outermost (Team and Enterprise
// organizations): the terminal says each hook "was skipped". The transcript records every
// compaction, so the mod counts what was added to it since it began watching.
async function transcriptBaseline($: EngineInterface, path: string): Promise<TranscriptCursor | null> {
  if (!path || !(await $.fs.exists(path))) return { path, offset: 0 };
  return { path, offset: (await $.fs.stat(path)).size };
}

async function scanOnce($: EngineInterface, gen: number) {
  const path = (await $.session.info()).transcriptPath;
  if (gen !== generation) return;
  if (!cursor) {
    // A resumed session's compactions are not this run's: start where the file stands now.
    const base = await transcriptBaseline($, path);
    if (gen !== generation) return;
    cursor = base;
    return;
  }
  // A new session writes its transcript with the first row: nothing to read until then.
  if (!path || path === cursor.skipPath || !(await $.fs.exists(path))) return;
  if (gen !== generation) return;
  if (cursor.path && cursor.path !== path) {
    // Another file under the same session id: start watching it where it stands.
    const base = await transcriptBaseline($, path);
    if (gen !== generation) return;
    cursor = base;
    await appendLog($, { ev: "transcript-switch" });
    return;
  }
  cursor.path = path;
  let size = (await $.fs.stat(path)).size;
  if (gen !== generation) return;
  if (size < cursor.offset) {
    cursor.offset = size;
    await appendLog($, { ev: "transcript-shrunk", size });
    return;
  }
  // Offset, ids and count move together per chunk: a later read that fails loses nothing.
  const before = compactions;
  try {
    for (let reads = 0; size > cursor.offset && reads < MAX_SCAN_READS; reads++) {
      const length = Math.min(size - cursor.offset, TRANSCRIPT_CHUNK);
      const { base64 } = await $.fs.read(path, { as: "bytes", offset: cursor.offset, length });
      if (gen !== generation) return;
      const bytes = Uint8Array.fromBase64(base64);
      const { ids, consumed } = scanCompactBoundaries(bytes, TRANSCRIPT_CHUNK);
      if (consumed === 0) break;
      cursor.offset += consumed;
      for (const id of releasedTaskIds(new TextDecoder().decode(bytes.subarray(0, consumed)))) backgroundTasks.delete(id);
      for (const id of ids) {
        if (id && boundaryIds.has(id)) continue;
        if (id) boundaryIds.add(id);
        compactions++;
      }
    }
  } finally {
    if (gen === generation && compactions > before) {
      countDirty = true;
      await appendLog($, { ev: "compaction", n: compactions });
    }
  }
}

/** One scan at a time; a scan started before a session change commits nothing. */
function scanTranscript($: EngineInterface): Promise<void> {
  const gen = generation;
  const run = scanning.then(() =>
    scanOnce($, gen).then(
      async () => {
        if (scanError && gen === generation) {
          scanError = "";
          await appendLog($, { ev: "scan-recovered" });
        }
      },
      async (err) => {
        const reason = logDetail(err);
        if (reason === scanError) return;
        scanError = reason;
        await appendLog($, { ev: "scan-error", reason });
      },
    ),
  );
  scanning = run.catch(() => {});
  return run;
}

/** One evaluation at a time: two overlapping ones each wrote a handoff. */
function queueEvaluate($: EngineInterface): Promise<void> {
  const run = evaluating.then(() => evaluateAfterTurn($));
  evaluating = run.catch(() => {});
  return run;
}

/** Evaluates once the turn that ended has settled, unless another one started meanwhile. */
function evaluateSettled($: EngineInterface) {
  const turn = turnSequence;
  settling = true;
  $.clock.after(SETTLE_MS, () => {
    if (turn !== turnSequence) {
      // The later turn evaluates when it ends; if it is aborted, the poll does.
      countDirty = true;
      return;
    }
    settling = false;
    pendingReasons.push(...retryReasons.filter((r) => !pendingReasons.includes(r)));
    retryReasons = [];
    background($, "evaluate", () => queueEvaluate($));
  });
}

async function followSession($: EngineInterface) {
  const id = await $.session.id().catch(() => sessionId);
  if (!id || id === sessionId) return;
  sessionId = id;
  const ended = pendingFollow;
  pendingFollow = null;
  if (ended) {
    // session.end already reset the state. A cleared session writes a new transcript: read it
    // from its first byte, never the old file. A resumed one starts where its file stands.
    if (ended === "clear") cursor = { path: "", offset: 0, skipPath: clearedPath };
    generation++;
  } else {
    resetSessionState(await $.clock.now().catch(() => Date.now()), false);
  }
  // Each log row after this one counts afresh, so the report can sum a session left and re-entered.
  await appendLog($, { ev: "follow", via: ended ?? "id" });
  // Outside whatever hook asked to follow: a command runs only once that hook is done.
  if (ended !== "clear") background($, "handed", () => noteHanded($, id));
}

async function readWorkboard($: EngineInterface, id: string): Promise<WorkboardSnapshot | null> {
  try {
    // @ts-expect-error workboard's noun, spelled literally as the engine requires
    const p = (await $.workboard.plan({ sessionId: id })) as WorkboardSnapshot | undefined;
    return p?.sessionId === id ? p : null;
  } catch {
    return null;
  }
}

async function restoreWorkboard(
  $: EngineInterface,
  newSessionId: string,
  ticket: string | null,
  tasks: WorkboardTask[],
): Promise<boolean> {
  try {
    // @ts-expect-error workboard's noun, spelled literally as the engine requires
    const res = (await $.workboard.restore({ sessionId: newSessionId, ticket, tasks })) as { restored?: boolean } | undefined;
    return Boolean(res?.restored);
  } catch {
    return false;
  }
}

/** Names the session and makes that name the chain's title for the next handoff. */
async function renameSession($: EngineInterface, title: string) {
  await $.command.run({ command: "rename", args: title }).catch((err) => appendLog($, { ev: "rename-failed", reason: logDetail(err) }));
  const id = await $.session.id().catch(() => "");
  if (id) await $.store.set(titleKey(id), title).catch(() => {});
}

async function readHanded($: EngineInterface, id: string) {
  const value = (await $.store.get(handedKey(id)).catch(() => undefined)) as Partial<Handed & { back: string }> | null | undefined;
  return value && typeof value === "object" ? value : null;
}

/** Tells the person that this session was handed off, and where its work goes on now. */
async function noteHanded($: EngineInterface, id: string) {
  const mark = await readHanded($, id);
  if (!mark || (await $.session.id().catch(() => "")) !== id) return;
  if (!mark.to) {
    // Left between its new name and the /clear: nobody took the work over.
    await $.store.delete(handedKey(id)).catch(() => {});
    if (mark.back) await renameSession($, mark.back);
    return;
  }
  let last = { ...mark, to: mark.to, title: mark.title ?? "", at: mark.at ?? "" };
  // The session it went to may have been handed off as well.
  for (const seen = new Set([id]); !seen.has(last.to); ) {
    seen.add(last.to);
    const next = await readHanded($, last.to);
    if (next?.to) last = { ...last, to: next.to, title: next.title ?? last.title };
  }
  await appendLog($, { ev: "reopened", to: last.to }, id);
  await tell($, handedMessage(last));
}

/** The new session has the work: the old one says so if it is opened again. */
async function markHanded($: EngineInterface, pr: PendingResume, to: string) {
  await $.store.set(handedKey(pr.session), { to, title: pr.title, at: pr.localTime }).catch(() => {});
  await $.store.set(sourceKey(to), pr.path).catch(() => {});
  await appendLog($, { ev: "handed-to", to, title: pr.title }, pr.session);
}

async function readGitMeta($: EngineInterface, root: string) {
  const run = (args: string[]) =>
    $.process.run(["git", "-C", root, ...args], { timeoutMs: 5000 }).catch(() => null);
  const [ref, rev, files] = await Promise.all([
    run(["symbolic-ref", "--short", "HEAD"]),
    run(["rev-parse", "--verify", "--quiet", "--short", "HEAD"]),
    run(["status", "--short", "--untracked-files=all"]),
  ]);
  const branch = ref?.exitCode === 0 ? ref.stdout.trim() : rev?.exitCode === 0 ? "HEAD" : "unknown";
  const head = rev?.exitCode === 0 ? rev.stdout.trim() : ref?.exitCode === 0 && rev?.exitCode === 1 ? "unborn" : "unknown";
  const status = files?.exitCode === 0 ? files.stdout.trimEnd() : "";
  return { branch, head, status };
}

/** What the person wrote in this session and the agent's last answer, from its transcript: the session forgets the first when it compacts, and the /clear takes the second off the screen. */
async function readUserWords($: EngineInterface): Promise<{ section: string; count: number; answer: string; answered: boolean }> {
  const path = (await $.session.info()).transcriptPath;
  // Just after a /clear, session.info may still name the file of the session before.
  if (!path || path === clearedPath) throw new Error("no transcript for this session");
  const size = (await $.fs.stat(path)).size;
  const read = userWordsReader();
  const words: UserWords[] = [];
  const readAnswer = lastAnswerReader();
  let answer: LastAnswer | null = null;
  let offset = 0;
  // Read whole however long it is: 93 MB took 0.3 s, and the writer takes twenty.
  while (offset < size) {
    const length = Math.min(size - offset, TRANSCRIPT_CHUNK);
    const { base64 } = await $.fs.read(path, { as: "bytes", offset, length });
    const bytes = Uint8Array.fromBase64(base64);
    if (!bytes.length) break;
    // Whole lines only; a line longer than the chunk is skipped.
    const end = bytes.lastIndexOf(10) + 1 || bytes.length;
    const rows = new TextDecoder().decode(bytes.subarray(0, end));
    words.push(...read(rows));
    answer = readAnswer(rows);
    offset += end;
  }
  return { section: formatUserWords(words, path), count: words.length, answer: formatLastAnswer(answer, path), answered: answer !== null };
}

/** The rules of the document this session came from, or "". */
async function readInheritedRules($: EngineInterface, id: string): Promise<string> {
  const source = await $.store.get(sourceKey(id));
  return typeof source === "string" ? inheritedRules(await $.fs.read(source)) : "";
}

type Written = { text: string; effort?: string } | { error: string };

/** The writer has a deadline: a hung request or a sleeping machine must never hold the session for hours. */
async function writeSections($: EngineInterface, prompt: string): Promise<Written> {
  const controller = new AbortController();
  try {
    const deadline = $.clock.sleep(WRITER_TIMEOUT_MS).then(() => null);
    const answer = await Promise.race([$.model.fork({ prompt }, { signal: controller.signal }), deadline]);
    if (!answer) {
      controller.abort();
      return { error: "timeout" };
    }
    if (answer.isAnswered) return answer.text.trim() ? { text: answer.text, effort: answer.effort } : { error: "empty" };
    return { error: logDetail([answer.reason, "error" in answer ? answer.error : ""].filter(Boolean).join(": ")) };
  } catch (err) {
    return { error: logDetail(err) };
  }
}

function toast($: EngineInterface, message: string) {
  try {
    $.ui.toast(message);
  } catch {
    // no UI
  }
}

async function tell($: EngineInterface, message: string) {
  toast($, message);
  await $.ui.notify(message, { title: "Handoff" }).catch(() => {});
}

/** Forget a handoff that waits for a /clear, or whose resume can no longer reach its session. */
async function dropPendingResume($: EngineInterface, why: string) {
  if (!pendingResume) return;
  pendingResume = null;
  await appendLog($, { ev: "resume-dropped", why });
}

async function resumeAfterClear($: EngineInterface, attempt: number, dest = "") {
  const pr = pendingResume;
  if (!pr) return;
  // Every attempt goes to the session the clear opened: a retry after a /resume would land elsewhere.
  const here = await $.session.id().catch(() => "");
  if (!dest) dest = here;
  else if (here !== dest) {
    await dropPendingResume($, "moved");
    return;
  }

  // The picker shows the chain's title instead of one guessed from the resume message. First of
  // all, so a resume that fails does not leave the "(traspasada)" name /clear copied.
  if (attempt === 0) await renameSession($, pr.title);

  const archive = await $.fs.read(pr.path).catch(() => "");
  if (archive !== pr.doc) {
    await dropPendingResume($, "archive-unavailable");
    toast($, "Handoff detenido: falta la copia de la sesión de origen o no coincide.");
    return;
  }
  if (pr.workboard && pr.workboard.tasks.length > 0 && !pr.workboardRestored && here && here !== pr.session) {
    pr.workboardRestored = await restoreWorkboard($, here, pr.workboard.ticket, pr.workboard.tasks);
  }
  if ((await $.session.id().catch(() => "")) !== dest) {
    await dropPendingResume($, "moved");
    return;
  }

  // A submit that answered with a drop may still have landed: the marker in the
  // session's messages says so, and a retry never sends the same handoff twice.
  const marker = resumeMarker(pr.id);
  const seen = await $.session.messages().catch(() => []);
  if (Array.isArray(seen) && seen.some((m) => m.role === "user" && m.text.includes(marker))) {
    pendingResume = null;
    await appendLog($, { ev: "resume-duplicate-skipped", attempt, id: pr.id });
    await markHanded($, pr, dest);
    return;
  }
  if (attempt === 0) handedOffPlan = pr.planTitles ?? [];

  let dropReason = "";
  try {
    dropReason = (await $.prompt.submit({ text: resumePrompt(pr) }))?.drop ?? "";
  } catch (err) {
    dropReason = String((err as Error)?.message ?? err);
  }

  if (!dropReason) {
    pendingResume = null;
    await appendLog($, { ev: "resumed", attempt, id: pr.id, path: pr.path, workboardRestored: pr.workboardRestored });
    await markHanded($, pr, dest);
    return;
  }

  if (attempt < RESUME_BACKOFF_MS.length) {
    const waitMs = RESUME_BACKOFF_MS[attempt]!;
    await appendLog($, { ev: "resume-retry", attempt, waitMs, reason: logDetail(dropReason) });
    $.clock.after(waitMs, () => {
      background($, "resume", () => resumeAfterClear($, attempt + 1, dest));
    });
    return;
  }

  pendingResume = null;
  await appendLog($, { ev: "resume-failed", path: pr.path, reason: logDetail(dropReason) });
  await tell($, `Handoff no pudo retomar automáticamente. Lee y continúa desde: ${pr.path}`);
}

// The mod's runtime has no time zone: `date` reads the machine's, from a fixed argv.
async function localClock($: EngineInterface, at: number): Promise<string> {
  const res = await $.process.run(["date", "+%d/%m %H:%M"]).catch(() => null);
  const text = res?.exitCode === 0 ? res.stdout.trim() : "";
  return /^\d{2}\/\d{2} \d{2}:\d{2}$/.test(text) ? text : `${new Date(at).toISOString().slice(11, 16)} UTC`;
}

async function executeHandoff(
  $: EngineInterface,
  reasons: TriggerReason[],
  workboard: WorkboardSnapshot | null,
  gen: number,
) {
  inFlight = true;
  const turn = turnSequence;
  const startedAt = await $.clock.now();
  const compactionsAtStart = compactions;
  const fromId = sessionId || (await $.session.id().catch(() => "session"));
  // Every row of this handoff goes to its own session's log, whatever the mod follows meanwhile.
  const log = (row: Record<string, unknown>) => appendLog($, row, fromId);
  // The writer takes seconds: a /clear or /resume meanwhile makes this handoff another session's.
  // The generation is read after the await: a session.end that lands meanwhile still counts.
  const moved = async () => {
    const id = await $.session.id().catch(() => fromId);
    return gen !== generation || id !== fromId;
  };
  const abortMoved = (stage: string) => log({ ev: "abort", why: "session-changed", stage, reasons });
  // The first failure keeps its reasons for the next turn, but not a request: the person saw it
  // fail. A second one waits out the cooldown, or a lasting fault would run the writer every turn.
  const abortFailed = async (row: Record<string, unknown>, message: string) => {
    if (await moved()) return abortMoved("failed");
    if (failedOnce) armCooldown(await $.clock.now());
    else retryReasons = reasons.filter((r) => r !== "user-request");
    failedOnce = !failedOnce;
    await log({ ev: "abort", ...row, reasons });
    toast($, `Handoff abortado: ${message}. La sesión sigue activa.`);
  };
  try {
    const home = (await $.env.get("HOME")) || (await $.env.get("USERPROFILE")) || "";
    if (!home) {
      await log({ ev: "abort", why: "missing HOME", reasons });
      return;
    }
    const root = (await $.session.root().catch(() => projectRoot)) || projectRoot || (await $.session.cwd().catch(() => "."));
    projectRoot = root;
    const iso = new Date(startedAt).toISOString();
    const paths = handoffPaths(home, root, iso, fromId);
    const git = await readGitMeta($, root);
    const localTime = await localClock($, startedAt);
    const keptRaw = await $.store.get(titleKey(fromId)).catch(() => undefined);
    const named = typeof keptRaw === "string" ? keptRaw.trim() : "";
    const kept = cleanTitle(named);
    // A plan switch is a new task: the writer names it afresh instead of repeating the chain's title.
    const fresh = reasons.includes("workboard-plan-switch");
    // Neither is worth losing the handoff for: without them it goes on, and the log says so.
    const wordsAt = await $.clock.now();
    const said = await readUserWords($).catch(async (err) => {
      await log({ ev: "user-words-missing", reason: logDetail(err) });
      return null;
    });
    if (said) await log({ ev: "user-words", n: said.count, answer: said.answered, ms: (await $.clock.now()) - wordsAt });
    const rules = await readInheritedRules($, fromId).catch(async (err) => {
      await log({ ev: "rules-missing", reason: logDetail(err) });
      return "";
    });
    const writerPrompt = handoffWriterPrompt(failedCalls, fresh ? "" : kept, workboard, {
      words: said?.count ? said.section : "",
      rules,
    });
    await log({ ev: "writer-start", reasons });
    await checkInstalledVersion($);
    const restart = !stale
      ? ""
      : reloadTried === stale.installed
        ? ` Ejecuta después /reload-plugins o reinicia la terminal: ejecuta la ${stale.running} y está instalada la ${stale.installed}.`
        : registryLists(registrySeen, stale.installed)
          ? ` Después cargaré la ${stale.installed} con /reload-plugins.`
          : "";
    toast($, `Handoff: preparando el documento (motivo: ${triggerLabel(reasons)}).${restart}`);
    const writerAt = await $.clock.now();
    const written = await writeSections($, writerPrompt);
    await log({
      ev: "writer-end",
      ms: (await $.clock.now()) - writerAt,
      ...("error" in written ? { via: null, error: written.error } : { via: "fork", effort: written.effort }),
    });
    if (await moved()) {
      await abortMoved("writer");
      return;
    }
    if ("error" in written) {
      await abortFailed({ why: "writer-failed" }, "no se pudo generar el documento");
      return;
    }

    // Before the title, the summary or any excerpt is cut from it.
    const sections = scrub(written.text);
    const semantic = parseSemanticSections(sections);
    const chain = chainTitle(semantic, kept, fresh);
    if (chain.changed) await log({ ev: "title-changed" });
    const heading = { ...handoffHeading(semantic), title: chain.title };
    // The writer saw the results: its corrections reach the document and the restored board alike.
    const corrected = applyTaskStates(workboard, semantic["Task states"]);
    if (corrected.fixed || corrected.unread || corrected.refused) {
      await log({ ev: "task-states", fixed: corrected.fixed, unread: corrected.unread, refused: corrected.refused });
    }
    workboard = corrected.plan;
    const doc = assembleHandoff(
      { created: iso, id: paths.id, localTime, session: fromId, reasons, project: root, branch: git.branch, head: git.head, title: heading.title },
      sections,
      [...touchedFiles],
      git.status,
      workboard,
      said?.section,
      said?.answer,
    );
    const check = validateHandoffDoc(doc);
    if (!check.ok) {
      await abortFailed({ why: `invalid-doc:${check.missing.join(",")}` }, "documento incompleto");
      return;
    }

    if (!(await writePrivate($, paths.archive, doc, log))) {
      await abortFailed({ why: "file-not-verified", path: paths.archive }, "no se pudo verificar la copia privada");
      return;
    }
    failedOnce = false;
    await pruneArchives($, paths.dir).catch(() => {});

    const staged: PendingResume = {
      path: paths.archive,
      doc,
      session: fromId,
      id: paths.id,
      title: scrub(heading.title),
      summary: heading.summary,
      stopped: semantic["Where work stopped"] ?? "",
      next: semantic["Next step"] ?? "",
      localTime,
      reasons,
      hasOpenWorkboard: (workboard?.open ?? 0) > 0,
      workboardRestored: false,
      workboard:
        workboard && workboard.open > 0 && workboard.tasks.length > 0
          ? { ticket: workboard.ticket, tasks: workboard.tasks }
          : null,
      planTitles: (workboard?.tasks ?? []).filter((t) => !t.parent).map((t) => t.title),
      turn,
    };
    // The last await before the clear: a session left while the handoff was written gets
    // neither the clear nor the resume.
    const blocked = async (stage: string) => {
      const idle = await isIdle($);
      if (await moved()) {
        await abortMoved(stage);
        return true;
      }
      if (idle === "idle" && turn === turnSequence) return false;
      pendingReasons = reasons;
      await log({ ev: "deferred", why: idle === "idle" ? "working" : idle, reasons, ...waitingOn(idle) });
      return true;
    };
    if (await blocked("clear")) return;
    // Only the current session can be renamed, so before the clear. The mark comes first: if this
    // session is left halfway, it takes its name back when it is opened again (noteHanded).
    const earlier = await readHanded($, fromId);
    const back = named || staged.title;
    await $.store.set(handedKey(fromId), { back }).catch(() => {});
    await renameSession($, handedTitle(staged.title));
    staged.renamed = true;
    const undoName = async () => {
      staged.renamed = false;
      if (await moved()) return;
      await renameSession($, back);
      await (earlier ? $.store.set(handedKey(fromId), earlier) : $.store.delete(handedKey(fromId))).catch(() => {});
    };
    if (await blocked("rename")) {
      await undoName();
      return;
    }
    pendingResume = staged;

    const seqBefore = clearedSeq;
    let clearOutcome: "ok" | "timeout" | "error" = "ok";
    let clearError = "";
    try {
      const raced = await Promise.race([
        $.command.run({ command: "clear" }).then(() => "ok" as const),
        $.clock.sleep(CLEAR_TIMEOUT_MS).then(() => "timeout" as const),
      ]);
      if (raced === "timeout") clearOutcome = "timeout";
    } catch (err) {
      clearOutcome = "error";
      clearError = logDetail(err);
    }

    const afterId = await $.session.id().catch(() => fromId);
    const cleared = clearOutcome === "ok" && (clearedSeq > seqBefore || afterId !== fromId);
    if (!cleared) {
      // The document waits for the person's /clear until the next turn. With the cooldown, a
      // /clear that always fails does not write one document per turn.
      armCooldown(await $.clock.now());
      await log({
        ev: "handoff",
        mode: "fallback",
        reasons,
        path: paths.archive,
        clearOutcome,
        clearError: clearError || undefined,
        ms: (await $.clock.now()) - startedAt,
      });
      await undoName();
      await tell($, `Handoff listo (${paths.archive}), pero no he podido limpiar la sesión. Escribe /clear para retomar.`);
      return;
    }

    await log({
      ev: "handoff",
      mode: "auto-clear",
      via: "fork",
      reasons,
      path: paths.archive,
      compactions: compactionsAtStart,
      ms: (await $.clock.now()) - startedAt,
      id: paths.id,
      title: staged.title,
    });
  } finally {
    inFlight = false;
  }
}

/** The ids a background deferral waits on, so a log shows which task never released. */
function waitingOn(why: string): { tasks?: string[]; wakeup?: true } {
  if (why !== "background") return {};
  return { tasks: [...backgroundTasks], ...(wakeupPending ? { wakeup: true as const } : {}) };
}

/** `claim: false` only looks: a pending /handoff request or any draft reads as "draft", and
 *  nothing is cleared, so the reload poll never consumes a request meant for the handoff. */
async function isIdle($: EngineInterface, claim = true): Promise<"idle" | "working" | "background" | "agents" | "draft"> {
  if (working) return "working";
  if (backgroundTasks.size || wakeupPending) return "background";
  const agents = await $.agent.list().catch(() => null);
  if (!agents || agents.some((a) => LIVE_AGENT.has(a.status))) return "agents";
  let draft = (await $.prompt.read().catch(() => null))?.text;
  if (draft === undefined) return "draft";
  if (!claim) return requestedText !== null || draft?.trim() ? "draft" : "idle";
  // The TUI restores a dropped prompt. Once the draft differs, never claim it
  // on a later poll, even if the person types the original request again.
  if (requestedText && draft === requestedText) {
    const cleared = await $.prompt.fill({ text: "", mode: "replace" }).catch(() => null);
    if (!cleared?.isFilled) return "draft";
    draft = cleared.text;
  }
  requestedText = null;
  return draft?.trim() ? "draft" : "idle";
}

async function evaluateAfterTurn($: EngineInterface) {
  if (!active || inFlight) return;
  await followSession($);
  const gen = generation;
  const now = await $.clock.now();
  await scanTranscript($);
  if (compactions) await refreshCompactWindow($);
  countDirty = false;
  cooldownRecheck = turnsSinceReset >= COOLDOWN_TURNS && now < cooldownUntilMs;

  const workboard = await readWorkboard($, sessionId);
  if (gen !== generation) return;

  const triggerInput = {
    sessionId,
    now,
    turnsSinceReset,
    cooldownUntilMs,
    compactions,
    effectiveContextPct,
    workboard,
    previousPlan,
    userRequested: requestedText !== null,
  };
  const fresh = evaluateTriggers(triggerInput);
  // New work that gets no handoff still names the session, or it keeps the old task's title.
  // Computed before previousPlan moves on below, which consumes the switch.
  const newPlan = fresh.includes("workboard-plan-switch") ? null : newPlanTitle(triggerInput, handedOffPlan);
  if (workboard?.tasks.length && workboard.sessionId === sessionId) handedOffPlan = [];
  if (workboard?.tasks.length) previousPlan = workboard;
  if (newPlan) {
    await renameSession($, newPlan);
    await appendLog($, { ev: "plan-named", title: newPlan });
  }

  const armed = fresh.filter((r) => !pendingReasons.includes(r));
  pendingReasons.push(...armed);
  if (armed.length) await appendLog($, { ev: "armed", reasons: armed, compactions, contextPct: effectiveContextPct });
  if (!pendingReasons.length) return;

  const idle = await isIdle($);
  if (idle !== lastIdle) {
    lastIdle = idle;
    if (idle !== "idle") await appendLog($, { ev: "deferred", why: idle, reasons: pendingReasons, ...waitingOn(idle) });
  }
  if (idle !== "idle") {
    if (idle === "draft" && !draftToastShown) {
      draftToastShown = true;
      toast($, "Handoff pendiente: esperando a que termines tu borrador.");
    }
    return;
  }

  draftToastShown = false;
  if (gen !== generation) return;
  const reasons = [...pendingReasons];
  pendingReasons = [];
  await executeHandoff($, reasons, workboard, gen);
}

// Only a restart loads an updated mod: the version this process loaded is the manifest
// read on its first check. A later check compares it with the manifest now on disk at
// this copy's root (a directory marketplace serves the checkout itself) and with the
// registry entry installed beside it (a cached copy). Each newer version is announced
// once; the first check logs what it read.
let loadedVersion = "";
// Set by the first version check, even when the manifest gave no version, so it logs once.
let versionChecked = false;
let stale: { running: string; installed: string } | null = null;
// The installed version this copy asked /reload-plugins for, and the one it told to restart.
let reloadTried = "";
let restartWarned = "";
let registrySeen = "";
// Kept in $.store, which survives the reload: the new copy announces it, and a session never
// asks twice for one version. Per session, so one terminal's reload never stops another's.
const reloadKey = (session: string, version: string) => `reloadAttempt:${session}:${version}`;
async function checkInstalledVersion($: EngineInterface) {
  const home = (await $.env.get("HOME")) || (await $.env.get("USERPROFILE"));
  if (!home) return;
  const config = (await $.env.get("CLAUDE_CONFIG_DIR")) || `${home}/.claude`;
  const registry = `${config}/plugins/installed_plugins.json`;
  const root = $.plugin.root;
  const manifest = `${root}/.claude-plugin/plugin.json`;
  const errors: string[] = [];
  const read = (path: string, label: string) =>
    $.fs.read(path).catch((err) => {
      errors.push(`${label}: ${logDetail(err)}`);
      return "";
    });
  const manifestText = await read(manifest, "manifest");
  let onDisk = "";
  try {
    onDisk = String(JSON.parse(manifestText).version ?? "");
  } catch {
    // unreadable manifest: nothing to compare
  }
  const first = !versionChecked;
  versionChecked = true;
  if (first) loadedVersion = onDisk;
  const registryText = await read(registry, "registry");
  registrySeen = registryText;
  const installed = !loadedVersion
    ? null
    : onDisk && onDisk !== loadedVersion
      ? onDisk
      : staleInstall(registryText, root, loadedVersion);
  if (first) {
    const shownRoot = home && root.startsWith(home) ? `~${root.slice(home.length)}` : root;
    await appendLog($, { ev: "version-check", root: shownRoot, running: loadedVersion, installed, error: errors.join("; ") || undefined });
    await announceReloaded($);
  }
  if (!installed || installed === stale?.installed) return;
  stale = { running: loadedVersion, installed };
  await appendLog($, { ev: "stale-version", running: loadedVersion, installed });
}

// The copy a reload loaded finds the mark its predecessor left for this version.
async function announceReloaded($: EngineInterface) {
  if (!sessionId || !loadedVersion) return;
  const key = reloadKey(sessionId, loadedVersion);
  const from = await $.store.get(key).catch(() => undefined);
  if (typeof from !== "string") return;
  await $.store.delete(key).catch(() => {});
  await appendLog($, { ev: "reloaded", from, version: loadedVersion });
  toast($, reloadedMessage(from, loadedVersion));
}

async function warnRestart($: EngineInterface, why: string) {
  if (!stale) return;
  const { running, installed } = stale;
  restartWarned = installed;
  const message = staleMessage(running, installed);
  toast($, message);
  await $.ui.notify(message, { title: "Handoff" }).catch(() => {});
  await appendLog($, { ev: "reload-unavailable", running, installed, why });
}

// Loads a newer installed copy with /reload-plugins once the session is idle, once per session
// and version. A reload replaces every mod's code, and this copy's timers stop: one still polling
// afterwards was not replaced, so it tells the person to reload or restart by hand.
async function reloadIfStale($: EngineInterface) {
  if (!stale || inFlight || pendingResume) return;
  const { running, installed } = stale;
  if (reloadTried === installed) {
    if (restartWarned !== installed) await warnRestart($, "still-running");
    return;
  }
  // Until an install lists it, the newer manifest may be a checkout still being edited.
  if (!registryLists(registrySeen, installed)) return;
  if ((await isIdle($, false)) !== "idle") return;
  reloadTried = installed;
  if (!sessionId) return warnRestart($, "no-session");
  const key = reloadKey(sessionId, installed);
  const seen = await $.store.get(key).then(
    (value) => value ?? null,
    () => undefined,
  );
  if (seen === undefined) return warnRestart($, "store");
  if (seen !== null) return warnRestart($, "already-tried");
  const marked = await $.store.set(key, running).then(
    () => true,
    () => false,
  );
  if (!marked) return warnRestart($, "store");
  await appendLog($, { ev: "reload-requested", running, installed });
  toast($, reloadingMessage(running, installed));
  // This mod's own hook does not hear the command it runs itself.
  await keepMemory($);
  await $.command.run({ command: "reload-plugins" }).catch((err) => warnRestart($, `failed: ${logDetail(err)}`));
}

async function activate($: EngineInterface, cwd: string) {
  if (active) return;
  active = true;
  projectRoot = (await $.session.root().catch(() => cwd)) || cwd;
  sessionId = await $.session.id().catch(() => "");
  model = await $.session.model().catch(() => undefined);
  await refreshCompactWindow($);
  await appendLog($, { ev: "active" });
  await restoreMemory($).catch((err) => appendLog($, { ev: "memory-missing", reason: logDetail(err) }));
  background($, "handed", () => noteHanded($, sessionId));
  await checkInstalledVersion($);
  await scanTranscript($);
  // A compaction between turns (a manual /compact) and a handoff waiting for the session to
  // go idle are both seen without a new prompt.
  $.clock.every(SCAN_INTERVAL_MS, () => {
    background($, "poll", async () => {
      if (!active || inFlight) return;
      await checkInstalledVersion($);
      // A /resume changes the session without session.end: follow it before counting.
      await followSession($);
      await scanTranscript($);
      if (working || settling) return;
      const cooledDown = cooldownRecheck && (await $.clock.now()) >= cooldownUntilMs;
      if (cooledDown) {
        cooldownRecheck = false;
        await appendLog($, { ev: "cooldown-end", compactions });
      }
      if (countDirty || pendingReasons.length || cooledDown) await queueEvaluate($);
      else await reloadIfStale($);
    });
  });
}

export const register: Register = (on) => {
  // A name the person gives the session (or the mod's own rename) is the chain's title from now on.
  on("command.run", { command: "rename" }, async ($, e, next) => {
    const r = await next(e);
    const title = String(e.args ?? "").trim();
    // A bare /rename lets Claude Code pick the name: the stored title no longer holds.
    const id = await $.session.id().catch(() => "");
    if (id && title) await $.store.set(titleKey(id), title).catch(() => {});
    else if (id) await $.store.delete(titleKey(id)).catch(() => {});
    return r;
  });

  on("command.run", { command: "reload-plugins" }, async ($, e, next) => {
    if (active) await keepMemory($);
    return next(e);
  });

  on("session.start", async ($, e, next) => {
    const r = await next(e);
    if (e.isInteractive) await activate($, e.cwd);
    return r;
  });

  on("session.attach", { surface: "desktop" }, async ($, e, next) => {
    const r = await next(e);
    await activate($, await $.session.cwd());
    return r;
  });

  on("session.measure", async ($, e, next) => {
    const r = await next(e);
    if (!active) return r;
    applyContext(e.context);
    return r;
  });

  on("session.end", async ($, e, next) => {
    if (e.reason === "resume") {
      resetSessionState(await $.clock.now().catch(() => Date.now()), false);
      pendingFollow = "resume";
    }
    if (e.reason === "clear") {
      clearedSeq++;
      const now = await $.clock.now().catch(() => Date.now());
      clearedPath = cursor?.path ?? "";
      resetSessionState(now, true);
      pendingFollow = "clear";
      inFlight = false;
      // Bind the new transcript to the session the clear opened, before a /resume can follow it.
      $.clock.after(50, () => {
        background($, "follow", () => followSession($));
      });
      // Only a clear of the session the handoff was written in resumes it.
      if (pendingResume && pendingResume.session === e.sessionId && pendingResume.turn !== turnSequence) {
        // A /clear queued behind a turn the document never saw.
        const { path, title, renamed } = pendingResume;
        // The new session copied the "(traspasada)" name; the old one takes its own back when opened.
        if (renamed) $.clock.after(150, () => background($, "rename", () => renameSession($, title)));
        background($, "resume", async () => {
          await dropPendingResume($, "work-continued");
          await tell($, `No retomo el handoff: hubo un turno después de escribirlo. La conversación sigue en /resume, y el documento en ${path}.`);
        });
      } else if (pendingResume && pendingResume.session === e.sessionId) {
        pendingResume.cleared = true;
        $.clock.after(150, () => {
          background($, "resume", () => resumeAfterClear($, 0));
        });
      } else if (pendingResume) {
        background($, "resume", () => dropPendingResume($, "other-session"));
      }
    }
    return next(e);
  });

  on("prompt.submit", async ($, e, next) => {
    if (e.origin.kind === "composer" || e.origin.kind === "bridge") {
      draftToastShown = false;
      if (active && !e.isMeta && !e.attachments?.length && isHandoffRequest(e.text, e.command)) {
        // Consume before the manual skill renders. No turn will complete for a
        // dropped prompt, so queue the normal idle check outside this hook.
        await followSession($);
        if (inFlight) {
          if (e.origin.kind === "composer") requestedText = e.text;
          return { drop: "Handoff en curso." };
        }
        if (pendingResume?.session === sessionId) return { drop: "Handoff listo. Ejecuta /clear para retomar." };
        requestedText = e.origin.kind === "composer" ? e.text : "";
        // A request leaves a row of its own, so the report can find one that never became a handoff.
        await appendLog($, { ev: "requested", via: e.origin.kind });
        $.clock.after(50, () => {
          background($, "evaluate", () => queueEvaluate($));
        });
        return { drop: "Handoff solicitado. Empezará cuando la sesión quede libre." };
      }
    } else if (e.origin.kind === "plugin" && e.origin.name === "courier" && (inFlight || pendingResume?.cleared)) {
      // Courier hands a dropped message back and sends it again after the next turn, which is
      // the resumed session's first. Any other mod may not retry, so its prompt goes through.
      await appendLog($, { ev: "courier-held" });
      return { drop: "Handoff en curso." };
    } else if (e.origin.kind === "scheduled-trigger") {
      wakeupPending = false;
    } else if (e.origin.kind === "task-notification") {
      // A monitor can send many nonterminal events. Only its last event releases it.
      const id = /<task-id>([^<]+)<\/task-id>/.exec(e.text)?.[1];
      if (id && /<status>(completed|failed|killed|stopped)<\/status>|<event>\[Monitor expired /.test(e.text)) {
        backgroundTasks.delete(id);
      }
    }
    return next(e);
  });

  // The main Stop snapshot includes shells even when session.info says idle.
  // Some hosts skip classic hooks. Keep tracking tool results and notifications too.
  on("classic.Stop", async (_, e, next) => {
    if (e.session_id === sessionId && e.background_tasks) {
      backgroundTasks.clear();
      for (const task of e.background_tasks) {
        if (task.type !== "subagent") backgroundTasks.add(task.id);
      }
    }
    return next(e);
  });

  on("turn.start", async ($, e, next) => {
    if (!e.agentId) {
      working = true;
      turnSequence++;
      // The /clear failed and the work went on: that document no longer tells where it stopped.
      if (pendingResume && !inFlight && !pendingResume.cleared) background($, "resume", () => dropPendingResume($, "work-continued"));
    }
    return next(e);
  });

  on("turn.step", async function* ($, e, next) {
    if (!e.agentId && active) {
      const switched = model !== undefined && e.model !== model;
      model = e.model;
      if (switched) await refreshCompactWindow($);
    }
    return yield* next(e);
  });

  on("tool.call", async (_, e, next) => {
    const call = e as unknown as {
      tool: string;
      agentId?: string;
      file_path?: unknown;
      command?: unknown;
    };
    const r = await next(e);
    if (!active || call.agentId) return r;
    const out = r as { deny?: unknown; isError?: unknown; result?: unknown; text?: unknown } | undefined;
    if (!out?.deny && !out?.isError) {
      const result = out?.result as { backgroundTaskId?: string; taskId?: string; task_id?: string; stopped?: boolean } | undefined;
      if (result?.backgroundTaskId) backgroundTasks.add(result.backgroundTaskId);
      if ((call.tool === "Monitor" || call.tool === "Workflow") && result?.taskId) backgroundTasks.add(result.taskId);
      if (call.tool === "TaskStop" && result?.task_id) backgroundTasks.delete(result.task_id);
      if (call.tool === "ScheduleWakeup") wakeupPending = !result?.stopped;
      if (EDIT_TOOLS.has(call.tool) && typeof call.file_path === "string" && call.file_path.trim()) {
        touchedFiles.add(call.file_path.trim());
      }
    }
    if (out?.isError && !["AskUserQuestion", "ExitPlanMode"].includes(call.tool)) {
      const detail =
        call.tool === "Bash" && typeof call.command === "string"
          ? `Bash(${redactSecrets(call.command).slice(0, 80)})`
          : call.tool;
      const errText = typeof out.text === "string" ? out.text : typeof out.result === "string" ? out.result : "failed";
      const summary = `${detail}: ${redactSecrets(errText).replace(/\s+/g, " ").slice(0, 140)}`;
      failedCalls = [...failedCalls, summary].slice(-20);
    }
    return r;
  });

  on("turn.complete", async ($, e, next) => {
    const r = await next(e);
    if (e.agentId || !active) return r;
    working = false;
    settling = false;
    if (e.isAborted) return r;
    turnsSinceReset++;
    // Always evaluate outside turn.complete: hook ordering between mods is undefined, and
    // $.command.run rejects inside a hook the turn is waiting on.
    evaluateSettled($);
    return r;
  });
};
