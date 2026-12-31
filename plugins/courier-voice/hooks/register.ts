import type { EngineInterface, Register } from "claude-code";
import { titlesOf, voiceOf } from "./core.ts";

const CALL_MS = 8_000;
const RETRY_MS = 30_000;

// Agents by id, as the title of their session.
const titles = new Map<string, string>();
// Ids a read answered or is about to, titled or not: none is asked for twice.
const asked = new Set<string>();
let reading = false;
let retryAt = 0;

// AOS_URL and AOS_AGENT_ID are set by Agentic OS for the terminals it runs; only a loopback
// origin is taken, as courier, hud and workboard do.
async function findAos($: EngineInterface) {
  const [url, id] = [await $.env.get("AOS_URL"), await $.env.get("AOS_AGENT_ID")];
  if (!url || !id) return undefined;
  try {
    const u = new URL(url);
    const loopback = ["127.0.0.1", "localhost", "agentic-os.localhost", "[::1]"].includes(u.hostname);
    if (u.protocol !== "http:" || !loopback || u.username || u.password || u.pathname !== "/" || u.search || u.hash) return undefined;
    return { origin: u.origin, id };
  } catch {
    return undefined;
  }
}

// One read at a time: it answers every sender asked for while it is open. After a failed one the
// next row drawn asks again, 30 s later at the soonest.
async function learnTitle($: EngineInterface, from: string) {
  asked.add(from);
  if (reading) return;
  reading = true;
  try {
    const now = await $.clock.now();
    if (now < retryAt) return asked.clear();
    const aos = await findAos($);
    if (!aos) return;
    // Without a day the log covers the last hours only. sv-SE writes a local date as YYYY-MM-DD.
    const day = new Date(now).toLocaleDateString("sv-SE");
    const response = await Promise.race([
      $.http.fetch(`${aos.origin}/api/coordination/log?day=${day}`, { headers: { origin: aos.origin, "x-aos-agent-id": aos.id } }),
      $.clock.sleep(CALL_MS).then(() => null),
    ]);
    if (!response?.ok) throw new Error("titles not read");
    for (const [id, title] of titlesOf(JSON.parse(response.text))) titles.set(id, title);
    $.ui.invalidate("ui.render");
  } catch {
    asked.clear();
    retryAt = (await $.clock.now()) + RETRY_MS;
  } finally {
    reading = false;
  }
}

export const register: Register = (on) => {
  // Claude Code runs none of a plugin's hooks on the rows that plugin submitted, so courier cannot
  // draw its own. The origin is the engine's stamp: text that imitates a message gets no box.
  on("ui.render", { component: "UserMessage" }, async ($, e, next) => {
    const { origin, text, isExpanded } = e.props;
    if (origin?.kind !== "plugin" || origin.name !== "courier") return next(e);
    const { title, first, body, from } = voiceOf(text, titles);
    // Never awaited: the box shows the id until the title lands and the chat redraws.
    if (from && !titles.has(from) && !asked.has(from)) void learnTitle($, from).catch(() => {});
    const { Box, Text, Markdown } = $.ui.resolve(e);
    const head = Text({ weight: "semibold", color: "permission", wrap: "truncate-end", children: title });
    // Expanded, the message is drawn as a reply is, so its links open on a click.
    const message = isExpanded ? Markdown({ text: body }) : Text({ maxLines: 3, children: first });
    return Box({ flexDirection: "column", borderStyle: "round", borderColor: "permission", paddingX: 1, children: [head, message] });
  });
};
