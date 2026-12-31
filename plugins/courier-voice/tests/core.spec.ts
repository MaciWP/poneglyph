import { expect, test } from "bun:test";
import { titlesOf, voiceOf } from "../hooks/core.ts";

const ID = "90da386d-37a8-4e7a-a4b8-d040a6dad21e";
const ROOM = '[Agentic OS room "Sala "A"" · post 3c1e4ab9 from @reviewer]\n';
const POST = "**@lead: el plan aguanta.** Falta uno.\nTo you: answer it.\nDetalle.";
const HOW = "\n\nPost in the room: /x/aos room post --agent b --text-file <file>. Read the room: /x/aos room read --agent b.";

test("an agent's message: its short id, without the header or the reply line", () => {
  const text = `[Agentic OS message ceabc9f7 from ${ID}]\nInforme 2 recibido.\nSigue con la fase 3.\n\nReply only if the message asks for one: /x/aos message reply ceabc9f7 --agent b --text-file <file>. Use /x/aos help for coordination and file reservations.`;
  expect(voiceOf(text)).toEqual({ title: "Agentic OS · 90da386d", first: "Informe 2 recibido.", body: "Informe 2 recibido.\nSigue con la fase 3.", from: ID });
  expect(voiceOf(text, new Map([[ID, "Mod courier"]])).title).toBe("Agentic OS · Mod courier");
  const user = voiceOf(text.replace(ID, "user"));
  expect([user.title, user.from]).toEqual(["Agentic OS · tú", undefined]);
});

test("a room post: folded it starts at the post, expanded it keeps the crew's notes", () => {
  const before = "Crew budget, a challenge for all of you: $28.\nAlso in the room since your last turn, for your information (do not answer them):\n- 1a @lead: Aviso.\n\n";
  for (const audience of [
    "To you: answer it.",
    "To everyone: answer only if you add something of your own, in one post at most.",
    "To @lead, @dev: for your information; do not answer it.",
    "Ready for you: Q1. With no item in progress, take the first as the room says (`**Taking Q1.**`).",
  ])
    for (const notes of [`${before}${audience}\n`, `${audience}\n`])
      expect(voiceOf(ROOM + notes + POST + HOW)).toEqual({ title: 'Agentic OS · Sala "A" · @reviewer', first: "@lead: el plan aguanta. Falta uno.", body: notes + POST });
  // Without notes, a post that quotes one of them keeps its own first line.
  expect(voiceOf(ROOM + POST + HOW).first).toBe("@lead: el plan aguanta. Falta uno.");
});

test("an unknown header keeps the whole text, and asterisks that are not bold stay", () => {
  const text = "**/*/*.ts y 2 ** 3\nPost in the room: última línea.";
  expect(voiceOf(text)).toEqual({ title: "Agentic OS", first: "**/*/*.ts y 2 ** 3", body: text });
});

// courier writes a text of its own for a server that sends none; each mod installs alone, so the
// format is read from its source.
test("titles: one clean line per agent; a private session, an empty title or a broken answer gives none", () => {
  const people = [
    { id: "a", harness: "claude", title: " Mod \u001b[31mcourier\nsegunda línea" },
    { id: "b", harness: "claude", title: "claude" },
    { id: "c", harness: "agy", title: null },
    { id: "d", harness: "codex", title: " \n" },
    null,
  ];
  expect([...titlesOf({ people })]).toEqual([["a", "Mod [31mcourier"]]);
  for (const broken of [null, {}, { people: "x" }]) expect(titlesOf(broken).size).toBe(0);
});
