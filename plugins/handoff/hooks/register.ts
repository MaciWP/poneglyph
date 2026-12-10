import type { EngineInterface, Register } from "claude-code";
import {
  assembleHandoff,
  CLEAR_TIMEOUT_MS,
  COOLDOWN_MS,
  COOLDOWN_TURNS,
  effectiveContext,
  evaluateTriggers,
  formatTranscriptTail,
  handoffPaths,
  handoffWriterPrompt,
  isEnglishOptIn,
  isRealCompaction,
  MAX_ARCHIVE_FILES,
  MAX_AUTO_CHAIN,
  nextEnglishStreak,
  readConfig,
  redactSecrets,
  RESUME_BACKOFF_MS,
  resumePrompt,
  validateHandoffDoc,
  type HandoffConfig,
  type RobinSnapshot,
  type TriggerReason,
  type WorkboardSnapshot,
  type WorkboardTask,
} from "./core.ts";

// Copied from plugins/robin/hooks/register.ts:7 and plugins/workboard/hooks/register.ts:454:
// background tools and background shell tasks must finish before clearing the session.
const BACKGROUND = new Set(["Agent", "Task", "Monitor", "ScheduleWakeup", "Workflow"]);
const EDIT_TOOLS = new Set(["Edit", "Write", "MultiEdit", "NotebookEdit"]);
const LIVE_AGENT = new Set(["pending", "running", "waiting"]);
const STORE_KEY = "pendingResume";

type PendingResume = {
  path: string;
  fromSessionId: string;
  hasOpenWorkboard: boolean;
  workboard?: { ticket: string | null; tasks: WorkboardTask[] } | null;
  workboardRestored?: boolean;
  reasons: TriggerReason[];
  createdAt: number;
};

let active = false;
let sessionId = "";
let projectRoot = "";
let model: string | undefined;
let compactWindow: number | undefined;
let lastContext: { tokens?: number; percent?: number; window?: number } = {};
let effectiveContextPct: number | undefined;
let compactions = 0;
let englishStreak = 0;
let englishOptIn = false;
let lastRobinTurnId: string | null = null;
let lastRobinStatusTurnId: string | null = null;
let lastPlanSwitchSeq = 0;
let lastPlanCompletedSeq = 0;
let working = false;
let waiting = false;
let notified = false;
let turnsSinceReset = COOLDOWN_TURNS;
let cooldownUntilMs = 0;
let inFlight = false;
let autoClearBroken = false;
let consecutiveAutoHandoffs = 0;
let pendingReasons: TriggerReason[] = [];
let pendingResume: PendingResume | null = null;
let bannerPath: string | null = null;
let clearedSeq = 0;
let pendingClearFollow = false;
let draftToastShown = false;
const touchedFiles = new Set<string>();
let failedCalls: string[] = [];

function resetSessionState(now: number, armCooldown: boolean) {
  compactions = 0;
  lastContext = {};
  effectiveContextPct = undefined;
  englishStreak = 0;
  englishOptIn = false;
  lastRobinTurnId = null;
  lastRobinStatusTurnId = null;
  lastPlanSwitchSeq = 0;
  lastPlanCompletedSeq = 0;
  working = false;
  waiting = false;
  notified = false;
  pendingReasons = [];
  bannerPath = null;
  draftToastShown = false;
  touchedFiles.clear();
  failedCalls = [];
  if (armCooldown) {
    turnsSinceReset = 0;
    cooldownUntilMs = now + COOLDOWN_MS;
  } else {
    turnsSinceReset = COOLDOWN_TURNS;
  }
}

async function loadConfig($: EngineInterface): Promise<HandoffConfig> {
  const [compactLimit, preCompactPct, englishStreak, onPlanEnd, autoClear] = await Promise.all([
    $.env.get("HANDOFF_COMPACT_LIMIT"),
    $.env.get("HANDOFF_PRE_COMPACT_PCT"),
    $.env.get("HANDOFF_ENGLISH_STREAK"),
    $.env.get("HANDOFF_ON_PLAN_END"),
    $.env.get("HANDOFF_AUTO_CLEAR"),
  ]);
  const map: Record<string, string | undefined> = {
    HANDOFF_COMPACT_LIMIT: compactLimit,
    HANDOFF_PRE_COMPACT_PCT: preCompactPct,
    HANDOFF_ENGLISH_STREAK: englishStreak,
    HANDOFF_ON_PLAN_END: onPlanEnd,
    HANDOFF_AUTO_CLEAR: autoClear,
  };
  return readConfig((k) => map[k]);
}

