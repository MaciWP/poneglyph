import { expect, test } from "bun:test";
import { cells, hasBlocks, parse, plain } from "../hooks/markdown.ts";

test("a reply without tables is left alone", () => {
  const md = "Hola.\n\n- uno\n- dos\n\n> una cita\n\n| no es tabla |";
  expect(hasBlocks(parse(md))).toBe(false);
  expect(parse(md)).toEqual([{ kind: "text", text: md }]);
});

test("a GFM table becomes rows of plain cells, with the text around it kept", () => {
  const md = "Antes:\n\n| Base | **Precio** |\n|:---|---:|\n| SQLite | `gratis` |\n| Postgres | a \\| b |\n\nDespués.";
  expect(parse(md)).toEqual([
    { kind: "text", text: "Antes:" },
    { kind: "table", head: ["Base", "Precio"], rows: [["SQLite", "gratis"], ["Postgres", "a | b"]] },
    { kind: "text", text: "Después." },
  ]);
  // A short row is padded; a header without a matching delimiter is not a table.
  expect(parse("| a | b |\n|---|---|\n| 1 |")[0]).toEqual({ kind: "table", head: ["a", "b"], rows: [["1", ""]] });
  expect(hasBlocks(parse("| a | b |\n|---|\n| 1 | 2 |"))).toBe(false);
  // A table still missing its first row (mid-stream) stays text.
  expect(hasBlocks(parse("| a | b |\n|---|---|"))).toBe(false);
});

test("a cell with a link keeps its markdown for the engine to draw; the others lose their marks", () => {
  const md = "| **Fuente** | [Docs](https://example.com) |\n|---|---|\n| **local** | **ver** <https://a.dev> |\n| `x` | https://b.dev/p |";
  expect(parse(md)).toEqual([
    {
      kind: "table",
      head: ["Fuente", "[Docs](https://example.com)"],
      rows: [
        ["local", "**ver** <https://a.dev>"],
        ["x", "https://b.dev/p"],
      ],
    },
  ]);
});

test("nothing inside a code fence is touched", () => {
  const md = "```ts\n| a | b |\n|---|---|\n| 1 | 2 |\n```";
  expect(parse(md)).toEqual([{ kind: "text", text: md }]);
  // An unclosed fence keeps everything after it as text.
  expect(hasBlocks(parse("~~~\n| a | b |\n|---|---|\n| 1 | 2 |"))).toBe(false);
});

test("cells and inline marks", () => {
  expect(cells("| a | b |")).toEqual(["a", "b"]);
  expect(cells("a|b")).toEqual(["a", "b"]);
  expect(plain("**negrita**, *cursiva*, `code` y 2 * 3 * 4")).toBe("negrita, cursiva, code y 2 * 3 * 4");
});

test("a table inside a list item or indented as a code block stays text", () => {
  for (const md of ["- [ ] Todo\n  | a | b |\n  |---|---|\n  | 1 | 2 |", "- | a | b |\n  |---|---|\n  | 1 | 2 |", "1. | a | b |\n|---|---|\n| 1 | 2 |", "    | a | b |\n    |---|---|\n    | 1 | 2 |"]) {
    expect(hasBlocks(parse(md))).toBe(false);
  }
});
