// Turns the paths and URLs a reply names in code spans into markdown links, so the terminal shows
// them in the link colour, underlined, and a click opens them. Pure text work: which path exists,
// and where, is asked by register.ts.

export const FENCE = /^ {0,3}(`{3,}|~{3,})/;
const ITEM = /^\s*(?:[-*+]|\d+[.)])\s/;
// A whole link (left alone) or a code span; the link comes first, so a span inside one is skipped.
const TOKEN = /\[(?:`[^`\n]*`|[^\]\n])*\]\([^)\n]*\)|(?<!`)`([^`\n]+)`(?!`)/g;
// A path of plain characters, with an optional `:12`, `:12:3` or `:12-30`.
const PATH = /^([\p{L}\p{N}_.@+~%/-]+?)(?::(\d+)(?:[:-]\d+)?)?$/u;
// A name with no slash is a file only with an extension that starts with a letter, or as a dotfile.
const FILE_NAME = /^(?:.*[^.])?\.[a-z][\w-]{0,15}$/i;

export type Named = { path: string; line?: number };

export function pathOf(span: string): Named | null {
  const m = PATH.exec(span);
  const path = m?.[1];
  if (!path || !/[\p{L}\p{N}]/u.test(path)) return null;
  if (!path.includes("/") && !FILE_NAME.test(path)) return null;
  return m[2] ? { path, line: Number(m[2]) } : { path };
}

function urlOf(span: string): string | null {
  if (!/^https?:\/\/[^\s<>{}|$*\\]+$/i.test(span)) return null;
  try {
    return new URL(span).hostname ? span : null;
  } catch {
    return null;
  }
}

// Every code span outside fences, indented code and existing links, replaced by what `to` answers.
function spans(text: string, to: (span: string) => string | null): string {
  let fence: string | undefined;
  let inList = false;
  return text
    .split("\n")
    .map((line) => {
      const mark = FENCE.exec(line)?.[1];
      if (fence) {
        if (mark && mark[0] === fence[0] && mark.length >= fence.length && !line.trim().slice(mark.length)) fence = undefined;
        return line;
      }
      if (mark) {
        fence = mark;
        return line;
      }
      const indented = /^(?: {4}|\t)/.test(line);
      if (line.trim() && !indented) inList = ITEM.test(line) || (inList && line.startsWith(" "));
      if (indented && !inList) return line;
      return line.replace(TOKEN, (whole, span?: string) => (span && to(span)) || whole);
    })
    .join("\n");
}

// The paths a reply names, each once, for the caller to look up.
export function pathsIn(text: string): string[] {
  const found = new Set<string>();
  spans(text, (span) => {
    const named = pathOf(span);
    if (named) found.add(named.path);
    return null;
  });
  return [...found];
}

const href = (absolute: string, line?: number) =>
  `file://${absolute.split("/").map((s) => encodeURIComponent(s).replace(/[()]/g, (c) => (c === "(" ? "%28" : "%29"))).join("/")}${line ? `#L${line}` : ""}`;

// A path becomes `[path](file://…#L12)` once `where` knows its absolute one, and a URL `<url>`: with
// no backticks the engine draws both in its link colour, not in the one of any code span.
export function linkify(text: string, where: (path: string) => string | null | undefined): string {
  return spans(text, (span) => {
    const url = urlOf(span);
    if (url) return `<${url}>`;
    const named = pathOf(span);
    const absolute = named && where(named.path);
    return absolute ? `[${span.replace(/[_~]/g, "\\$&")}](${href(absolute, named.line)})` : null;
  });
}

// What a terminal shows of a `file:` link: its text. For what is measured or drawn as plain text.
export const shownText = (s: string) =>
  s.replace(/\[((?:\\.|[^\]\\\n])*)\]\(file:\/\/[^)\s]*\)/g, (_, label: string) => label.replace(/\\(.)/g, "$1"));

// Terminals that take OSC 8 links. Elsewhere Claude Code writes the address after the text, which
// for a path would be worse than no link.
export const takesLinks = (force: string | undefined, program: string | undefined, term: string | undefined) =>
  force !== undefined && force !== ""
    ? force !== "0" && force !== "false"
    : ["iTerm.app", "WezTerm", "ghostty", "vscode", "zed"].includes(program ?? "") || /kitty|ghostty/.test(term ?? "");