async function appendLog($: EngineInterface, row: Record<string, unknown>) {
  const home = await $.env.get("HOME");
  const id = sessionId || (await $.session.id().catch(() => ""));
  if (!home || !id) return;
  const file = `${home}/.cache/poneglyph/handoff/${id}.jsonl`;
  const line = JSON.stringify({ at: new Date(await $.clock.now()).toISOString(), session: id, ...row });
  const ok = await $.process
    .run(["/bin/sh", "-c", 'umask 077 && mkdir -p "$(dirname "$1")" && cat >> "$1" && chmod 600 "$1"', "sh", file], { stdin: `${line}\n` })
    .then((r) => r.exitCode === 0, () => false);
  if (ok) return;
  const text = (await $.fs.exists(file).catch(() => false)) ? await $.fs.read(file).catch(() => "") : "";
  await $.fs.write(file, `${String(text ?? "")}${line}\n`).catch(() => {});
}

async function writePrivate($: EngineInterface, file: string, content: string): Promise<void> {
  const ok = await $.process
    .run(["/bin/sh", "-c", 'umask 077 && mkdir -p "$(dirname "$1")" && cat > "$1" && chmod 600 "$1"', "sh", file], { stdin: content })
    .then((r) => r.exitCode === 0, () => false);
  if (ok) return;
  // ponytail: POSIX mode 0600 fallback without shell; enforce Windows ACLs when handoff runs natively on Windows.
  await $.fs.write(file, content);
  await $.process.run(["chmod", "600", file]).catch(() => {});
}

