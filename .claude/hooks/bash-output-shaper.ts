#!/usr/bin/env bun

// PreToolUse (Bash), keeps whole-file dumps and unbounded listings out of the context.
//
// Measured 2026-09-09 over 14 days of this machine's transcripts: tool results were 56 % of the
// conversation context, and after echo-composites the heaviest Bash families were `cat` (365k
// chars, the same 28 KB plan read four times in one session) and `sed -n` (273k). Official
// pattern (code.claude.com/docs/en/costs, "Offload processing to hooks and skills"): a PreToolUse
// hook rewrites or refuses a command before its output ever reaches the model.
//
//   deny     `cat` / `sed -n` on a file above BIG_FILE_BYTES with no pipe → Read (offset/limit) or Grep
//            (a `sed -n` printing only numeric ranges totalling ≤ SED_MAX_LINES passes)
//   rewrite  unquoted `grep --include=*.py`-style globs → quoted (zsh nomatch)
//   rewrite  `git log` without a bound → `--oneline -n 30` · `ls -R` / `find` / `tree` with no pipe → first 200 lines, exit code kept
//   never    tests, `git diff`, anything piped, redirections/heredocs (writes), or a command ending in `# raw`
//
// Best-effort like every PreToolUse hook (#6305): silent (exit 0, no output) unless a rule fires.
import { existsSync, statSync } from "node:fs";
import { posix, win32 } from "node:path";
import { readHookStdin } from "./lib/hook-stdin";

export const BIG_FILE_BYTES = 12 * 1024;
// A `sed -n` whose script prints only numeric ranges costs what Read with offset/limit costs.
// All ~32 real denials were such ranges, the largest ~140 lines.
export const SED_MAX_LINES = 200;
export type Shape = { action: "allow" } | { action: "deny"; reason: string } | { action: "rewrite"; command: string };
export type FileSize = (absolutePath: string) => number | null;

// Splits on command separators and keeps them (odd indexes) so the line can be rebuilt verbatim.
// A separator inside quotes is data (`sed -n '1,5p;9,12p'`), so quoted spans are masked first.
const SEPARATOR_RE = /(\s*(?:&&|\|\||;|\r?\n)\s*)/g;
function splitCommands(command: string): string[] {
  const masked = command.replace(/'[^']*'|"[^"]*"/g, (q) => "\0".repeat(q.length));
  const parts: string[] = [];
  let last = 0;
  for (const m of masked.matchAll(SEPARATOR_RE)) {
    parts.push(command.slice(last, m.index), command.slice(m.index, m.index + m[0].length));
    last = m.index + m[0].length;
  }
  parts.push(command.slice(last));
  return parts;
}
const GIT_LOG_BOUND_RE = /^(-n|-\d+|--oneline|--max-count(=.*)?|--since(=.*)?|--after(=.*)?|-p|--patch|--stat|--format(=.*)?|--pretty(=.*)?)$/;

