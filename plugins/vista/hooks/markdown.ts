// Cuts a reply's markdown into the GFM tables vista draws itself and the text between them,
// which Claude Code keeps drawing. Nothing inside a fence is looked into, and anything
// incomplete or ambiguous stays text.

import { FENCE } from "./links.ts";

export type Block =
  | { kind: "text"; text: string }
  | { kind: "table"; head: string[]; rows: string[][] };

const DELIMITER = /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/;
// Indented, a table belongs to a list item or a code block: it stays text, as one on a list's own line.
const NESTED = /^(?:\s|[-*+]\s|\d+[.)]\s)/;

// A row's cells: split on pipes not escaped, outer pipes dropped.
export function cells(line: string): string[] {
  const out: string[] = [];
  let cell = "";
  const body = line.trim().replace(/^\|/, "").replace(/(?<!\\)\|$/, "");
  for (let i = 0; i < body.length; i++) {
    const c = body[i];
    if (c === "\\" && body[i + 1] === "|") {
      cell += "|";
      i++;
    } else if (c === "|") {
      out.push(cell.trim());
      cell = "";
    } else cell += c;
  }
  out.push(cell.trim());
  return out;
}

// Inline markers a plain Text cannot draw: bold, italics and code spans lose their marks.
export const plain = (s: string) =>
  s
    .replace(/(\*\*|__)(.+?)\1/g, "$2")
    .replace(/(?<![\w*])\*(?!\s)(.+?)(?<!\s)\*(?![\w*])/g, "$1")
    .replace(/`([^`]+)`/g, "$1");

// A markdown link, an autolink or a bare URL. A table cell that holds one keeps its markdown: the
// table draws it with the engine's Markdown, so the link opens on a click.
export const LINK = /\[[^\]]*\]\([^)\s]+\)|<https?:\/\/[^>\s]+>|https?:\/\/\S/;
const cell = (s: string) => (LINK.test(s) ? s : plain(s));

export function parse(md: string): Block[] {
  const lines = md.split("\n");
  const blocks: Block[] = [];
  let text: string[] = [];
  const flush = () => {
    const t = text.join("\n").replace(/^\n+|\n+$/g, "");
    if (t) blocks.push({ kind: "text", text: t });
    text = [];
  };
  let fence: string | undefined;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] ?? "";
    const open = FENCE.exec(line)?.[1];
    if (fence) {
      text.push(line);
      if (open && open[0] === fence[0] && open.length >= fence.length && !line.trim().slice(open.length)) fence = undefined;
      continue;
    }
    if (open) {
      fence = open;
      text.push(line);
      continue;
    }
    const head = line.includes("|") && !NESTED.test(line) ? cells(line) : [];
    const next = lines[i + 1] ?? "";
    if (head.length >= 2 && DELIMITER.test(next) && cells(next).length === head.length) {
      const rows: string[][] = [];
      let j = i + 2;
      for (; j < lines.length && (lines[j] ?? "").includes("|") && (lines[j] ?? "").trim(); j++) {
        const row = cells(lines[j] ?? "");
        rows.push(head.map((_, k) => cell(row[k] ?? "")));
      }
      if (rows.length) {
        flush();
        blocks.push({ kind: "table", head: head.map(cell), rows });
        i = j - 1;
        continue;
      }
    }
    text.push(line);
  }
  flush();
  return blocks;
}

// Whether a reply holds a table; false leaves it to Claude Code untouched.
export const hasBlocks = (blocks: Block[]) => blocks.some((b) => b.kind !== "text");
