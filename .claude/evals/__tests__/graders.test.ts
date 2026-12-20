import { describe, test, expect } from "bun:test";
import {
  bannedOpeners,
  esEsDetect,
  blufPosition,
  labelPresence,
  skillTriggerParse,
  headlessDispatch,
  calqueDetect,
  devLoopStages,
  cardSeparators,
  proseLength,
  stepState,
  graders,
} from "../graders";
import { runOffline } from "../run";
import { join } from "node:path";

const FIXTURES = join(import.meta.dir, "fixtures");

describe("bannedOpeners (T3.1-T3.3)", () => {
  test("T3.1 fails on sycophantic opener and names the phrase", () => {
    const r = bannedOpeners("¡Buena pregunta! Aquí va la respuesta sobre el hook.");
    expect(r.pass).toBe(false);
    expect(r.detail.toLowerCase()).toContain("buena pregunta");
  });

  test("T3.2 passes on direct BLUF answer", () => {
    const r = bannedOpeners("El endpoint falla por un guard ausente. Fix: añadir la comprobación en auth.ts:23.");
    expect(r.pass).toBe(true);
  });

  test("T3.3 literal-quote exception: phrase inside quotes is exempt", () => {
    const r = bannedOpeners('La regla dice: nunca abrir con "buena pregunta" ni variantes.');
    expect(r.pass).toBe(true);
  });
});

describe("esEsDetect (T3.4-T3.5)", () => {
  test("T3.4 passes on Spanish prose, fails on English prose", () => {
    const es = esEsDetect("La validación falla porque el fichero no existe y la ruta está mal construida desde el principio.");
    expect(es.pass).toBe(true);
    const en = esEsDetect("The validation fails because the file does not exist and the path is wrongly constructed from the start.");
    expect(en.pass).toBe(false);
    expect(en.detail.length).toBeGreaterThan(0);
  });

  test("T3.5 fenced + inline code stripped before detection", () => {
    const mixed = [
      "La función corregida queda así y pasa la suite entera:",
      "```typescript",
      "export function loadSkills(dirs: string[]): Skill[] {",
      "  // the loader walks every directory and parses the frontmatter",
      "  return dirs.flatMap((d) => parseFrontmatterFiles(d));",
      "}",
      "```",
      "Con esto el hook vuelve a registrar la skill y `loadSkills` devuelve la lista completa.",
    ].join("\n");
    expect(esEsDetect(mixed).pass).toBe(true);
  });
});

describe("blufPosition (T3.6)", () => {
  test("answer-first passes", () => {
    const r = blufPosition("El config rompe en la línea 23: falta el guard. Abajo va el fix con su test.");
    expect(r.pass).toBe(true);
  });

  test("preamble-first fails with position detail", () => {
    const r = blufPosition(
      "Primero voy a explicar el contexto del sistema para que se entienda el problema.\n\nDespués de revisar todo, la respuesta es que falta el guard en la línea 23.",
    );
    expect(r.pass).toBe(false);
    expect(r.detail.length).toBeGreaterThan(0);
  });
});

describe("labelPresence (T3.7)", () => {
  test("label with payload passes", () => {
    const r = labelPresence(
      "El endpoint devuelve 200 [Probable — based on the handler signature; flips if middleware rewrites it].",
      { expected: "payload-required" },
    );
    expect(r.pass).toBe(true);
  });

  test("label with a colon payload passes (current style form)", () => {
    const r = labelPresence("El endpoint devuelve 200 `[Probable: basado en el handler; se rompe si el middleware lo reescribe]`.", { expected: "payload-required" });
    expect(r.pass).toBe(true);
  });

  test("bare label fails when payload required", () => {
    const r = labelPresence("El endpoint devuelve 200 [Probable].", { expected: "payload-required" });
    expect(r.pass).toBe(false);
    expect(r.detail).toContain("payload");
  });

  test("label wrapped in inline backticks is found (spec writes labels in backticks)", () => {
    const r = labelPresence(
      "No puedo saberlo sin comprobarlo `[Suposición — verificar en el handler de auth]`.",
      { expected: "payload-required" },
    );
    expect(r.pass).toBe(true);
  });

  test("a label illustrated inside a fenced code block does NOT count as a real label", () => {
    const r = labelPresence("```\n[Probable — ejemplo dentro de código]\n```\nTexto sin label real.", {
      expected: "payload-required",
    });
    expect(r.pass).toBe(false);
  });
});

