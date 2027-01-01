import type { EngineInterface, Register } from "claude-code";

// Every wait is also the heartbeat that keeps Agentic OS from pasting into this terminal, so the
// loop goes on while a delivery waits for the session to be idle.
const WAIT_MS = 25_000;
// The host's fetch takes no AbortSignal and caps a call at 30 s, so each call races a timer.
const WAIT_LIMIT_MS = 28_000;
const CALL_MS = 8_000;
const RETRY_MS = 5_000;
// After Esc the host drops every submit until the user writes, so a dropped message waits for the
// end of a turn. It also comes back by itself, for a drop that no turn follows.
const HELD_MS = 5 * 60_000;

// The reply to another agent's message covers the answer the user was waiting for, and he then asks
// whether it is finished. It stays on the message's last line, which courier-voice does not draw.
const FROM_AGENT = /^\[Agentic OS message \S+ from (?!user\])/;
const USER_FIRST =
  " The user reads only your last answer: open it with one sentence on how their own latest request stands, its result or what is still missing, then add only what in this message matters to them.";

type Message = { id: string; prompt: string };

let aos: { origin: string; id: string } | undefined;
let delivering = false;
let heldUntil = 0;

// Set by Agentic OS for the terminals it runs; only a loopback origin is taken.
async function findAos($: EngineInterface) {
  const [url, id] = [await $.env.get("AOS_URL"), await $.env.get("AOS_AGENT_ID")];
  if (!url || !id || !URL.canParse(url)) return undefined;
  const u = new URL(url);
  const loopback = ["127.0.0.1", "localhost", "agentic-os.localhost", "[::1]"].includes(u.hostname);
  return u.protocol === "http:" && loopback ? { origin: u.origin, id } : undefined;
}

async function call($: EngineInterface, path: string, body?: object, limitMs = CALL_MS) {
  if (!aos) throw new Error("no Agentic OS");
  const response = await Promise.race([
    $.http.fetch(`${aos.origin}/api/coordination/${path}`, {
      method: body ? "POST" : "GET",
      headers: { "content-type": "application/json", origin: aos.origin, "x-aos-agent-id": aos.id },
      body: body && JSON.stringify(body),
    }),
    $.clock.sleep(limitMs).then(() => null),
  ]);
  if (!response) throw new Error(`Agentic OS: ${path} timed out`);
  return response;
}

// Oldest first, one at a time: claim, start a turn, ack. A dropped submit goes back to the server.
// A claim left without an ack ends `uncertain` there and is never sent twice.
async function deliver($: EngineInterface) {
  delivering = true;
  heldUntil = 0;
  try {
    const inbox = await call($, "inbox");
    if (!inbox.ok) return;
    for (const m of JSON.parse(inbox.text).messages as Message[]) {
      const path = `messages/${encodeURIComponent(m.id)}`;
      const claim = await call($, `${path}/claim`, {});
      if (claim.status === 409) continue; // already taken
      if (!claim.ok) return; // going on would deliver the next one first
      const text = FROM_AGENT.test(m.prompt) ? m.prompt + USER_FIRST : m.prompt;
      const drop = await $.prompt.submit({ text }).then((r) => r?.drop, (error) => `submit failed: ${error}`);
      if (drop) {
        heldUntil = (await $.clock.now()) + HELD_MS;
        await call($, `${path}/release`, { reason: drop.slice(0, 500) });
        return;
      }
      await call($, `${path}/ack`, {}).catch(() => {});
    }
  } catch {
    // Agentic OS went away: the next wait that answers starts again.
  } finally {
    delivering = false;
  }
}

async function loop($: EngineInterface) {
  let revision = 0;
  for (;;) {
    try {
      const news = await call($, "wait", { after: revision, timeoutMs: WAIT_MS, heartbeat: true }, WAIT_LIMIT_MS);
      if (!news.ok) throw new Error(`Agentic OS: wait ${news.status}`);
      const answer = JSON.parse(news.text) as { revision: number; pending: number };
      revision = answer.revision;
      if (answer.pending && !delivering && (await $.clock.now()) >= heldUntil) void deliver($);
    } catch {
      await $.clock.sleep(RETRY_MS);
    }
  }
}

export const register: Register = (on) => {
  // One loop per process: /clear and /resume keep it. A nested `claude -p` inherits the terminal's
  // identity, so only an interactive session takes its messages.
  on("session.start", async ($, e, next) => {
    const r = await next(e);
    if (!aos && e.isInteractive && (aos = await findAos($))) void loop($);
    return r;
  });

  on("turn.complete", async ($, e, next) => {
    const r = await next(e);
    if (!e.agentId && heldUntil && !delivering) void deliver($);
    return r;
  });
};
