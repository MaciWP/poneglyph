import { expect, test } from "bun:test";
import { linkify, pathOf, pathsIn, shownText, takesLinks } from "../hooks/links.ts";
import { parse } from "../hooks/markdown.ts";

const known: Record<string, string> = {
  "src/a.ts": "/w/src/a.ts",
  "a.ts": "/w/src/a.ts",
  "__init__.py": "/w/my app (1)/__init__.py",
  "~/.claude/": "/home/me/.claude/",
};
const link = (s: string) => linkify(s, (p) => known[p]);

test("a known path becomes a file link, with its line, and loses its backticks", () => {
  expect(link("Mira `src/a.ts:46` y `a.ts`.")).toBe("Mira [src/a.ts:46](file:///w/src/a.ts#L46) y [a.ts](file:///w/src/a.ts).");
  expect(link("`a.ts:12:3` `a.ts:12-30`")).toBe("[a.ts:12:3](file:///w/src/a.ts#L12) [a.ts:12-30](file:///w/src/a.ts#L12)");
  expect(link("`~/.claude/`")).toBe("[\\~/.claude/](file:///home/me/.claude/)");
});

test("the address is encoded and the label escaped, so neither breaks the markdown", () => {
  expect(link("`__init__.py`")).toBe("[\\_\\_init\\_\\_.py](file:///w/my%20app%20%281%29/__init__.py)");
});

test("a URL in a code span becomes an autolink; a template does not", () => {
  expect(link("Abre `http://localhost:4317/x?a=1`")).toBe("Abre <http://localhost:4317/x?a=1>");
  for (const s of ["`https://${host}/x`", "`https://<host>/x`", "`curl https://a.com`", "`https://`"]) expect(link(s)).toBe(s);
});

test("unknown paths, commands and code stay as written", () => {
  for (const s of ["`origin/main`", "`bun test`", "`/clear`", "`x => a.ts`", "``a.ts``", "a.ts"]) expect(link(s)).toBe(s);
});

test("fences, indented code and links already made are left alone; list items are not", () => {
  const fenced = "```sh\ncat `a.ts`\n```";
  expect(link(fenced)).toBe(fenced);
  expect(link("~~~\n`a.ts`\n```\n`a.ts`\n~~~")).toBe("~~~\n`a.ts`\n```\n`a.ts`\n~~~");
  expect(link("Texto:\n\n    echo `a.ts`")).toBe("Texto:\n\n    echo `a.ts`");
  for (const s of ["[`a.ts`](https://e.com)", "[ver `a.ts` aquí](https://e.com)"]) expect(link(s)).toBe(s);
  expect(link("- uno\n    - `a.ts`")).toBe("- uno\n    - [a.ts](file:///w/src/a.ts)");
});

test("pathsIn names each candidate once; pathOf takes only what looks like a path", () => {
  expect(pathsIn("`a.ts` `a.ts:3` `src/b` `bun test` ```x```")).toEqual(["a.ts", "src/b"]);
  for (const s of ["/", "..", "2.1.355", "hola", "--flag", "Read"]) expect(pathOf(s)).toBeNull();
  expect(pathOf(".env.local")).toEqual({ path: ".env.local" });
});

test("shownText is what the terminal shows; a checklist, drawn as plain text, uses it", () => {
  expect(shownText(link("`__init__.py` y [web](https://e.com)"))).toBe("__init__.py y [web](https://e.com)");
  expect(parse(link("- [x] Cambiar `a.ts`\n- [ ] Otro"))).toEqual([{ kind: "tasks", items: [{ done: true, text: "Cambiar a.ts" }, { done: false, text: "Otro" }] }]);
});

test("a linked path in a table keeps its link", () => {
  expect(parse(link("| F | N |\n|---|---|\n| `a.ts` | 1 |"))).toEqual([{ kind: "table", head: ["F", "N"], rows: [["[a.ts](file:///w/src/a.ts)", "1"]] }]);
});

test("links only where the terminal takes them", () => {
  expect(takesLinks("1", undefined, undefined)).toBe(true);
  expect(takesLinks("0", "iTerm.app", undefined)).toBe(false);
  expect(takesLinks(undefined, "Apple_Terminal", "xterm-256color")).toBe(false);
  expect(takesLinks(undefined, "WezTerm", undefined)).toBe(true);
  expect(takesLinks(undefined, undefined, "xterm-kitty")).toBe(true);
});
