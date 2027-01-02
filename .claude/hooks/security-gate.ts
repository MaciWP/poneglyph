#!/usr/bin/env bun
// Stop hook: scans recently modified files for potential secret leaks.
// Synchronous + visible: when a secret is suspected it surfaces a `systemMessage`
// to the user (stdout JSON). It NEVER blocks the turn (always exits 0), it warns,
// it does not gate. Registered WITHOUT `async` so the systemMessage is not discarded.

import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { readHookStdin } from "./lib/hook-stdin";
import { isHumanOrigin, readTranscriptTail, userPromptOf } from "./lib/transcript";

// The optional quote after the key is what makes JSON and quoted YAML match: `"password":
// "..."` puts a closing quote between the key and the separator, so without it every .json
// file walked past the gate although .json is a scanned extension.
export const SECRET_PATTERN =
  /(?:API_KEY|SECRET|TOKEN|PASSWORD|PRIVATE_KEY)['"]?\s*[=:]\s*['"]?[A-Za-z0-9_\-\.]{16,}['"]?/gi;

export const SECRET_PATTERN_CI =
  /(?:password|passwd|secret|api_key|apikey|access_token|accesstoken|private_key|privatekey)['"]?\s*[=:]\s*.{8,}/i;

// Markdown is documentation/illustration by nature: how-tos, skill references,
// and PR reports routinely contain `SECRET_KEY=...` / `password: ...` as EXAMPLES.
// SECRET_PATTERN_CI matches that prose en masse, so a stateless Stop hook re-surfaces
// the same false positives every turn, training the user to ignore the gate, which
// is exactly when a REAL leak gets missed. Real secrets live in .env / code / config,
// not in .md. So .md is intentionally NOT scanned; detection in the rest stays intact.
const TEXT_EXTENSIONS = new Set([
  ".ts", ".tsx", ".js", ".jsx", ".py", ".json", ".env", ".yaml", ".yml",
]);

export function hasTextExtension(filePath: string): boolean {
  // A dotted environment file (.env.local, .env.production) holds the same class of secret
  // as .env, but its last dot yields ".local" / ".production" and misses the set.
  const base = (filePath.split(/[\\/]/).pop() ?? "").toLowerCase();
  if (base === ".env" || base.startsWith(".env.")) return true;
  const dot = filePath.lastIndexOf(".");
  if (dot === -1) return false;
  return TEXT_EXTENSIONS.has(filePath.slice(dot).toLowerCase());
}

// The .claude/ tree is Claude Code orchestration config, hooks, skills, commands,
// rules, settings, i.e. meta-system plumbing, NOT the project's business code where
// a real secret leak matters. By nature it CONTAINS secret-shaped literals: this very
// detector's SECRET_PATTERN, its tests (`API_KEY = "..."`), security how-tos, auth
// skills. Scanning it produces self-matching false positives every turn. The gate
// watches YOUR code; .claude/ is the tool, not the codebase. (.md anywhere is already
// excluded by hasTextExtension.) Tradeoff: a literal secret in .claude/settings.json
// is not caught, acceptable, that's tool config (secrets belong in env/gitignore).
export function isOrchestrationPath(filePath: string): boolean {
  return /(?:^|\/)\.claude\//.test(filePath);
}

// An OpenAPI/Swagger document is an API CONTRACT: its `examples:` blocks exist to
// illustrate request/response shapes, so credential-shaped placeholders are the
// point, not a leak. Measured case (an OpenAPI contract repo, 2026-08-06): the canonical
// `token: eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...`, a bare JWT *header*, no
// payload, no signature, sits at openapi.yaml:103 and re-fired on every turn that
// touched the contract. Same failure mode the .md exclusion above was written for:
// a gate that cries wolf every turn trains the user to ignore it.
// Scoped by CONTENT, not extension, on purpose: docker-compose.yaml, Helm values.yaml
// and CI workflows are exactly where a real secret lives, and none of them declare
// an `openapi:`/`swagger:` version, their detection is untouched.
// Tradeoff (same shape as .md / .claude/): a real credential pasted into an
// `example:` is not caught. Measured cost at write time: 0, the only secret-shaped
// lines in the whole contract repo were three copies of that placeholder.
// Known limit: a conventional openapi.json (indented root key) is NOT recognised.
// Left narrow on purpose, widen it when a real case shows up, not before.
export function isApiSpecDocument(content: string): boolean {
  return /^["']?(?:openapi|swagger)["']?:\s*['"]?\d/m.test(content.slice(0, 2048));
}

// Keys aligned with SECRET_PATTERN + SECRET_PATTERN_CI. Longer tokens first so
// `access_token` wins over a trailing `token` substring when extracting RHS.
const SECRET_ASSIGNMENT =
  /(?:access_token|accesstoken|private_key|privatekey|api_key|apikey|password|passwd|secret|API_KEY|PRIVATE_KEY|PASSWORD|TOKEN|SECRET)['"]?\s*[=:]\s*/gi;

/** What follows each secret-shaped key of the line, up to its end. */
const secretValues = (line: string) => [...line.matchAll(SECRET_ASSIGNMENT)].map((m) => line.slice(m.index + m[0].length));

const TYPE_KEYWORDS = new Set([
  "string",
  "number",
  "boolean",
  "null",
  "undefined",
  "unknown",
  "any",
  "object",
  "bigint",
  "symbol",
  "void",
  "never",
  "str",
  "int",
  "float",
  "bool",
  "true",
  "false",
  "none",
]);

// Type/schema RHS is not a credential value. Measured FP class (a frontend repo's
// generated types.gen.ts, 2026-08 and earlier turns): `password: string;` / `old_password:
// string;`, OpenAPI-generated property types. SECRET_PATTERN_CI's `.{8,}` treats
// ` string;` as a value because it is ≥8 chars, so every turn that touches the
// generated client re-fires the Stop gate. Same cry-wolf failure mode as .md /
// OpenAPI yaml exclusions above.
// Hand-written interfaces, Zod (`z.string()`), and Django field defs share the
// shape, path-excluding `types.gen.ts` would miss them. Filter by RHS class.
// Tradeoff: `password = getSecret()` (call, no literal) is not flagged, the gate
// hunts leaked VALUES, not dataflow.
function isCredentialTypeAnnotation(rhs: string): boolean {
  let s = rhs.replace(/\/\/.*$/, "").replace(/\/\*[\s\S]*$/, "").trim();
  s = s.replace(/[,;]\s*$/, "").trim();
  if (!s) return false;

  // Quoted / template literal → value territory (real or example secret).
  if (/['"`]/.test(s)) return false;

  // PascalCase single identifier (`AccessToken`, `PasswordInput`) is a type name,
  // not a leaked value, must win over the continuous-token check below.
  if (/^[A-Z][A-Za-z0-9]*$/.test(s) && /[a-z]/.test(s)) return true;

  // Continuous secret-like token (JWT, base64, bare password), not a type name,
  // unless it is exactly a type keyword (`string`, `number`, …).
  if (/^[A-Za-z0-9_\-+/=.]{8,}$/.test(s) && !TYPE_KEYWORDS.has(s.toLowerCase())) {
    return false;
  }

  // Schema / ORM builders and call expressions without string literals.
  if (/^(?:z|yup|joi|t|models|serializers)\./i.test(s)) return true;
  if (/\(.*\)/.test(s)) return true;

  // TS/Flow/Python type expressions: keywords, unions, arrays, generics, named types.
  const body = s.replace(/^readonly\s+/, "");
  if (
    /^(?:[A-Za-z_$][\w$]*(?:\[\])?(?:<[^;]+>)?)(?:\s*\|\s*(?:[A-Za-z_$][\w$]*(?:\[\])?(?:<[^;]+>)?|null|undefined))*$/.test(
      body,
    )
  ) {
    return true;
  }

  return false;
}

// Per-line secret check. Resets the stateful /g regex BEFORE testing, the
// lastIndex gotcha would silently skip alternating lines otherwise.
// Type/schema annotations that only LOOK secret-shaped are filtered out (see
// isCredentialTypeAnnotation) so the gate stays loud on real leaks only.
export function lineHasSecret(line: string): boolean {
  SECRET_PATTERN.lastIndex = 0;
  if (!(SECRET_PATTERN.test(line) || SECRET_PATTERN_CI.test(line))) return false;
  // One harmless value does not clear the ones after it on the line.
  const values = secretValues(line);
  return values.length === 0 || !values.every(isCredentialTypeAnnotation);
}

// In TS, JS and Python a leaked credential can only be a string literal: an unquoted right-hand side
// is an identifier, a call or a member access, dataflow, not a value. Measured FP class
// (a local web app, 2026-10-05): 15 hits re-fired every turn, none real, `accessToken:
// t.access_token`, `clientSecret = await getSecret(...)`, test decoys ("gho_FAKE_…",
// "sk-ant-decoy-…"), short templates (`a${n}`) and key NAMES ("anthropic.api_key").
// .env / .json / .yaml keep the plain line rule: there an unquoted value IS the value.
// A word-joined literal is still reported ("synthetic-fixture-value" may be a password);
// only one that names a credential is a key name. A decoy says so ("fake-…").
// Tradeoff: a literal that calls itself a placeholder is not reported in code.
const CODE_FILE = /\.(?:tsx?|jsx?|py)$/i;
const PLACEHOLDER = /fake|dummy|decoy|placeholder|example|redacted|changeme/i;
const KEY_NAME = /^(?=.*(?:key|token|secret|passw))[a-z]+(?:[._-][a-z]+)+$/;

export function codeLineHasSecret(line: string): boolean {
  if (!lineHasSecret(line)) return false;
  return secretValues(line).some((rhs) => {
    // The literal right after the key, up to its closing quote or the end of the line.
    // Before it, a type (`API_KEY: str = "…"`), a Python prefix (`b"…"`) or JSX's brace (`={"…"}`).
    const literal = rhs.replace(/^\{\s*((['"`])(?:(?!\2).)*\2)\s*\}/, "$1")
      .match(/^(?:[\w.[\]| ]+=\s*)?[bruf]{0,2}("""|'''|['"`])((?:\\.|(?!\1).)*)/i);
    if (!literal) return false;
    const value = literal[2].replace(/\$\{[^}]*\}/g, "");
    return value.length >= 8 && !PLACEHOLDER.test(value) && !KEY_NAME.test(value);
  });
}

// A translation file maps a key to the label a person reads: `"password": "Contraseña"` is a UI
// string, not a credential, and the plain line rule flagged every locale file (plan 050, phase E).
// Only `.json` named by a locale code under a locale folder (see LOCALE_PATH); only a pair whose value reads as
// natural language (a space, a non-ASCII letter or one capitalised word). The exempt pairs are
// blanked and the rest of the line is checked again, so a real secret next to a label on one
// minified line still warns. Tradeoff: a passphrase written as words is not caught in such a file.
// `locales/es.json`, `i18n/es-ES.json`, `locales/es/common.json` (i18next): a locale folder, then a
// locale code as the file or as the folder of the file. A code alone elsewhere is not enough.
const LOCALE_CODE = String.raw`[a-z]{2,3}(?:[-_](?:[A-Z]{2}|[A-Z][a-z]{3}))?`;
const LOCALE_PATH = new RegExp(String.raw`(?:^|[\\/])(?:locales?|i18n|l10n|lang|langs|translations?|messages|intl)[\\/]${LOCALE_CODE}(?:\.json|[\\/][^\\/]+\.json)$`, "i");
const JSON_PAIR = /"((?:\\.|[^"\\])*)"\s*:\s*"((?:\\.|[^"\\])*)"/g;
const SECRET_KEY = /password|passwd|secret|api_?key|access_?token|private_?key|token/i;

export function isTranslationFile(filePath: string): boolean {
  return LOCALE_PATH.test(filePath);
}

export function isNaturalLabel(value: string): boolean {
  if (!value || value.length > 200 || !/^[\p{L}\p{M}\p{N}\s.,:;!?¿¡'’()\-…%{}/]+$/u.test(value)) return false;
  // A digit glued to a letter is a token (`a8f4ñ`, `Passw0rd`); a count stands apart (`8 caracteres`).
  if (/\p{L}\p{N}|\p{N}\p{L}/u.test(value)) return false;
  // One word is a label only when short: `Contraseña`, `Password`; not `Correcthorsebatterystaple`.
  return /\s/.test(value) || (value.length <= 16 && (/[^\x00-\x7F]/.test(value) || /^\p{Lu}\p{Ll}+$/u.test(value)));
}

export function translationLineHasSecret(line: string): boolean {
  if (!lineHasSecret(line)) return false;
  const rest = line.replace(JSON_PAIR, (pair, key: string, value: string) => (SECRET_KEY.test(key) && isNaturalLabel(value) ? '""' : pair));
  return lineHasSecret(rest);
}

const gitIn = (cwd: string, args: string[]) => {
  const proc = Bun.spawn(["git", ...args], { cwd, stdout: "pipe", stderr: "pipe", env: { ...process.env, LC_ALL: "C" } });
  return Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text(), proc.exited]);
};

// The way up to the root of the repository, or null in a folder of none: it has no modified files
// to scan. Any other Git failure still reads as a repository, so the scan reports it instead of passing.
async function wayToRoot(cwd: string): Promise<string | null> {
  if (!existsSync(cwd)) return null; // a session whose folder was deleted
  const [out, err, code] = await gitIn(cwd, ["rev-parse", "--show-cdup"]);
  if (code === 0 || !err.includes("not a git repository")) return out.trim();
  // Git says the same of a broken repository (no `HEAD`): a `.git` here or above tells them apart.
  for (let dir = resolve(cwd); ; dir = dirname(dir)) {
    if (existsSync(join(dir, ".git"))) return "";
    if (dir === dirname(dir)) return null;
  }
}

export const inGitRepo = async (cwd = process.cwd()): Promise<boolean> => (await wayToRoot(cwd)) !== null;

// Staged, unstaged and untracked files of all of the repository, named from `cwd`; none outside one.
// Two Git processes, not five: on a loaded Mac each start takes seconds, and this hook was cut at
// its limit 88 times in two days (December 2026), so it scanned nothing.
export async function getModifiedFiles(cwd = process.cwd()): Promise<string[]> {
  const up = await wayToRoot(cwd);
  if (up === null) return [];
  // NUL delimiters preserve spaces, non-ASCII names, and Git's quoted paths. Without renames each
  // record is two letters of state, a space and one path. It takes no lock another Git may want.
  const [out, , code] = await gitIn(cwd, ["--no-optional-locks", "status", "--porcelain=v1", "-z", "--untracked-files=all", "--no-renames"]);
  if (code !== 0) throw new Error("Cannot inspect modified files in the selected Git worktree.");
  return out.split("\0")
    .map(record => record.slice(3))
    .filter(f => f.length > 0 && hasTextExtension(f) && !isOrchestrationPath(f))
    .map(f => up + f);
}

// Only files written during this turn: a dirty file the user left alone re-warned on every
// Stop (11 of 12 warns over 14 days were one unchanged line). Files over 1 MB are generated or
// data. An unknown turn start (prompt outside the transcript tail) scans every dirty file.
const MAX_SCAN_BYTES = 1024 * 1024;

export async function filesChangedSince(files: string[], since: number | null): Promise<string[]> {
  const kept = await Promise.all(
    files.map(async (f) => {
      try {
        const s = await stat(f);
        return s.size <= MAX_SCAN_BYTES && (since === null || s.mtimeMs >= since) ? f : null;
      } catch {
        return null; // deleted or unreadable
      }
    }),
  );
  return kept.filter((f): f is string => f !== null);
}

// The secret-shaped lines of a file: "path:line" and a hash of the text.
async function secretLines(filePath: string): Promise<{ at: string; mark: string }[]> {
  try {
    const file = Bun.file(filePath);
    if (!(await file.exists())) return [];
    const content = await file.text();
    if (isApiSpecDocument(content)) return []; // contract examples, not credentials
    const check = CODE_FILE.test(filePath) ? codeLineHasSecret : isTranslationFile(filePath) ? translationLineHasSecret : lineHasSecret;
    return content.split("\n").flatMap((line, i) =>
      check(line) ? [{ at: `${filePath}:${i + 1}`, mark: createHash("sha256").update(line.trim()).digest("hex").slice(0, 16) }] : []);
  } catch {
    return []; // best-effort, skip unreadable files
  }
}

export async function scanFile(filePath: string): Promise<string[]> {
  return (await secretLines(filePath)).map((l) => l.at);
}

// Builds the Stop response for a set of hits, or null when clean.
// Two channels on purpose: systemMessage reaches the USER; hookSpecificOutput
// .additionalContext reaches the MODEL (CC ≥2.1.163) so it can verify/redact
// in-turn instead of the warning dying on screen (CG-05). Still non-blocking.
export function buildStopResponse(hits: string[]): {
  systemMessage: string;
  hookSpecificOutput: { hookEventName: "Stop"; additionalContext: string };
} | null {
  if (hits.length === 0) return null;
  const list = hits.map((h) => `  - ${h}`).join("\n");
  return {
    systemMessage:
      `[security-gate] Potential secret(s) in recently modified files:\n${list}\n` +
      `Review, then remove and rotate/revoke before committing.`,
    hookSpecificOutput: {
      hookEventName: "Stop",
      additionalContext:
        `[security-gate] Suspected secret(s) at:\n${list}\n` +
        `Before continuing: Read each locus, verify whether it is a real credential; ` +
        `if real, redact it and tell the user to rotate/revoke it. If a false positive, say so explicitly.`,
    },
  };
}

// Stop can re-fire when a stop hook's additionalContext keeps the turn going;
// without this guard the gate is stateless and re-warns the same hits in a loop
// stop_hook_active=true marks that continuation, skip everything.
export function shouldSkipStopHook(payload: unknown): boolean {
  return (
    typeof payload === "object" &&
    payload !== null &&
    (payload as { stop_hook_active?: unknown }).stop_hook_active === true
  );
}

// When the human's latest prompt arrived, in ms; null when it is outside the tail. Files a
// background agent wrote before its notification belong to this turn's work, and the
// notification's own timestamp would hide them from the scan.
export function turnStartedAt(jsonl: string): number | null {
  for (const line of jsonl.split("\n").reverse()) {
    let e: { isSidechain?: boolean; timestamp?: string };
    try {
      e = JSON.parse(line);
    } catch {
      continue;
    }
    if (e.isSidechain || userPromptOf(e) === null || !isHumanOrigin(e)) continue;
    const at = Date.parse(e.timestamp ?? "");
    return Number.isNaN(at) ? null : at;
  }
  return null;
}

// One warning per session and line: 721 of 786 warnings in 45 days repeated lines the session had
// already answered for, and each one costs a model turn. Per file it keeps the hashes warned about
// that are still there, so a line removed and put back warns again, and so does one more copy.
// Without a session id nothing is remembered. `continuation`: the Stop after a warning, which only
// forgets what the model has just removed.
export async function scanUnseen(files: string[], session: unknown, continuation = false, dir = join(tmpdir(), "poneglyph-secrets")): Promise<string[]> {
  const id = typeof session === "string" ? session.replace(/[^\w-]/g, "") : "";
  if (!id) return continuation ? [] : (await Promise.all(files.map(scanFile))).flat();
  const file = join(dir, `${id}.json`);
  let warned: Record<string, string[]> = {};
  try {
    warned = JSON.parse(readFileSync(file, "utf8")) as Record<string, string[]>;
  } catch { /* first warning of this session */ }
  const before = JSON.stringify(warned);
  const hits: string[] = [];
  const fresh = new Set(continuation ? [] : files.map((f) => resolve(f)));
  for (const path of new Set([...Object.keys(warned), ...fresh])) {
    const left = [...(warned[path] ?? [])];
    warned[path] = [];
    for (const { at, mark } of await secretLines(path)) {
      const known = left.indexOf(mark);
      if (known >= 0) left.splice(known, 1);
      else if (fresh.has(path)) hits.push(at);
      else continue;
      warned[path].push(mark);
    }
    if (!warned[path].length) delete warned[path];
  }
  try {
    if (JSON.stringify(warned) !== before) {
      mkdirSync(dir, { recursive: true, mode: 0o700 });
      writeFileSync(file, JSON.stringify(warned));
    }
  } catch { /* the warning still goes out, and repeats */ }
  return hits;
}

async function main(): Promise<void> {
  try {
    const raw = await readHookStdin();
    if (!raw.trim()) process.exit(0);

    let payload: { transcript_path?: string; session_id?: string } = {};
    try {
      payload = JSON.parse(raw) as typeof payload;
    } catch {
      // best-effort, unparseable payload → run with defaults
    }
    if (shouldSkipStopHook(payload)) { // re-entry guard
      await scanUnseen([], payload.session_id, true);
      process.exit(0);
    }

    let text = "";
    try {
      if (payload.transcript_path) text = readTranscriptTail(payload.transcript_path);
    } catch {
      // best-effort, transcript unavailable/unreadable → full secret scan
    }
    const files = await filesChangedSince(await getModifiedFiles(), turnStartedAt(text));
    const response = buildStopResponse(await scanUnseen(files, payload.session_id));
    if (response) process.stdout.write(JSON.stringify(response) + "\n");
  } catch {
    // best-effort, never block
  }

  process.exit(0);
}

if (import.meta.main) {
  main();
}
