import { describe, test, expect } from "bun:test";
import { bannedOpeners, cardSeparators, esEsDetect } from "../graders";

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