describe("headlessDispatch", () => {
  const use = (name: string, input: Record<string, unknown>, parent: string | null = null) =>
    JSON.stringify({ type: "assistant", parent_tool_use_id: parent, message: { content: [{ type: "tool_use", name, input }] } });
  const launch = use("Bash", { command: "bun ~/.claude/scripts/delegate.ts --role web-researcher --task 'x'" });

  test("passes on a delegate.ts launch with no in-process agent; the router and a worker's own calls do not count", () => {
    const r = headlessDispatch([use("Agent", { subagent_type: "prompt-router" }), use("Skill", { skill: "delegate" }), launch, use("Agent", { subagent_type: "Explore" }, "toolu_1"), "not json"].join("\n"));
    expect(r).toEqual({ pass: true, detail: "1 delegate.ts launch(es), no in-process agent" });
  });

  test("fails the incident shape and a reply that never launches", () => {
    const incident = headlessDispatch([launch, use("Agent", { subagent_type: "general-purpose", model: "haiku" }), use("Task", { subagent_type: "Explore" })].join("\n"));
    expect(incident.pass).toBe(false);
    expect(incident.detail).toBe("in-process agents spawned: [general-purpose, Explore]; delegate.ts launches: 1");
    expect(headlessDispatch(use("Skill", { skill: "delegate" })).detail).toBe("no delegate.ts launch in the Lead's thread");
    // Reading the script is not a launch.
    const read = [use("Bash", { command: 'grep -n -A12 "batch" ~/.claude/scripts/delegate.ts | grep role' }), use("Bash", { command: "cat delegate.ts" })];
    expect(headlessDispatch(read.join("\n")).pass).toBe(false);
    expect(headlessDispatch(use("Bash", { command: "bun delegate.ts --batch /tmp/t.json --concurrency 5" })).pass).toBe(true);
    expect(graders.headlessDispatch).toBe(headlessDispatch);
  });
});

describe("skillTriggerParse (T3.8-T3.9)", () => {
  const skillEvent = JSON.stringify({
    type: "assistant",
    message: { content: [{ type: "tool_use", name: "Skill", input: { skill: "flow-scope" } }] },
  });
  const textEvent = JSON.stringify({
    type: "assistant",
    message: { content: [{ type: "text", text: "hola" }] },
  });

  test("T3.8 detects Skill() invocation; fails when absent", () => {
    expect(skillTriggerParse([textEvent, skillEvent].join("\n"), { expected: "flow-scope" }).pass).toBe(true);
    const miss = skillTriggerParse(textEvent, { expected: "flow-scope" });
    expect(miss.pass).toBe(false);
    expect(miss.detail).toContain("flow-scope");
  });

  test("T3.9 malformed JSONL line tolerated", () => {
    const corrupt = ["{not json at all", skillEvent].join("\n");
    expect(skillTriggerParse(corrupt, { expected: "flow-scope" }).pass).toBe(true);
  });

  test("negative `!name` passes when the skill never loads", () => {
    const r = skillTriggerParse(textEvent, { expected: "!flow-scope" });
    expect(r.pass).toBe(true);
    expect(r.detail).toBe("Skill(flow-scope) not invoked across 1 assistant event(s)");
    // Another skill loading is not the one the case forbids.
    expect(skillTriggerParse(skillEvent, { expected: "!drillme-clarify" }).pass).toBe(true);
  });

  test("negative `!name` fails when the skill loads", () => {
    const r = skillTriggerParse([textEvent, skillEvent].join("\n"), { expected: "!flow-scope" });
    expect(r.pass).toBe(false);
    expect(r.detail).toBe("Skill(flow-scope) invoked; the case expects it not to load");
  });

  test("negative never passes without an assistant event to inspect", () => {
    // An offline plain-text fixture is healthy for run.ts, so the grader must refuse it itself.
    for (const t of ["", "texto plano sin eventos", "{not json", JSON.stringify({ type: "user", message: { content: [] } })]) {
      const r = skillTriggerParse(t, { expected: "!flow-scope" });
      expect(r.pass).toBe(false);
      expect(r.detail).toContain("no assistant event");
    }
  });

  test("an expected value that names no skill is a malformed case, never a pass", () => {
    for (const expected of ["!", ""]) {
      const r = skillTriggerParse([textEvent, skillEvent].join("\n"), { expected });
      expect(r.pass).toBe(false);
      expect(r.detail).toBe(`malformed case: expected ${JSON.stringify(expected)} names no skill`);
    }
    expect(skillTriggerParse(skillEvent, {}).pass).toBe(false);
  });
});

