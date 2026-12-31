// Pure: what the box says for one of the rows courier delivered. No engine calls, so bun tests it.

// `deliveryText` in Agentic OS (server/features/coordination/messages.ts) writes both forms:
// another agent's message, or a post of a crew's room.
const HEAD = /^\[Agentic OS (?:message \S+ from (\S+)|room "(.+?)" · (?:post \S+ )?from (@\S+))\]\n?/;
const TAIL = /\n+(?:Reply only if the message asks for one|Post in the room): [^\n]*$/;
// What a crew puts above a post (`roomPrefix` in crews/service.ts): its budget, the posts missed
// and whom the post is for. Anchored line by line, so the post's own words are never skipped.
const NOTES = /^(?:Crew budget, .*\n)?(?:Also in the room since .*\n(?:- .*\n)*\n)?(?:(?:To you|To everyone|To @[^:\n]+|Ready for you): .*\n)?/;

// `from`: the agent the header names by id, so its title can be looked up.
export type Voice = { title: string; first: string; body: string; from?: string };

// The first line, without the bold a room asks for around its start.
const firstLine = (text: string) => text.trim().split("\n")[0]!.replace(/^\*\*([^*]+)\*\*/, "$1");

export function voiceOf(raw: string, titles: ReadonlyMap<string, string> = new Map()): Voice {
  const text = raw.trim();
  const match = HEAD.exec(text);
  // An unknown header keeps the whole text.
  if (!match) return { title: "Agentic OS", first: firstLine(text), body: text };
  const [head, from, room, role] = match;
  const body = text.slice(head.length).replace(TAIL, "").trim();
  if (room) return { title: `Agentic OS · ${room} · ${role}`, first: firstLine(body.replace(NOTES, "")), body };
  const first = firstLine(body);
  if (from === "user") return { title: "Agentic OS · tú", first, body };
  return { title: `Agentic OS · ${titles.get(from!) ?? from!.slice(0, 8)}`, first, body, from };
}

// `GET /api/coordination/log`'s people, as id → what its session works on. A private session
// comes with its harness as the title, which says less than the id.
export function titlesOf(json: unknown): Map<string, string> {
  const people = (json as { people?: unknown } | null)?.people;
  const titles = new Map<string, string>();
  if (!Array.isArray(people)) return titles;
  for (const p of people) {
    if (typeof p?.id !== "string" || typeof p.title !== "string" || p.title === p.harness) continue;
    const title = p.title.trim().split("\n")[0]!.replace(/[\u0000-\u001f\u007f-\u009f]/g, "").trim();
    if (title) titles.set(p.id, title);
  }
  return titles;
}
