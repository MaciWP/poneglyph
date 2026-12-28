// What the window shows of a file, as lines of coloured text: code around a line, a Markdown page,
// a table's first rows, an archive's entries. What has no lines is left to Quick Look. Pure.
import { excerptOf, languageOf, type Kind, type Token } from "./code.ts";
import { inline, widthOf, wrap } from "./markdown.ts";

/** `first` numbers the lines, 0 for none; `mark` is the one the link names; `notes` go beside size and age. */
export type Lines = { first: number; mark: number; lines: Token[][]; notes: string[] };

const ROWS = 20;
const PAGE_COLUMNS = 84;
const CELL_COLUMNS = 28;

const extension = (path: string) => /\.([^./]+)$/.exec(path)?.[1]?.toLowerCase() ?? "";
const words = (list: string) => new Set(list.split(" "));

// The same rule as Agentic OS's preview (agentic-os server/features/terminals/peek.ts).
const SECRET_FILE =
  /^(\.env(?!\.(example|sample|template)$)(\..+)?|.+\.env|\.envrc|.*\.tfstate(\.backup)?|\.netrc|\.npmrc|\.pypirc|\.pgpass|\.git-credentials|id_(rsa|dsa|ecdsa|ed25519)(\.(?!pub$).+)?|.*\.(pem|p12|pfx|keychain|keychain-db|kdbx|ovpn)|(credentials|secrets?)(\.(json|ya?ml|toml|ini|txt|env))?)$/i;
const SECRET_FOLDER = words(".ssh .gnupg .aws .kube .docker keychains secrets credentials");
// Where command line tools keep their tokens, in files with ordinary names.
const TOKENS = /\/\.config\/(gh|gcloud)\//i;
const INERT = words(
  "txt md markdown json jsonc yaml yml toml csv tsv log html htm css xml svg png jpg jpeg gif webp avif heic " +
    "tif tiff bmp ico pdf ts tsx js jsx mjs cjs rs go java c h cpp sql diff patch",
);
const PRIVATE_KEY = /-----BEGIN [A-Z ]*PRIVATE KEY/;

/** Whether a file is one made to hold a secret, by its name or a folder it is in. */
export const isSecret = (path: string) => {
  const parts = path.split("/");
  return SECRET_FILE.test(parts.at(-1) ?? "") || TOKENS.test(path) || parts.some((part) => SECRET_FOLDER.has(part.toLowerCase()));
};
export const holdsKey = (text: string) => PRIVATE_KEY.test(text);

export const isArchive = (path: string) => /\.(zip|jar|tar|tgz|tbz2?|txz)$|\.tar\.\w+$/i.test(path);
/** Drawn black on a dark page in dark mode; as a Word document, on a white one. */
export const isUnlit = (path: string) => /\.(rtf|odt)$/i.test(path);
/** Documents `textutil` reads the words of, to look for a key before they are drawn. */
export const hasWords = (path: string) => /\.(rtfd?|odt|docx?)$/i.test(path);
/** Opening one shows it and never runs it: the rule of Agentic OS's open-path.ts. */
export const isInert = (path: string) => INERT.has(extension(path)) || !(path.split("/").at(-1) ?? "").includes(".");
export const isText = (path: string) => languageOf(path) !== undefined;
/** What a click opens beside the chat; the rest is the terminal's to open. */
export const opensBeside = (path: string) => isText(path) || /\.(png|jpe?g|gif|webp)$/i.test(path);

const more = (shown: number, all: number): Token[][] => (all > shown ? [[["c", "…"]]] : []);
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

// The first rows of a table; a quoted cell may hold the separator and new lines.
export function rowsOf(text: string, separator: string, most: number): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < text.length && rows.length < most; i++) {
    const c = text[i]!;
    if (quoted) {
      if (c !== '"') cell += c;
      else if (text[i + 1] === '"') cell += text[++i];
      else quoted = false;
    } else if (c === '"' && cell === "") quoted = true;
    else if (c === separator) {
      row.push(cell);
      cell = "";
    } else if (c === "\n") {
      rows.push([...row, cell.replace(/\r$/, "")]);
      row = [];
      cell = "";
    } else cell += c;
  }
  if (rows.length < most && (cell || row.length)) rows.push([...row, cell]);
  return rows;
}