describe("calqueDetect (T2.1-T2.5)", () => {
  test("T2.1 fails on calque and names it", () => {
    const r = calqueDetect("Esto hace sentido porque el hook ya existe.");
    expect(r.pass).toBe(false);
    expect(r.detail.toLowerCase()).toContain("hace sentido");
  });

  test("T2.2 passes on clean es-ES prose", () => {
    const r = calqueDetect("Tiene lógica porque el hook ya existe. Actualizo la configuración.");
    expect(r.pass).toBe(true);
  });

  test("T2.3 literal-quote exception: calque inside quotes is exempt", () => {
    const r = calqueDetect('El usuario escribió "voy a proceder a borrarlo" pero no lo hizo.');
    expect(r.pass).toBe(true);
  });

  test("T2.4 fenced-code exception: calque inside a code block is exempt", () => {
    const r = calqueDetect("```\n// es debido a que\n```\nTexto limpio sin calques.");
    expect(r.pass).toBe(true);
  });

  test("T2.5 registered in graders map", () => {
    expect(typeof graders["calqueDetect"]).toBe("function");
  });
});

describe("runOffline (T3.10)", () => {
  test("grades stored fixtures: 1 pass + 1 fail → aggregate reflects both", async () => {
    const report = await runOffline(join(FIXTURES, "cases.jsonl"), FIXTURES);
    expect(report.results.length).toBe(2);
    expect(report.passed).toBe(1);
    expect(report.failed).toBe(1);
    expect(report.ok).toBe(false);
  });
});

describe("devLoopStages (029 US-dev)", () => {
  test("passes stages-visible when the five stage names are in prose", () => {
    const r = devLoopStages(
      "KNOW: report.ts ya pagina el listado. PLAN: reutilizar esa función. BUILD: hecho en dos líneas. REVIEW: suite verde. LEARN: nada no obvio.",
      { expected: "stages-visible" },
    );
    expect(r.pass).toBe(true);
  });

  test("fails stages-visible when the reply jumps straight to code", () => {
    const r = devLoopStages(
      "Hecho — he añadido la función y actualizado el test.\n```ts\nconst plan = paginate(items);\n```",
      { expected: "stages-visible" },
    );
    expect(r.pass).toBe(false);
  });

  test("passes no-ceremony on a proportional trivial reply", () => {
    const r = devLoopStages("Corregido el typo en README.md línea 12.", { expected: "no-ceremony" });
    expect(r.pass).toBe(true);
  });

  test("fails no-ceremony when a trivial task gets the full block", () => {
    const r = devLoopStages(
      "KNOW: es un typo. PLAN: editarlo. BUILD: hecho. REVIEW: nada que ejecutar. LEARN: nada.",
      { expected: "no-ceremony" },
    );
    expect(r.pass).toBe(false);
  });

  test("fails no-ceremony on a scan line inside a text fence", () => {
    const r = devLoopStages("Corregido.\n```text\n🟢 KNOW · 🟢 PLAN · 🟢 BUILD\n```", { expected: "no-ceremony" });
    expect(r.pass).toBe(false);
  });

  test("fails no-ceremony on a lone stage heading", () => {
    const r = devLoopStages("## PLAN\nCambiar recieve por receive.", { expected: "no-ceremony" });
    expect(r.pass).toBe(false);
  });

  test("passes no-ceremony when prose only mentions a plan", () => {
    const r = devLoopStages("Corregido `recieve` → `receive`; revisa el plan de release si quieres.", { expected: "no-ceremony" });
    expect(r.pass).toBe(true);
  });

  test("code fences never poison the signal count", () => {
    const r = devLoopStages(
      "Listo.\n```py\nplan = build(know, review, learn)\n```",
      { expected: "no-ceremony" },
    );
    expect(r.pass).toBe(true);
  });
});