async function pruneArchives($: EngineInterface, dir: string) {
  const entries = await $.fs.list(dir).catch(() => []);
  const archives = entries
    .filter((e) => e.kind === "file" && e.name.endsWith(".md") && e.name !== "handoff.md")
    .sort((a, b) => b.name.localeCompare(a.name));
  for (const old of archives.slice(MAX_ARCHIVE_FILES)) {
    await $.process.run(["rm", "-f", `${dir}/${old.name}`]).catch(() => {});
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

async function followSession($: EngineInterface) {
  const id = await $.session.id().catch(() => sessionId);
  if (!id || id === sessionId) return;
  sessionId = id;
  if (pendingClearFollow) {
    pendingClearFollow = false;
    return;
  }
  resetSessionState(await $.clock.now().catch(() => Date.now()), false);
}

async function readRobin($: EngineInterface, id: string): Promise<RobinSnapshot | null> {
  try {
    // @ts-expect-error robin's noun, spelled literally as the engine requires
    const s = (await $.robin.status({ sessionId: id })) as RobinSnapshot | undefined;
    return s && typeof s.sessionId === "string" ? s : null;
  } catch {
    return null;
  }
}

async function readWorkboard($: EngineInterface, id: string): Promise<WorkboardSnapshot | null> {
  try {
    // @ts-expect-error workboard's noun, spelled literally as the engine requires
    const p = (await $.workboard.plan({ sessionId: id })) as WorkboardSnapshot | undefined;
    return p && typeof p.sessionId === "string" ? p : null;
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

async function readGitMeta($: EngineInterface, root: string) {
  const run = async (args: string[]) =>
    $.process
      .run(["git", "-C", root, ...args], { timeoutMs: 5000 })
      .then((r) => (r.exitCode === 0 ? r.stdout.trim() : ""), () => "");
  const [branch, head, status] = await Promise.all([
    run(["rev-parse", "--abbrev-ref", "HEAD"]),
    run(["rev-parse", "--short", "HEAD"]),
    run(["status", "--short"]),
  ]);
  return { branch: branch || "unknown", head: head || "unknown", status };
}

async function generateSemanticSections($: EngineInterface, prompt: string): Promise<{ text: string; via: "fork" | "opus-fallback" } | null> {
  try {
    const forked = await $.model.fork({ prompt });
    if (forked.isAnswered && forked.text.trim()) return { text: forked.text, via: "fork" };
  } catch {
    // Fall through to opus low-effort fallback.
  }
  try {
    const msgs = await $.session.messages().catch(() => []);
    const tail = Array.isArray(msgs) ? formatTranscriptTail(msgs) : "";
    const completed = await $.model.complete({
      model: "opus",
      effort: "low",
      maxTokens: 2500,
      timeoutMs: 30_000,
      system:
        "You write concise, factual session handoff documents in Markdown. Never include secrets, tokens, API keys, passwords, cookies, private keys, or .env values.",
      prompt: tail ? `${prompt}\n\nRecent transcript:\n${tail}` : prompt,
    });
    if (completed.isAnswered && completed.text.trim()) return { text: completed.text, via: "opus-fallback" };
  } catch {
    // Both paths failed.
  }
  return null;
}

async function enterFallbackBanner($: EngineInterface, filePath: string, note: string) {
  bannerPath = filePath;
  $.ui.invalidate("ui.render");
  const draft = (await $.prompt.read().catch(() => ({ text: "", cursor: 0 }))).text;
  if (!draft.trim()) {
    await $.prompt.fill({ text: "/clear", mode: "replace" }).catch(() => {});
  }
  const message = `${note} (${filePath}). Ejecuta /clear para reiniciar y retomar.`;
  try {
    $.ui.toast(message);
  } catch {
    // no UI
  }
  await $.ui.notify(message, { title: "Handoff" }).catch(() => {});
}

async function resumeAfterClear($: EngineInterface, attempt: number) {
  let pr = pendingResume;
  if (!pr) {
    const stored = (await $.store.get(STORE_KEY).catch(() => undefined)) as PendingResume | undefined;
    if (stored && typeof stored.path === "string") pr = stored;
  }
  if (!pr) return;

  if (pr.workboard && pr.workboard.tasks.length > 0 && !pr.workboardRestored) {
    const newId = await $.session.id().catch(() => "");
    if (newId && newId !== pr.fromSessionId) {
      pr.workboardRestored = await restoreWorkboard($, newId, pr.workboard.ticket, pr.workboard.tasks);
    }
  }

  let dropReason = "";
  try {
    const res = await $.prompt.submit({ text: resumePrompt(pr.path, pr.hasOpenWorkboard, Boolean(pr.workboardRestored)) });
    dropReason = res?.drop ?? "";
  } catch (err) {
    dropReason = String((err as Error)?.message ?? err);
  }

  if (!dropReason) {
    const restored = Boolean(pr.workboardRestored);
    pendingResume = null;
    await $.store.delete(STORE_KEY).catch(() => {});
    await appendLog($, { ev: "resumed", attempt, path: pr.path, workboardRestored: restored });
    return;
  }

  if (attempt < RESUME_BACKOFF_MS.length) {
    const waitMs = RESUME_BACKOFF_MS[attempt]!;
    await appendLog($, { ev: "resume-retry", attempt, waitMs, reason: dropReason.slice(0, 200) });
    $.clock.after(waitMs, () => {
      void resumeAfterClear($, attempt + 1);
    });
    return;
  }

  const filePath = pr.path;
  pendingResume = null;
  await $.store.delete(STORE_KEY).catch(() => {});
  await appendLog($, { ev: "resume-failed", path: filePath, reason: dropReason.slice(0, 200) });
  const msg = `Handoff no pudo retomar automáticamente. Lee y continúa desde: ${filePath}`;
  try {
    $.ui.toast(msg);
  } catch {
    // no UI
  }
  await $.ui.notify(msg, { title: "Handoff" }).catch(() => {});
}

async function executeHandoff(
  $: EngineInterface,
  reasons: TriggerReason[],
  workboard: WorkboardSnapshot | null,
  config: HandoffConfig,
) {
  inFlight = true;
  const startedAt = await $.clock.now();
  const fromId = sessionId || (await $.session.id().catch(() => "session"));
  try {
    const home = (await $.env.get("HOME")) || (await $.env.get("USERPROFILE")) || "";
    if (!home) {
      await appendLog($, { ev: "abort", why: "missing HOME", reasons });
      return;
    }
    const root = (await $.session.root().catch(() => projectRoot)) || projectRoot || (await $.session.cwd().catch(() => "."));
    projectRoot = root;
    const iso = new Date(startedAt).toISOString();
    const paths = handoffPaths(home, root, iso, fromId);
    const git = await readGitMeta($, root);
    const writerPrompt = handoffWriterPrompt(failedCalls);
    const generated = await generateSemanticSections($, writerPrompt);
    if (!generated) {
      await appendLog($, { ev: "abort", why: "writer-failed", reasons });
      try {
        $.ui.toast("Handoff abortado: no se pudo generar el documento; la sesión sigue activa.");
      } catch {
        // no UI
      }
      return;
    }

    const doc = assembleHandoff(
      { created: iso, session: fromId, reasons, project: root, branch: git.branch, head: git.head },
      generated.text,
      [...touchedFiles],
      git.status,
      workboard,
    );
    const check = validateHandoffDoc(doc);
    if (!check.ok) {
      await appendLog($, { ev: "abort", why: `invalid-doc:${check.missing.join(",")}`, via: generated.via, reasons });
      try {
        $.ui.toast("Handoff abortado: documento incompleto; la sesión sigue activa.");
      } catch {
        // no UI
      }
      return;
    }

    await writePrivate($, paths.latest, doc);
    await writePrivate($, paths.archive, doc).catch(() => {});
    await pruneArchives($, paths.dir).catch(() => {});

    const exists = await $.fs.exists(paths.latest).catch(() => false);
    if (!exists) {
      await appendLog($, { ev: "abort", why: "file-not-verified", path: paths.latest, reasons });
      return;
    }

    pendingResume = {
      path: paths.latest,
      fromSessionId: fromId,
      hasOpenWorkboard: (workboard?.open ?? 0) > 0,
      workboard:
        workboard && workboard.open > 0 && workboard.tasks.length > 0
          ? { ticket: workboard.ticket, tasks: workboard.tasks }
          : null,
      reasons,
      createdAt: startedAt,
    };
    await $.store.set(STORE_KEY, pendingResume).catch(() => {});

    const chainCapped = consecutiveAutoHandoffs >= MAX_AUTO_CHAIN;
    if (!config.autoClear || chainCapped || autoClearBroken) {
      const why = chainCapped ? "Handoff listo (límite de reinicios automáticos alcanzado)" : "Handoff listo";
      await appendLog($, {
        ev: "handoff",
        mode: "fallback",
        via: generated.via,
        reasons,
        path: paths.latest,
        chainCapped,
        autoClearBroken,
        ms: (await $.clock.now()) - startedAt,
      });
      await enterFallbackBanner($, paths.latest, why);
      return;
    }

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
      clearError = String((err as Error)?.message ?? err).slice(0, 200);
    }

    const afterId = await $.session.id().catch(() => fromId);
    const cleared = clearOutcome === "ok" && (clearedSeq > seqBefore || afterId !== fromId);
    if (!cleared) {
      autoClearBroken = true;
      await appendLog($, {
        ev: "handoff",
        mode: "fallback",
        via: generated.via,
        reasons,
        path: paths.latest,
        clearOutcome,
        clearError: clearError || undefined,
        autoClearBroken: true,
        ms: (await $.clock.now()) - startedAt,
      });
      await enterFallbackBanner($, paths.latest, "Handoff listo");
      return;
    }

    consecutiveAutoHandoffs++;
    await appendLog($, {
      ev: "handoff",
      mode: "auto-clear",
      via: generated.via,
      reasons,
      path: paths.latest,
      compactions,
      ms: (await $.clock.now()) - startedAt,
    });
  } finally {
    inFlight = false;
  }
}

async function isIdle($: EngineInterface): Promise<"idle" | "busy" | "draft"> {
  if (working || waiting) return "busy";
  const agents = await $.agent.list().catch(() => []);
  if (agents.some((a) => LIVE_AGENT.has(a.status))) return "busy";
  const draft = (await $.prompt.read().catch(() => ({ text: "", cursor: 0 }))).text;
  if (draft.trim().length > 0) return "draft";
  return "idle";
}

async function evaluateAfterTurn($: EngineInterface) {
  if (!active || inFlight) return;
  await followSession($);
  const config = await loadConfig($);
  const now = await $.clock.now();

  // Read Robin and Workboard inside $.clock.after so their turn.complete hooks have already settled.
  const robin = await readRobin($, sessionId);
  if (robin && robin.lastTurnId && robin.lastTurnId !== lastRobinStatusTurnId) {
    lastRobinStatusTurnId = robin.lastTurnId;
    englishStreak = nextEnglishStreak(englishStreak, robin, englishOptIn);
  }
  const workboard = await readWorkboard($, sessionId);

  const fresh = evaluateTriggers({
    sessionId,
    now,
    turnsSinceReset,
    cooldownUntilMs,
    config,
    compactions,
    effectiveContextPct,
    englishStreak,
    robin,
    lastRobinTurnId,
    workboard,
    lastPlanSwitchSeq,
    lastPlanCompletedSeq,
  });

  if (robin?.lost && robin.lastTurnId) lastRobinTurnId = robin.lastTurnId;
  if (workboard) {
    lastPlanSwitchSeq = Math.max(lastPlanSwitchSeq, workboard.planSwitchSeq);
    lastPlanCompletedSeq = Math.max(lastPlanCompletedSeq, workboard.planCompletedSeq);
  }

  for (const r of fresh) if (!pendingReasons.includes(r)) pendingReasons.push(r);
  if (!pendingReasons.length) return;

  const idle = await isIdle($);
  if (idle !== "idle") {
    if (idle === "draft" && !draftToastShown) {
      draftToastShown = true;
      try {
        $.ui.toast("Handoff pendiente: esperando a que termines tu borrador.");
      } catch {
        // no UI
      }
    }
    return;
  }

  draftToastShown = false;
  const reasons = [...pendingReasons];
  pendingReasons = [];
  await executeHandoff($, reasons, workboard, config);
}

async function activate($: EngineInterface, cwd: string) {
  if (active) return;
  active = true;
  projectRoot = (await $.session.root().catch(() => cwd)) || cwd;
  sessionId = await $.session.id().catch(() => "");
  model = await $.session.model().catch(() => undefined);
  await refreshCompactWindow($);
}

export const register: Register = (on) => {
  on("engine.create", async (_, e, next) => ({
    ...(await next(e)),
    handoff: {
      status: async () => ({ active, inFlight, compactions, autoClearBroken, pendingResumePath: pendingResume?.path ?? null }),
    },
  }));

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

  on("session.compact", async ($, e, next) => {
    const r = await next(e);
    if (!active) return r;
    if (isRealCompaction(e, r)) {
      compactions++;
      if (!working) {
        $.clock.after(50, () => {
          void evaluateAfterTurn($);
        });
      }
    }
    return r;
  });

  on("session.end", async ($, e, next) => {
    if (e.reason === "clear") {
      clearedSeq++;
      const now = await $.clock.now().catch(() => Date.now());
      resetSessionState(now, true);
      pendingClearFollow = true;
      inFlight = false;
      $.ui.invalidate("ui.render");
      if (pendingResume) {
        $.clock.after(150, () => {
          void resumeAfterClear($, 0);
        });
      }
    }
    return next(e);
  });

  on("prompt.submit", async (_, e, next) => {
    if (e.origin.kind === "composer" || e.origin.kind === "bridge") {
      consecutiveAutoHandoffs = 0;
      englishOptIn = isEnglishOptIn(e.text);
      draftToastShown = false;
    } else if (e.origin.kind === "task-notification") {
      if (working) waiting = true;
      else notified = true;
    }
    return next(e);
  });

  on("turn.start", async (_, e, next) => {
    if (!(e as { agentId?: string }).agentId) {
      working = true;
      waiting = notified;
      notified = false;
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
      run_in_background?: unknown;
      file_path?: unknown;
      command?: unknown;
    };
    const r = await next(e);
    if (!active || call.agentId) return r;
    const out = r as { deny?: unknown; isError?: unknown; result?: unknown; text?: unknown } | undefined;
    const bgId = (out?.result as { backgroundTaskId?: string } | undefined)?.backgroundTaskId;
    if (!out?.deny && !out?.isError && (BACKGROUND.has(call.tool) || call.run_in_background === true || !!bgId)) {
      waiting = true;
    }
    if (!out?.deny && !out?.isError && EDIT_TOOLS.has(call.tool) && typeof call.file_path === "string" && call.file_path.trim()) {
      touchedFiles.add(call.file_path.trim());
    }
    if (out?.isError && !["AskUserQuestion", "ExitPlanMode"].includes(call.tool)) {
      const detail =
        call.tool === "Bash" && typeof call.command === "string"
          ? `Bash(${call.command.slice(0, 80)})`
          : call.tool;
      const errText = typeof out.text === "string" ? out.text : typeof out.result === "string" ? out.result : "failed";
      const summary = redactSecrets(`${detail}: ${errText.replace(/\s+/g, " ").slice(0, 140)}`);
      failedCalls = [...failedCalls, summary].slice(-20);
    }
    return r;
  });

  on("turn.complete", async ($, e, next) => {
    const r = await next(e);
    if (e.agentId || !active) return r;
    working = false;
    if (e.isAborted) return r;
    turnsSinceReset++;
    await refreshCompactWindow($);
    // Always evaluate outside turn.complete: hook ordering between mods is undefined, and
    // $.command.run rejects inside a hook the turn is waiting on.
    $.clock.after(50, () => {
      void evaluateAfterTurn($);
    });
    return r;
  });

  on("ui.render", { component: "AbovePrompt" }, async ($, e, next) => {
    const theirs = await next(e);
    if (!active || !bannerPath || e.props.hasSurvey) return theirs;
    const { Box, Text, Button } = $.ui.resolve(e);
    const bar = Box({
      flexDirection: "row",
      columnGap: 1,
      children: [
        Text({
          color: "warning",
          wrap: "truncate-end",
          children: [`Handoff listo (${bannerPath}) · ejecuta /clear para reiniciar y retomar`],
        }),
        Button({
          key: "handoff-dismiss",
          label: "Descartar",
          hotkey: "x",
          onPress: () => {
            bannerPath = null;
            $.ui.invalidate("ui.render");
          },
        }),
      ],
    });
    return Box({ flexDirection: "column", children: [theirs, bar] });
  });
};
