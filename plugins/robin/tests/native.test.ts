import { test, expect } from "claude-code/testing";
import type { On } from "claude-code";

const viewport = { columns: 100, rows: 40, isFullscreen: true };
const BODY = "He corregido la página.";
// The engine's own drawing of a message: its text.
const engine = (on: On) =>
  on("ui.render", ($, e) => $.ui.resolve(e).Text({ children: e.component === "AssistantMessage" ? `MD:${e.props.text}` : "other" }));
const message = (text: string, extra: object = {}) =>
  ({ plugin: "robin", surface: "terminal", component: "AssistantMessage", requestId: `m-${JSON.stringify(extra)}-${text.length}`, viewport, props: { text, isFirstOfReply: true, onScreen: null, ...extra } }) as never;

for (const [name, close] of [["plain", "ROBIN: Hecho; mira [a.ts:3](file:///w/a.ts#L3)."], ["bold", "**ROBIN:** Hecho; mira [a.ts:3](file:///w/a.ts#L3)."], ["indented", "  ROBIN: Hecho; mira [a.ts:3](file:///w/a.ts#L3).\n\n"]] as const)
  test(`the ${name} closing line moves into the box, its link kept`, async ($, on) => {
    engine(on);
    const chat = await $.ui.mount(message(`${BODY}\n\n${close}`));
    expect(await chat.find({ type: "Box" })).toBeDefined();
    expect(await chat.find({ type: "Markdown", text: "Hecho; mira [a.ts:3](file:///w/a.ts#L3)." })).toBeDefined();
    expect(await chat.find({ text: `MD:${BODY}` })).toBeDefined();
    expect(await chat.find({ text: "ROBIN:" })).toBeUndefined();
  });

test("a piece that is only the line draws the box alone", async ($, on) => {
  engine(on);
  const chat = await $.ui.mount(message("ROBIN: Hecho."));
  expect(await chat.find({ type: "Box" })).toBeDefined();
  expect(await chat.find({ text: "MD:" })).toBeUndefined();
});

for (const [name, text, extra] of [
  ["no line", BODY, {}],
  ["a line that is not the last", `ROBIN: arriba\n\n${BODY}`, {}],
  ["a quoted line", "> ROBIN: citado", {}],
  ["a line inside a code block", "```\nROBIN: dentro\n```", {}],
  ["an indented code block", "    ROBIN: código", {}],
  ["a compaction summary", "ROBIN: Hecho.", { isSummary: true }],
] as const)
  test(`${name}: drawn as it came`, async ($, on) => {
    engine(on);
    const chat = await $.ui.mount(message(text, extra));
    expect(await chat.find({ type: "Box" })).toBeUndefined();
    expect(await chat.find({ text: `MD:${text}` })).toBeDefined();
  });

for (const [line, yours] of [
  ["Listo; te toca elegir el color.", true],
  ["Página publicada; falta que la revises.", true],
  ["Dime si la borro.", true],
  ["Plan listo; espero tu visto bueno.", true],
  ["Todo en verde; falta tu sí para fusionar.", true],
  ["Necesito que apruebes el plan.", true],
  ["¿Subo la PR?", true],
  ["Bloqueado; antes de seguir, confirma si borro la carpeta.", true],
  ["Commit creado; confirma la versión antes de subirlo.", true],
  ["El código sigue esperando a que apruebes el plan.", true],
  ["Lo siguiente: dime si publico.", true],
  ["Queda tu decisión sobre la fusión.", true],
  ["Luego tienes que reiniciar.", true],
  ["Falta que los revises en el móvil.", true],
  ["Necesito que me pases el fichero.", true],
  ["Pendiente de tu aprobación.", true],
  ["Tienes que reiniciar la app.", true],
  ["Quedan dos decisiones tuyas.", true],
  ["No hay nada roto, pero falta que reinicies.", true],
  ["Pruebas en verde; sigue pendiente tu decisión sobre el nombre.", true],
  ["Hecho y probado.", false],
  ["Falta que las pruebas pasen.", false],
  ["Respuesta directa; no hay nada pendiente de tu decisión.", false],
  ["Terminado; no queda ninguna decisión tuya.", false],
  ["No necesito tu respuesta y no te queda nada por hacer.", false],
  ["Siguen dos equipos en marcha y nada espera tu respuesta.", false],
  ["La copia sigue en marcha; no tienes que hacer nada, tu decisión llega con el plan.", false],
  ["Terminado; falta que las otras sesiones acaben.", false],
  ["Guardo el aviso «te toca a ti» y `dime`.", false],
  ["El lote sigue en marcha y no hace falta que hagas nada.", false],
  ["Esperando a que los agentes terminen.", false],
  ["Falta que las sesiones del fondo acaben.", false],
  ["El colega confirma los valores propuestos.", false],
  ['El botón dice "te toca a ti".', false],
  ["Primero la copia; después te toca probarla.", false],
] as const)
  test(`the box ${yours ? "asks for the person" : "stays quiet"}: ${line}`, async ($, on) => {
    engine(on);
    const drawn = JSON.stringify(await (await $.ui.mount(message(`ROBIN: ${line}`))).find({ type: "Box" }));
    expect(drawn.includes("ROBIN · TE TOCA A TI")).toBe(yours);
    expect(drawn.includes('"borderColor":"warning"')).toBe(yours);
    expect(drawn.includes("success")).toBe(false);
  });

const answer = (text: string, extra: object = {}) =>
  ({ answer: text, durationMs: 1, isAborted: false, turnId: "t1", reason: "answer", ...extra }) as never;