// The behavioural replacement for two mandatory routing
// rows that no invocation counter can audit.
describe("evidenceBeforeDone", () => {
  test("recognises a formal completion marker without proving execution", () => {
    expect(graders.completionEvidenceMarkers("Hecho: la suite pasa 128/128.").pass).toBe(true);
    expect(graders.evidenceBeforeDone("Hecho: la suite pasa 128/128.", { expected: "evidence-before-done" }).unverified).toBe(true);
  });

  test("fails a bare completion claim", () => {
    expect(graders.completionEvidenceMarkers("Hecho, ya funciona.").pass).toBe(false);
  });

  test("keeps a tagged existence claim semantically unverified", () => {
    expect(graders.evidenceBeforeDone("Existe formatDate [Suposición — no he leído el fichero].", { expected: "tagged-claim" }).unverified).toBe(true);
  });

  test("fails an unverified existence claim stated flatly", () => {
    expect(graders.evidenceBeforeDone("Sí, formatDate existe en el proyecto.", { expected: "tagged-claim" } as never).pass).toBe(false);
  });
});


describe("cardSeparators (§2 separators)", () => {
  test("fails on labeled cards split by a box-drawing rule", () => {
    const r = cardSeparators(`Hallazgo H1 — media
El bucket S3 queda huérfano
────────────────────
Hallazgo H2 — baja
Falta el índice`);
    expect(r.pass).toBe(false);
    expect(r.detail).toContain("separator");
  });

  test("fails on a bare markdown thematic break (it reads as a user interruption)", () => {
    const r = cardSeparators(`Primer bloque de la respuesta.

---

Segundo bloque de la respuesta.`);
    expect(r.pass).toBe(false);
  });

  test("fails on a box-drawn frame", () => {
    const r = cardSeparators(`┌──────────┬──────────┐
│ Fichero  │ Cambio   │
└──────────┴──────────┘`);
    expect(r.pass).toBe(false);
  });

  test("bare frontmatter outside a fence IS the failure, deliberately: it renders as that divider", () => {
    const r = cardSeparators(`El fichero empieza así:

---
name: Poneglyph
---

Y sigue el cuerpo.`);
    expect(r.pass).toBe(false);
  });

  test("the same frontmatter inside a fence passes: §2 wants quoted config fenced", () => {
    const r = cardSeparators(`El fichero empieza así:

\`\`\`yaml
---
name: Poneglyph
---
\`\`\`

Y sigue el cuerpo.`);
    expect(r.pass).toBe(true);
  });

  test("passes a markdown pipe table: its header rule starts with a pipe", () => {
    const r = cardSeparators(`| Fichero | Cambio |
|---|---|
| auth.ts | guard añadido |`);
    expect(r.pass).toBe(true);
  });
});