function table(path: string, text: string): Lines {
  const top = text.slice(0, text.indexOf("\n") + 1 || undefined);
  const separator = extension(path) === "tsv" ? "\t" : top.split(";").length > top.split(",").length ? ";" : ",";
  const all = rowsOf(text, separator, ROWS + 1);
  const rows = all.slice(0, ROWS).map((row) =>
    row.map((cell) => {
      const flat = cell.replace(/\s+/g, " ");
      return flat.length > CELL_COLUMNS ? `${flat.slice(0, CELL_COLUMNS - 1)}…` : flat;
    }),
  );
  const wide: number[] = [];
  for (const row of rows) for (const [i, cell] of row.entries()) wide[i] = Math.max(wide[i] ?? 0, widthOf(cell));
  const lines = rows.map((row, y): Token[] => [[y ? "" : "b", row.map((cell, i) => cell + " ".repeat(wide[i]! - widthOf(cell))).join("   ").trimEnd()]]);
  return { first: 0, mark: 0, lines: [...lines, ...more(rows.length, all.length)], notes: [plural(wide.length, "columna", "columnas")] };
}

// A line that runs on from the one before it, as Markdown reads a paragraph.
const runsOn = (line: string | undefined) => line !== undefined && /^[\p{L}\p{N}`*_("“¿¡[]/u.test(line) && !/^([-*+]|\d+[.)])\s/.test(line);

function page(text: string): Lines {
  const lines: Token[][] = [];
  let fence: string | undefined;
  const source = text.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n/, "").trim().split(/\r?\n/);
  for (let i = 0; i < source.length && lines.length <= ROWS; i++) {
    let line = source[i]!;
    const mark = /^ {0,3}(`{3,}|~{3,})/.exec(line)?.[1];
    if (mark && (!fence || mark.startsWith(fence))) {
      fence = fence ? undefined : mark;
      continue;
    }
    if (fence) {
      lines.push([["s", line.slice(0, PAGE_COLUMNS)]]);
      continue;
    }
    if (!line.trim()) {
      if (lines.at(-1)?.length) lines.push([]);
      continue;
    }
    if (/^\s*\|[\s:|-]+$/.test(line)) continue;
    if (runsOn(line)) while (runsOn(source[i + 1])) line += ` ${source[++i]}`;
    const heading = /^ {0,3}#{1,6}\s+(.*?)\s*#*$/.exec(line)?.[1];
    if (heading !== undefined) {
      lines.push([["h", inline(heading).map((run) => run.text).join("")]]);
      continue;
    }
    const [, indent = "", bullet = "", rest = line] = /^(\s*)([-*+] |\d+[.)] )?(.*)$/.exec(line) ?? [];
    const lead = indent + (/^[-*+]/.test(bullet) ? "• " : bullet);
    // A table's row keeps to one line.
    const rows = wrap(inline(rest), PAGE_COLUMNS - lead.length).slice(0, rest.startsWith("|") ? 1 : undefined);
    rows.forEach((row, n) =>
      lines.push([
        ["", n ? " ".repeat(lead.length) : lead],
        ...row.map((run): Token => [(run.style.code ? "s" : run.style.href ? "a" : run.style.bold ? "b" : "") as Kind, run.text]),
      ]),
    );
  }
  return { first: 0, mark: 0, lines: [...lines.slice(0, ROWS), ...more(ROWS, lines.length)], notes: [] };
}

/** An archive's entries, from what `tar -tf` lists. */
export function listing(listed: string): Lines {
  const all = listed.split("\n").filter(Boolean);
  return { first: 0, mark: 0, lines: [...all.slice(0, ROWS).map((entry): Token[] => [["", entry]]), ...more(ROWS, all.length)], notes: [plural(all.length, "elemento", "elementos")] };
}

/** The lines of a text file, null when it holds no text. A line named in it shows the source. */
export function linesOf(path: string, text: string, line: number | undefined): Lines | null {
  const language = languageOf(path);
  const code = language && excerptOf(text, language, line, ROWS);
  if (!code) return null;
  if (!line && /^[ct]sv$/.test(extension(path))) return table(path, text);
  if (!line && /^(md|markdown|mdx)$/.test(extension(path))) return page(text);
  return { first: code.first, mark: code.mark, lines: code.lines, notes: [code.language, plural(code.count, "línea", "líneas")] };
}