function unquote(token: string): string {
  return token.replace(/^(["'])(.*)\1$/, "$2");
}

function tokens(segment: string): string[] {
  return segment.match(/"[^"]*"|'[^']*'|\S+/g) ?? [];
}

function realFileSize(absolutePath: string): number | null {
  try {
    if (!existsSync(absolutePath)) return null;
    const st = statSync(absolutePath);
    return st.isFile() ? st.size : null;
  } catch {
    return null;
  }
}

// bun resolves paths with whichever separator the host shell uses, so a Windows cwd (backslashes,
// drive letter) joined to a forward-slash relative path must be tried both ways, the hook runs on
// every OS and the Bash tool's cwd is native.
function isAbs(p: string): boolean {
  return win32.isAbsolute(p) || posix.isAbsolute(p) || /^[A-Za-z]:[\\/]/.test(p);
}
function joinPath(dir: string, seg: string): string {
  if (isAbs(seg)) return seg;
  return /\\/.test(dir) || /^[A-Za-z]:/.test(dir) ? win32.join(dir, seg) : posix.join(dir, seg);
}
function sizeOf(file: string, dir: string, fileSize: FileSize): number | null {
  if (isAbs(file)) return fileSize(file);
  return fileSize(win32.join(dir, file)) ?? fileSize(posix.join(dir.replace(/\\/g, "/"), file));
}

// Total lines a `sed -n` script prints when every command is `N p` or `N,M p`; null otherwise.
function sedRangeSpan(script: string): number | null {
  let total = 0;
  for (const cmd of script.split(";")) {
    const m = cmd.trim().match(/^(\d+)(?:,(\d+))?p$/);
    if (!m) return null;
    const from = Number(m[1]);
    const to = m[2] === undefined ? from : Number(m[2]);
    if (to < from) return null;
    total += to - from + 1;
  }
  return total;
}

function isBoundedSed(toks: string[]): boolean {
  const script = toks[toks.indexOf("-n") + 1];
  if (script === undefined) return false;
  const span = sedRangeSpan(unquote(script));
  return span !== null && span <= SED_MAX_LINES;
}

// zsh `nomatch` aborts a line whose unquoted glob matches no file (~80 hits, most
// `grep --include=*.py`). Quoting the option value changes nothing for grep. A value inside a
// double-quoted string (`bash -c "…"`) is never globbed, so it is left alone.
const GREP_GLOB_OPT_RE = /(\s--(?:include|exclude|exclude-dir)=)([^\s'"]*[*?[{][^\s'"]*)/g;
function quoteGrepGlobs(segment: string): string {
  return segment.replace(GREP_GLOB_OPT_RE, (whole, opt: string, glob: string, offset: number) => {
    const before = segment.slice(0, offset);
    const insideQuotes = (before.match(/"/g) ?? []).length % 2 === 1 || (before.match(/'/g) ?? []).length % 2 === 1;
    return insideQuotes ? whole : `${opt}'${glob}'`;
  });
}

// The first 200 lines, keeping the listing's exit code: a plain `| head` reported 0 for a
// `find` on a missing dir. `awk` reads to the end, so the listing never takes the SIGPIPE that
// pipefail alone would report as 141, and says when it cut: a silent cut read as the whole list.
// `LC_ALL=C`: macOS awk aborts on a file name that is not valid UTF-8.
export function headed(segment: string): string {
  return `( set -o pipefail; ${segment} | LC_ALL=C awk 'NR<=200{print} END{if(NR>200)print "[cut: first 200 of " NR " lines; append # raw to the command for all]"}' )`;
}

function denial(cmd: string, file: string, size: number): string {
  return `\`${cmd}\` would print ${file} (${Math.round(size / 1024)} KB) whole. When you need a part of it, use Read with offset/limit, or Grep. When you need all of it, repeat the command with \`# raw\` at the end.`;
}

// Pure. One Bash command line (plus the session cwd) in, a verdict out.
// A heredoc body is DATA the shell feeds to a command, not a list of commands. The line
// splitter below runs before any per-segment check, so a body line reading `cat plan.md`
// used to be shaped as if the user had typed it. The whole
// command line is left alone whenever a heredoc opens it: a heredoc is a write.
function hasHeredoc(command: string): boolean {
  return /<<-?\s*['"]?\w+/.test(command);
}

export function shapeCommand(command: string, cwd: string, fileSize: FileSize = realFileSize): Shape {
  if (/#\s*raw\s*$/.test(command.trim())) return { action: "allow" };
  if (hasHeredoc(command)) return { action: "allow" };
  const parts = splitCommands(command);
  let dir = cwd;
  let rewritten = false;
  for (let i = 0; i < parts.length; i += 2) {
    let segment = parts[i].trim();
    if (!segment) continue;
    const quotedSegment = quoteGrepGlobs(segment);
    if (quotedSegment !== segment) {
      parts[i] = parts[i].replace(segment, quotedSegment);
      segment = quotedSegment;
      rewritten = true;
    }
    const toks = tokens(segment);
    const cmd = toks[0];
    if (cmd === "cd" && toks[1]) {
      dir = joinPath(dir, unquote(toks[1]));
      continue;
    }
    // Heredoc or a STDOUT redirect (`> f`, `>> f`, `1> f`) is a write, not a dump, skip it.
    // `2>/dev/null` / `2>&1` only move stderr: the file still lands in the context, so keep checking.
    if (/<<|(^|[^0-9&])>|(^|\s)1>/.test(segment)) continue;
    const piped = segment.includes("|");
    if (piped) continue; // a consumer (head, grep, wc…) already bounds the output

    if (cmd === "cat" || (cmd === "sed" && toks.includes("-n") && !isBoundedSed(toks))) {
      // sed's file operand comes last; cat may name several files.
      const files = cmd === "sed" ? [unquote(toks[toks.length - 1])] : toks.slice(1).filter((t) => !t.startsWith("-")).map(unquote);
      for (const f of files) {
        const size = sizeOf(f, dir, fileSize);
        if (size !== null && size > BIG_FILE_BYTES) return { action: "deny", reason: denial(cmd, f, size) };
      }
    }

    if (cmd === "git" && toks[1] === "log" && !toks.some((t) => GIT_LOG_BOUND_RE.test(t))) {
      const dash = segment.indexOf(" -- ");
      const bounded = dash >= 0 ? `${segment.slice(0, dash)} --oneline -n 30${segment.slice(dash)}` : `${segment} --oneline -n 30`;
      parts[i] = parts[i].replace(segment, bounded);
      rewritten = true;
    }

    if ((cmd === "ls" && toks.some((t) => /^-[a-zA-Z]*R/.test(t))) || cmd === "find" || cmd === "tree") {
      parts[i] = parts[i].replace(segment, headed(segment));
      rewritten = true;
    }
  }
  return rewritten ? { action: "rewrite", command: parts.join("") } : { action: "allow" };
}

// Code Mode (CLAUDE_CODE_EXPERIMENTAL_CODE_MODE=1) runs Bash from a script and, in auto mode,
// refuses the script when a hook rewrites its calls; the output stays in the script there, so a
// rewrite gains nothing. A deny still holds.
export function buildOutput(shape: Shape, toolInput: Record<string, unknown>, codeMode = false): string | null {
  if (shape.action === "allow" || (shape.action === "rewrite" && codeMode)) return null;
  if (shape.action === "deny") {
    return JSON.stringify({ hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: shape.reason } });
  }
  // No permissionDecision: "allow" would skip the permission prompt for the whole line, and a rewrite
  // is no approval (`find … -delete`). The host then applies its own rules to the new command.
  return JSON.stringify({ hookSpecificOutput: { hookEventName: "PreToolUse", updatedInput: { ...toolInput, command: shape.command } } });
}

if (import.meta.main) {
  try {
    const raw = await readHookStdin();
    const payload = JSON.parse(raw) as { tool_name?: string; tool_input?: { command?: unknown }; cwd?: string };
    if (payload.tool_name === "Bash" && typeof payload.tool_input?.command === "string") {
      const cwd = typeof payload.cwd === "string" && payload.cwd ? payload.cwd : process.cwd();
      const out = buildOutput(shapeCommand(payload.tool_input.command, cwd), payload.tool_input as Record<string, unknown>, process.env.CLAUDE_CODE_EXPERIMENTAL_CODE_MODE === "1");
      if (out) process.stdout.write(out + "\n");
    }
  } catch {
    // best-effort, a broken payload never blocks a command
  }
  process.exit(0);
}