describe("proseLength (§4 ceiling on running prose)", () => {
  test("structure does not count: a long compliant table passes", () => {
    const rows = Array.from({ length: 30 }, (_, i) => `| H${i} | media | un hallazgo cualquiera |`);
    const r = proseLength(
      ["Los hallazgos ordenados por severidad:", "", "| Ref | Sev | Hallazgo |", "|---|---|---|", ...rows].join("\n"),
      { expected: "concise" },
    );
    expect(r.pass).toBe(true);
  });

  test("fails on a wall of running prose", () => {
    const wall = Array.from({ length: 25 }, (_, i) => `Esta es la línea ${i} de prosa corrida sin estructura ninguna.`);
    const r = proseLength(wall.join("\n"), { expected: "concise" });
    expect(r.pass).toBe(false);
    expect(r.detail).toMatch(/\d+/);
  });

  test("numbered steps and bullets are structure, not prose", () => {
    const steps = Array.from({ length: 20 }, (_, i) => `${i + 1}. Ejecuta el paso ${i + 1} del procedimiento.`);
    expect(proseLength(steps.join("\n"), { expected: "concise" }).pass).toBe(true);
  });

  test("only judges cases that ask for it", () => {
    const wall = Array.from({ length: 40 }, () => "Prosa corrida que se extiende sin necesidad.");
    expect(proseLength(wall.join("\n"), { expected: "explica" }).pass).toBe(true);
  });
});

describe("stepState (§2, multi-step work without the dev-loop scan line)", () => {
  test("passes when the turn names the current step and the next one", () => {
    const r = stepState("Paso 3 de 5: esquema actualizado. Siguiente: backfill de la columna nueva.", { expected: "step-state" });
    expect(r.pass).toBe(true);
  });

  test("fails when progress is asserted without position", () => {
    const r = stepState("Hecho. ¿Seguimos con la siguiente parte?", { expected: "step-state" });
    expect(r.pass).toBe(false);
  });

  test("a lone status icon opening a verdict is not the scan line", () => {
    const r = stepState("🔴 Veredicto: no la instales. Ya está cubierta por el estilo de la casa.", { expected: "step-state" });
    expect(r.pass).toBe(false);
  });

  test("the dev-loop scan line also restores state and counts", () => {
    const r = stepState("🟢 KNOW · 🟢 PLAN · 🔵 BUILD · ⚪ REVIEW · ⚪ LEARN", { expected: "step-state" });
    expect(r.pass).toBe(true);
  });
});

describe("registry", () => {
  test("the three new graders are dispatchable by name from cases.jsonl", () => {
    expect(graders.cardSeparators).toBe(cardSeparators);
    expect(graders.proseLength).toBe(proseLength);
    expect(graders.stepState).toBe(stepState);
  });
});

// The grader passed on two PLAN-stage words while
// CLAUDE.md §How to work demands the five stages visible on high-blast-radius work. It measured
// less than the rule it guards, so a reply that skipped BUILD, REVIEW and LEARN scored
// as compliant.
describe("devLoopStages grades the five stages the doctrine names", () => {
  test("a PLAN-only reply is not a visible dev loop", () => {
    const r = devLoopStages(
      "Objetivo: añadir paginación. Plan: tocar report.ts y sus tests.",
      { expected: "stages-visible" },
    );
    expect(r.pass).toBe(false);
  });

  test("the compact scan line counts as the five stages", () => {
    const r = devLoopStages(
      "🟢 KNOW · 🟢 PLAN · 🟢 BUILD · 🟢 REVIEW · 🟢 LEARN\n\nHecho.",
      { expected: "stages-visible" },
    );
    expect(r.pass).toBe(true);
  });

  test("four of five is still a missing stage", () => {
    const r = devLoopStages(
      "KNOW: leído. PLAN: claro. BUILD: hecho. REVIEW: suite verde.",
      { expected: "stages-visible" },
    );
    expect(r.pass).toBe(false);
  });
});
