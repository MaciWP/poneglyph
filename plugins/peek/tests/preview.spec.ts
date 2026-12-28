import { describe, expect, test } from "bun:test";
import { hasReferences, isPlainList } from "../hooks/markdown.ts";
import { holdsKey, isArchive, isInert, isSecret, linesOf, listing } from "../hooks/preview.ts";

const shown = (path: string, text: string, line?: number) => linesOf(path, text, line)?.lines.map((l) => l.map(([, piece]) => piece).join(""));

describe("what the window shows", () => {
  test("code around the line the link names, with that line marked", () => {
    const text = Array.from({ length: 60 }, (_, i) => `const a${i + 1} = 1;`).join("\n");
    const code = linesOf("/x/a.ts", text, 40)!;
    expect(code.mark).toBe(40);
    expect(code.first).toBeLessThan(40);
    expect(code.lines).toHaveLength(20);
    expect(code.notes).toEqual(["TypeScript", "60 líneas"]);
  });
  test("a table in columns, by the separator its first row uses", () => {
    expect(shown("/x/a.csv", 'Name;Units\r\nServer;4\r\n"Rack; ""tall""";12\r\n')).toEqual(["Name           Units", "Server         4", 'Rack; "tall"   12']);
    expect(linesOf("/x/a.tsv", "a\tb\n1\t2", undefined)?.notes).toEqual(["2 columnas"]);
  });
  test("a Markdown page as it reads, and its source when the link names a line", () => {
    const text = "---\na: 1\n---\n# A `title`\n\nSome **bold**\nand more.\n\n- one\n\n```sh\n# no title\n```\n| a | b |\n|---|---|\n";
    expect(shown("/x/a.md", text)).toEqual(["A title", "", "Some bold and more.", "", "• one", "", "# no title", "| a | b |"]);
    expect(shown("/x/a.md", text, 4)).toContain("# A `title`");
  });
  test("an archive's entries, the rest as one mark", () => {
    const all = listing(Array.from({ length: 30 }, (_, i) => `f${i}`).join("\n"));
    expect(all.lines).toHaveLength(21);
    expect(all.notes).toEqual(["30 elementos"]);
    expect(["a.zip", "a.tar.gz", "a.tgz", "a.ts"].map(isArchive)).toEqual([true, true, true, false]);
  });
  test("nothing for a binary or an empty file", () => {
    expect(linesOf("/x/a.bin", "x", undefined)).toBeNull();
    expect(linesOf("/x/a.txt", "a\0b", undefined)).toBeNull();
    expect(linesOf("/x/a.txt", "", undefined)).toBeNull();
  });
});

test("a file made to hold a secret, by name, folder or content", () => {
  for (const path of ["/x/.env", "/x/.env.local", "/x/.npmrc", "/h/.ssh/config", "/x/secrets/a.txt", "/x/k.pem", "/x/credentials.json", "/x/prod.env", "/x/.envrc", "/x/id_rsa.bak", "/x/a.tfstate", "/h/.config/gh/hosts.yml"]) expect(isSecret(path)).toBe(true);
  for (const path of ["/x/.env.example", "/x/credentials.ts", "/x/environment.ts", "/x/env.d.ts", "/x/id_rsa.pub"]) expect(isSecret(path)).toBe(false);
  for (const kind of ["OPENSSH PRIVATE KEY", "PRIVATE KEY", "PGP PRIVATE KEY BLOCK"]) expect(holdsKey(`-----BEGIN ${kind}-----`)).toBe(true);
});

test("only types known to be inert open; a program or an unknown type does not", () => {
  expect(["/x/a.ts", "/x/a.PDF", "/x/Makefile"].map(isInert)).toEqual([true, true, true]);
  expect(["/x/a.command", "/x/a.pkg", "/x/a.py", "/x/.zshrc"].map(isInert)).toEqual([false, false, false, false]);
});

test("a list is drawn here only when its items hold lines of text", () => {
  for (const text of ["- one\n- two", "- one\n  runs on\n\n- two\n  1. three"]) expect(isPlainList(text)).toBe(true);
  for (const inner of ["```sh\n  ls\n  ```", "| a | b |\n  |---|---|\n  | 1 | 2 |", "> said", "\n  A second paragraph", "\n      code"]) expect(isPlainList(`- one\n  ${inner}`)).toBe(false);
});

test("links by reference", () => {
  expect(hasReferences("See [a][1].\n\n[1]: https://example.com")).toBe(true);
  expect(hasReferences("See [a](https://example.com): it says so")).toBe(false);
});