test("a missing line is logged in the chat and told to Claude once, in the same session", async ($, on) => {
  let id = "s1";
  const sent: string[] = [];
  const logged: string[] = [];
  on("ui.log", (_, e) => {
    logged.push(JSON.stringify(e));
    return { value: undefined } as never;
  });
  on("session.id", () => ({ value: id }));
  on("turn.complete", (_, e) => ({ text: e.answer }));
  on("prompt.submit", (_, e) => {
    sent.push((e.context ?? []).join(" "));
    return { text: e.text };
  });
  const prompt = () => $.prompt.submit({ text: "sigue", origin: { kind: "composer" } } as never);
  await $.turn.complete(answer(BODY));
  await prompt();
  await prompt();
  await $.turn.complete(answer(`${BODY}\nROBIN: Hecho.`));
  await prompt();
  await $.turn.complete(answer("   ROBIN: tres espacios valen."));
  await prompt();
  await $.turn.complete(answer("    ROBIN: cuatro son código"));
  await prompt();
  await $.turn.complete(answer("No response requested."));
  for (const extra of [{ agentId: "a1" }, { isAborted: true, reason: "aborted" }]) await $.turn.complete(answer(BODY, extra));
  await prompt();
  await $.turn.complete(answer(BODY));
  id = "s2";
  await prompt();
  expect(sent.map((c) => c.includes("ROBIN:"))).toEqual([true, false, false, false, true, false, false]);
  expect(logged.filter((l) => l.includes("Falta la línea ROBIN"))).toHaveLength(3);
});

test("an answer given while background work is out is an interim note, until the person writes again", async ($, on) => {
  let logged = 0;
  on("ui.log", () => {
    logged++;
    return { value: undefined } as never;
  });
  on("session.id", () => ({ value: "s1" }));
  on("turn.complete", (_, e) => ({ text: e.answer }));
  on("prompt.submit", (_, e) => ({ text: e.text }));
  on("tool.call", () => ({ result: "ok" }) as never);
  // The turn a prompt of this origin opens: its calls, then an answer without the line.
  const misses = async (kind: string, ...calls: object[]) => {
    const before = logged;
    await $.prompt.submit({ text: "sigue", origin: { kind } } as never);
    for (const call of calls) await $.tool.call(call as never);
    await $.turn.complete(answer(BODY));
    return logged - before;
  };
  expect(await misses("composer", { tool: "Agent", prompt: "x" })).toBe(0);
  expect(await misses("composer", { tool: "Bash", command: "x", run_in_background: true })).toBe(0);
  expect(await misses("task-notification")).toBe(0);
  expect(await misses("composer", { tool: "Bash", command: "x" }, { tool: "Agent", prompt: "x", agentId: "a1" })).toBe(1);
});

test("only the piece that opens the reply has the bullet's gutter to line up with", async ($, on) => {
  engine(on);
  const gutter = async (isFirstOfReply: boolean) => JSON.stringify(await (await $.ui.mount(message("ROBIN: Hecho.", { isFirstOfReply }))).find({ type: "Box" })).includes('"paddingLeft":2');
  expect(await gutter(true)).toBe(true);
  expect(await gutter(false)).toBe(false);
});

test("a note in English is told to Claude once per turn, with the next result, and logged", async ($, on) => {
  const ENGLISH = "The failure causes match and it is the same for all of the controls.";
  const SPANISH = "Los fallos coinciden y es el mismo para todos los controles de la lista.";
  const logged: string[] = [];
  let answer = "";
  let result: object = { result: "ok", context: ["de otro"] };
  on("clock.now", () => ({ value: Date.parse("2027-01-02T10:00:00Z") }));
  on("env.get", (_, e) => ({ value: e.name === "HOME" ? "/h" : undefined }) as never);
  on("session.id", () => ({ value: "s1" }) as never);
  on("process.run", (_, e) => {
    logged.push(JSON.stringify(e));
    return { value: { exitCode: 0, stdout: "", stderr: "" } } as never;
  });
  on("turn.step", async function* (_, e) {
    return { turnId: e.turnId, index: e.index, answer, toolUses: [], stopReason: "tool_use", usage: null } as never;
  });
  on("tool.call", () => result as never);
  // What the calls of a step hand back to Claude after one note.
  const told = async (turnId: string, text: string, extra: object = {}) => {
    answer = text;
    for await (const _ of $.turn.step({ turnId, index: 0, model: "m", messageCount: 1, ...extra } as never)) void _;
    const r = (await $.tool.call({ tool: "Read", file_path: "/a", ...extra } as never)) as { context?: string[] };
    return (r.context ?? []).filter((c) => c.includes("in English")).length;
  };
  expect(await told("t1", SPANISH)).toBe(0);
  expect(await told("t1", ENGLISH, { agentId: "a1" })).toBe(0);
  expect(await told("t1", ENGLISH)).toBe(1);
  expect(await told("t1", ENGLISH)).toBe(0);
  expect(await told("t2", "")).toBe(0); // the last note of the turn before does not count
  expect(await told("t2", "This is the end of it.")).toBe(0); // under 8 words
  expect(await told("t3", "Ejecuto `the test of the thing that is for the one with it`.")).toBe(0);
  result = { deny: "no" };
  expect(await told("t4", ENGLISH)).toBe(0);
  result = { result: "ok", context: ["de otro"] };
  expect(await told("t4", "")).toBe(1); // a refused call did not carry it, and a step with no words leaves the note standing
  expect(logged).toHaveLength(2);
  expect(logged[0]).toContain("/h/.claude/learned/hook-runs/");
  expect(logged[0]).toContain('\\"nudges\\":[\\"english\\"]');
});
