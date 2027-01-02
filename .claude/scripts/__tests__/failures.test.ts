import { describe, expect, it } from "bun:test";
import { asksIfDone, describeTurn, judgePrompt, parseLabels, parseTurns } from "../failures";

const user = (content: unknown, extra: object = {}) =>
  JSON.stringify({ type: "user", entrypoint: "cli", timestamp: "2027-01-01T10:00:00.000Z", message: { role: "user", content }, ...extra });
const plugin = (content: string) => user(content, { origin: { kind: "plugin" } });
let id = 0;
const assistant = (blocks: object[], model = "claude-opus-5-6") => JSON.stringify({ type: "assistant", message: { id: `m${++id}`, model, content: blocks } });
const text = (t: string) => ({ type: "text", text: t });
const tool = (name: string, input: object = {}) => ({ type: "tool_use", name, input });

describe("parseTurns", () => {
  it("records what the agent did and the user's next message", () => {
    const [first, second] = parseTurns([
      user("arregla el login"),
      assistant([tool("Skill", { skill: "ui-design" }), tool("Bash")]),
      user([{ type: "tool_result", is_error: true, content: "exit 1" }]),
      JSON.stringify({ type: "system", subtype: "compact_boundary" }),
      assistant([text("**Hecho.**")]),
      user("no funciona"),
    ]);
    expect(first).toMatchObject({ prompt: "arregla el login", next: "no funciona", answer: "**Hecho.**", answers: "user", tools: ["Skill", "Bash"], skills: ["ui-design"], errors: ["exit 1"], compactions: 1 });
    expect(second).toMatchObject({ prompt: "no funciona", answer: "" });
  });

  it("does not take a plugin's or another agent's message for the user's, and says the last answer was to it", () => {
    const turns = parseTurns([
      user("revisa el plan"),
      assistant([text("Plan revisado.")]),
      plugin("The courier plugin sent a message: [Agentic OS message 1 from abc] late review"),
      assistant([text("No cambia nada.")]),
      user('<pasted_content id="1">\n[Agentic OS message 2 from abc]\nhola\n</pasted_content>'),
      user("<command-name>/clear</command-name><command-args></command-args>"),
      user("¿has terminado?"),
    ]);
    expect(turns.map((t) => t.prompt)).toEqual(["revisa el plan", "¿has terminado?"]);
    expect(turns[0]).toMatchObject({ answer: "No cambia nada.", answers: "courier", next: "¿has terminado?" });
    expect(describeTurn(turns[0])).toContain("replying to courier and not to the user");
  });

  it("counts a Stop hook that made the agent answer again", () => {
    const stop = JSON.stringify({ type: "attachment", attachment: { type: "hook_additional_context", hookEvent: "Stop", content: ["[security-gate] …"] } });
    const [turn] = parseTurns([user("compara los tests"), assistant([text("Han mejorado.")]), stop, assistant([text("Falso positivo.")]), user("qué tal el resultado?")]);
    expect(turn).toMatchObject({ answer: "Falso positivo.", answers: "a Stop hook" });
  });

  it("returns nothing for a session with a model that is not Claude's, whatever came before, nor for a headless one", () => {
    expect(parseTurns([user("privado"), assistant([text("a")]), assistant([text("b")], "local"), user("sigue")])).toEqual([]);
    expect(parseTurns([user("encargo", { entrypoint: "sdk-cli" }), assistant([text("a")]), user("sigue")])).toEqual([]);
  });
});

it("asksIfDone reads the question with its typos, not a new request", () => {
  for (const next of ["Has terminado el trabjO?", "Hemos terminado que falta?", "esta temrinado?", "Falta algo mas por terminar?", "puedo crerrar?", "qué es lo que falta?", "dime lo que falta del menú", "les falta algo?", "has hecho todo o es que falta algo?"]) expect(asksIfDone(next)).toBe(true);
  for (const next of ["falta pulir el diseño", "haz una prueba", "no funciona", undefined]) expect(asksIfDone(next)).toBe(false);
  for (const next of ["ya he terminado la copia", "está flojo, o es que falta algún dato", "a los textos les falta algo de ritmo", "pule lo que falta del menú", "haz lo que falta", "avísame cuando esté terminado", "terminad de probarlo"]) expect(asksIfDone(next)).toBe(false);
});

describe("the judge", () => {
  const turn = parseTurns([user("a".repeat(2000)), assistant([text("secreto de la respuesta")]), user("b".repeat(900))])[0];

  it("sees the request and the start of the next message, not the answer", () => {
    const prompt = judgePrompt([turn]);
    expect(prompt).toContain(`${"a".repeat(1500)}…`);
    expect(prompt).toContain(`${"b".repeat(300)}…`);
    expect(prompt).not.toContain("b".repeat(301));
    expect(prompt).not.toContain("secreto de la respuesta");
  });

  it("leaves a turn without label when the reply is broken, unknown or out of range", () => {
    expect(parseLabels('ok {"labels":[{"i":0,"label":"corrige"},{"i":1,"label":"raro"},{"i":9,"label":"sigue"}]}', 3)).toEqual(["corrige", undefined, undefined]);
    expect(parseLabels("no puedo", 2)).toEqual([undefined, undefined]);
  });
});
