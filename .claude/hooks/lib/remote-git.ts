// Logic of the remote-git-gate hook (entrypoint: ../remote-git-gate.ts, which loads this module
// lazily so that a failed import still fails closed).
//
// Why: permissions.ask rules prompted on every local revert (`git checkout -- f`) even in
// bypass sessions, and an ask rule can never be silenced by an explicit request: "a matching ask
// rule still prompts even when the hook returned allow" (code.claude.com/docs/en/permissions).
// Oriol's contract: local git runs freely, except the few losses in `permissions.ask`; `git push`, `gh pr create` and `gh pr merge` need his
// this-turn ask (CLAUDE.md §Hard rules) and then run without a prompt. A force push or a remote
// branch delete needs him to say so in words; a plain "haz push" does not cover it.
//
// Both error directions are tuned to land on DENY: a false deny costs Oriol one reply, a false
// allow publishes. So detection over-matches (`echo git push` is denied). Authorization takes an
// order in the prompt, a reply that opens with assent to an offer of the action, or an
// AskUserQuestion answer that names it; never a bare mention, a quote or a question.
//
// Known holes: git and gh aliases defined before the session (`git p`), commands built in an
// earlier call or run from a script file or another language, a command handed as quoted text to
// a shell, a wrapper or a git setting (`echo … | sh`, `env -S`, `-c core.pager=`), git options that run a command (`git grep -O`, `--upload-pack`),
// `GIT_*` command variables, names built at run time (`${IFS}`, `$(printf …)`), `gh api` writes other than a merge,
// `gh pr close/comment`, `gh release`, `npm publish`, sessions with hooks disabled (`--bare`), and
// any agent that types into a Claude terminal: its prompt is recorded as human.
import { spawnSync } from "node:child_process";
import { homedir } from "node:os";
import { resolve } from "node:path";
import { foldText } from "./language";
import { reviewRefusal, stampDir } from "./review-stamp";
import { isHumanOrigin, questionAnswers, queuedPromptOf, readTranscriptTail, tag, userPromptOf } from "./transcript";

export type RemoteAction = "push" | "push-force" | "pr-create" | "pr-merge";

export interface Word {
  text: string; // quotes removed
  raw: boolean; // at least one unquoted character
}

const SEPARATORS = new Set([";", "&", "|", "\n", "(", ")", "{", "}"]);
const INTERPRETERS = new Set(["bash", "sh", "zsh", "dash", "ksh", "pwsh", "powershell", "cmd"]);
const EVALUATORS = new Set(["eval", "iex", "invoke-expression"]);
const REMOTE_HINT = /\bpush\b|\bgh(?:\.exe)?\b[\s\S]*\bpr\b/i;

// Left-to-right and quote-aware: stripping quoted spans with a regex loses a command after an
// apostrophe (`-m "don't" && git push … 'x'`). Returns the statements as word lists,
// plus text that a shell will execute later: `$(…)` or backticks inside double quotes,
// backtick spans, and heredoc bodies.
// `escapes`: read `\"` inside double quotes as bash does. PowerShell closes the string there
// (`"C:\repo\"`), so a guard that must not miss a command takes both (`readings`).
export function tokenize(command: string, escapes = false): { statements: Word[][]; nested: string[] } {
  const nested: string[] = [];
  const src = extractHeredocs(command.replace(/\r\n/g, "\n").replace(/\\\n|`\n/g, " "), nested);
  const statements: Word[][] = [];
  let words: Word[] = [];
  let text = "";
  let raw = false;
  let inWord = false;
  const endWord = () => {
    if (inWord) words.push({ text, raw });
    text = "";
    raw = false;
    inWord = false;
  };
  const endStatement = () => {
    endWord();
    if (words.length) statements.push(words);
    words = [];
  };
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (c === " " || c === "\t") endWord();
    else if (SEPARATORS.has(c)) endStatement();
    else if (c === "'" || c === '"') {
      let close = src.indexOf(c, i + 1);
      while (escapes && c === '"' && close !== -1 && /(?<!\\)(?:\\\\)*\\$/.test(src.slice(i + 1, close))) close = src.indexOf(c, close + 1);
      const end = close === -1 ? src.length : close;
      const quoted = src.slice(i + 1, end);
      const body = escapes && c === '"' ? quoted.replace(/\\"/g, '"') : quoted;
      if (c === '"' && /\$\(|`/.test(body)) nested.push(...substitutions(body));
      text += body;
      inWord = true;
      i = end;
    } else if (c === "`") {
      const close = src.indexOf("`", i + 1);
      if (close === -1) continue;
      nested.push(src.slice(i + 1, close));
      endStatement();
      i = close;
    } else if (c === "\\" && i + 1 < src.length && !/[A-Za-z0-9]/.test(src[i + 1])) {
      // An escape, but never before a letter: `C:\tools\git.exe` is a PowerShell path.
      text += src[++i];
      raw = inWord = true;
    } else {
      text += c;
      raw = inWord = true;
    }
  }
  endStatement();
  return { statements, nested };
}

// The statements of both readings of `\"`: `git commit -m "fix \"x\"" && git push` hides its push
// in the one that closes the string there.
function readings(command: string): ReturnType<typeof tokenize> {
  const plain = tokenize(command);
  if (!command.includes('\\"')) return plain;
  const bash = tokenize(command, true);
  return { statements: [...plain.statements, ...bash.statements], nested: [...plain.nested, ...bash.nested] };
}

// A backslash-escaped backtick inside double quotes is a literal, not a substitution.
function substitutions(body: string): string[] {
  return [...body.matchAll(/\$\(([\s\S]*?)\)|(?<!\\)`([\s\S]*?)(?<!\\)`/g)].map((m) => m[1] ?? m[2]);
}

// A heredoc body is data (`cat <<EOF`) unless it feeds a shell; either way it leaves the command
// text, and the body goes to `nested` when its opening line names an interpreter. Without a
// closing delimiter (`$((1<<x))`) nothing is removed.
function extractHeredocs(src: string, nested: string[]): string {
  const lines = src.split("\n");
  const out: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    out.push(lines[i]);
    const m = /<<(-?)\s*(['"]?)([A-Za-z_][\w.-]*)\2/.exec(lines[i].replace(/<<</g, ""));
    if (!m) continue;
    let end = i + 1;
    while (end < lines.length && (m[1] ? lines[end].trim() : lines[end]) !== m[3]) end++;
    if (end === lines.length) continue;
    const feedsShell = lines[i].split(/[\s|;&(]+/).some((w) => INTERPRETERS.has(commandName(w)) || EVALUATORS.has(commandName(w)));
    if (feedsShell) nested.push(lines.slice(i + 1, end).join("\n"));
    i = end;
  }
  return out.join("\n");
}

// `\git`, `C:/Program Files/Git/cmd/git.exe` and `GIT` all run git, and bash runs `g\h` as gh.
function commandName(word: string): string {
  const bare = word.replace(/\\/g, "").toLowerCase();
  if (bare === "git" || bare === "gh") return bare;
  return word.replace(/^\\/, "").split(/[\\/]/).pop()!.replace(/\.exe$/i, "").toLowerCase();
}

const ASSIGNMENT = /^[A-Za-z_]\w*=/;

// The word a statement runs: the first one after its `VAR=value` prefix.
function commandIndex(words: Word[]): number {
  let i = 0;
  while (i < words.length && words[i].raw && ASSIGNMENT.test(words[i].text)) i++;
  return i;
}

// The value of `--name=x`, `-nx`, `-n=x`, or of `-n x` / `--name x` (then the next word is consumed).
function optionValue(rest: string[], k: number, names: string[]): [value: string | undefined, consumed: number] {
  const word = rest[k];
  for (const n of names) {
    if (word === n) return [rest[k + 1], 1];
    if (n.startsWith("--") ? word.startsWith(`${n}=`) : word.startsWith(n)) return [word.slice(n.length).replace(/^=/, ""), 0];
  }
  return [undefined, 0];
}

// `gh api` writes when its method is not GET or it sends fields, a body or a GraphQL query.
function apiWrites(rest: string[]): boolean {
  for (let k = 0; k < rest.length; k++) {
    const [method] = optionValue(rest, k, ["-X", "--method"]);
    if (method !== undefined && method.toUpperCase() !== "GET") return true;
    if (/^(?:-[fF]|--field|--raw-field|--input)/.test(rest[k]) || rest[k] === "graphql") return true;
  }
  return false;
}

const GIT_VALUE_OPTIONS = new Set(["-C", "-c", "--git-dir", "--work-tree", "--namespace", "--config-env", "--super-prefix"]);
const FORCE_WORD = /^(?:--force(?:-with-lease|-if-includes)?(?:=.*)?|--mirror|--delete|--prune|-(?!-)[a-zA-Z]*[fd][a-zA-Z]*|\+.+|:.+)$/;
// `git -c remote.origin.push=+refs/heads/*:refs/heads/*` or `remote.x.mirror=true` rewrite history.
const FORCE_CONFIG = /^remote\..+\.(?:push=\+|mirror=)/i;

// The git at `words[i]`: where its subcommand sits, after the global options, and its `-c` values.
function gitSubcommand(words: Word[], i: number): { j: number; configs: string[] } {
  const configs: string[] = [];
  let j = i + 1;
  for (; j < words.length && words[j].text.startsWith("-"); j++) {
    if (!GIT_VALUE_OPTIONS.has(words[j].text)) continue;
    if (words[j].text === "-c") configs.push(words[j + 1]?.text ?? "");
    j++;
  }
  return { j, configs };
}

// The actions of one statement, reading from every word that runs git or gh. The subcommand is
// the first non-option word after the global options, so a quoted `"push"` still counts and
// `git commit -m 'push the button'` does not.
function statementActions(words: Word[], found: Set<RemoteAction>): void {
  for (let i = 0; i < words.length; i++) {
    const name = commandName(words[i].text);
    if (name === "git") {
      const { j, configs } = gitSubcommand(words, i);
      const force = configs.some((c) => FORCE_CONFIG.test(c));
      let sub: string | undefined = words[j]?.text;
      if (sub === "subtree") sub = words.slice(j + 1).find((w) => !w.text.startsWith("-"))?.text;
      if (sub !== "push") continue;
      if (force || words.slice(j + 1).some((w) => FORCE_WORD.test(w.text) || FORCE_CONFIG.test(w.text))) found.add("push-force");
      else found.add("push");
    } else if (name === "gh") {
      const rest = words.slice(i + 1).map((w) => w.text);
      const plain = rest.filter((w, k) => !w.startsWith("-") && !/^(?:-R|--repo)$/.test(rest[k - 1] ?? ""));
      // A merge through the API (`…/merge`, `mergePullRequest`) is a merge.
      if (plain[0] === "api" && apiWrites(rest) && rest.some((w) => /\/merge\/?$|merge\w*pullrequest|pullrequestautomerge/i.test(w))) found.add("pr-merge");
      if (plain[0] !== "pr") continue;
      if (plain[1] === "create" || plain[1] === "new") found.add("pr-create");
      if (plain[1] === "merge") found.add("pr-merge");
    }
  }
}

// An alias body: `!cmd` runs in a shell, anything else is a subcommand of `tool`.
const aliasBody = (tool: string, value: string) => (value.startsWith("!") ? value.slice(1) : `${tool} ${value}`);

// Commands git itself runs: alias definitions (`-c alias.x=…`, `git config alias.x …`),
// `submodule foreach`, `rebase --exec` and `bisect run`.
function gitNested(words: Word[], i: number, nested: string[]): void {
  const { j, configs } = gitSubcommand(words, i);
  for (const c of configs) {
    const alias = /^alias\.[^=]+=([\s\S]*)$/i.exec(c);
    if (alias) nested.push(aliasBody("git", alias[1]));
  }
  const sub = words[j]?.text;
  const rest = words.slice(j + 1).map((w) => w.text);
  if (sub === "config") {
    const k = rest.findIndex((w) => /^alias\./i.test(w));
    if (k !== -1 && rest[k + 1] !== undefined) nested.push(aliasBody("git", rest[k + 1]));
  }
  if (sub === "submodule" && rest.includes("foreach")) nested.push(rest.slice(rest.indexOf("foreach") + 1).filter((w) => !w.startsWith("--")).join(" "));
  if (sub === "rebase") for (let k = 0; k < rest.length; k++) nested.push(...[optionValue(rest, k, ["-x", "--exec"])[0]].filter((v): v is string => v !== undefined));
  if (sub === "bisect" && rest[0] === "run") nested.push(rest.slice(1).join(" "));
}

const runnable = (word: string) => {
  const name = commandName(word);
  return name === "git" || name === "gh" || INTERPRETERS.has(name) || EVALUATORS.has(name);
};

// `bash -c "…"`, `pwsh -Command "…"`, `cmd /c …`, `eval "…"`, `iex '…'` run their argument. A value
// assigned in the command that starts with a command (`M="gh pr merge 1"; $M`) may run as `$M`,
// and an alias definition runs its body later: both are read as the command they hold.
export function nestedOf(words: Word[], nested: string[]): void {
  for (let i = 0; i < words.length; i++) {
    const name = commandName(words[i].text);
    if (EVALUATORS.has(name)) nested.push(words.slice(i + 1).map((w) => w.text).join(" "));
    if (INTERPRETERS.has(name)) {
      const flag = words.findIndex((w, k) => k > i && /^(?:-[a-z]*c|-command|\/c)$/i.test(w.text));
      if (flag !== -1) nested.push(words.slice(flag + 1).map((w) => w.text).join(" "));
    }
    if (words[i].raw && ASSIGNMENT.test(words[i].text)) {
      const value = words[i].text.slice(words[i].text.indexOf("=") + 1);
      if (runnable(value.trim().split(/\s+/)[0] ?? "")) nested.push(value);
    }
    if (name === "git") gitNested(words, i, nested);
    if (name === "gh" && words[i + 1]?.text === "alias" && words[i + 2]?.text === "set") {
      const opts = words.slice(i + 3).map((w) => w.text);
      const body = opts.filter((w) => !w.startsWith("-"))[1];
      if (body !== undefined) nested.push(opts.some((w) => /^(?:-s|--shell)$/.test(w)) ? body : aliasBody("gh", body));
    }
  }
}

// Pure. Which remote actions does this shell command perform?
export function remoteActions(command: string, depth = 0): RemoteAction[] {
  const found = new Set<RemoteAction>();
  const { statements, nested } = readings(command);
  for (const words of statements) {
    statementActions(words, found);
    nestedOf(words, nested);
  }
  for (const body of nested) {
    const inner = depth < 3 ? remoteActions(body, depth + 1) : [];
    for (const a of inner) found.add(a);
    // Too deep or unparsed but remote-looking: demand the strictest wording.
    if (!inner.length && REMOTE_HINT.test(body)) found.add("push-force");
  }
  return [...found];
}

// `rm` with a recursive and a force flag, read like `remoteActions`: quotes respected, nested
// shells (`bash -c`, `eval`, `$(…)`, a heredoc into a shell) to three levels, and a runner in
// front (`sudo -u me rm`, `xargs rm`). For agents that run commands unasked (native-hook.ts).
// A guard against the honest shortcut, not a boundary: a script or `find -delete` passes.
const RUNNERS = new Set(["sudo", "doas", "command", "exec", "nohup", "env", "xargs", "time", "nice"]);
export function recursiveRemoval(command: string, forced = true, depth = 0): boolean {
  const { statements, nested } = readings(command);
  const bodies = [...nested];
  for (const words of statements) {
    nestedOf(words, bodies);
    const first = commandIndex(words);
    const texts = words.slice(first).map((w) => w.text);
    const at = RUNNERS.has(commandName(texts[0] ?? "")) ? texts.findIndex((w) => commandName(w) === "rm") : commandName(texts[0] ?? "") === "rm" ? 0 : -1;
    if (at < 0) continue;
    let recursive = false;
    let force = false;
    for (const word of texts.slice(at + 1)) {
      if (word === "--") break;
      if (word === "--recursive") recursive = true;
      else if (word === "--force") force = true;
      else if (/^-[a-zA-Z]+$/.test(word)) {
        recursive ||= /[rR]/.test(word);
        force ||= word.includes("f");
      }
    }
    if (recursive && (force || !forced)) return true;
  }
  return depth < 3 && bodies.some((body) => recursiveRemoval(body, forced, depth + 1));
}

// The files that commands which print a file (`cat`, `head`, `grep`) name in this command, read with
// the same nesting. For a host whose file rules do not reach its shell (native-hook.ts, agy). A
// search pattern is not a file: `grep secret src` reads `src`. A guard, not a boundary: a script,
// `git show HEAD:.env`, a wildcard, or a recursive search over a folder passes.
const PRINTERS = new Set(["cat", "bat", "less", "more", "head", "tail", "nl", "tac", "strings", "xxd", "od", "hexdump", "base64"]);
const SEARCHERS = new Set(["grep", "egrep", "fgrep", "rg", "sed", "awk", "jq"]);
const PATTERN_OPTION = /^(?:-[a-zA-Z]*[ef]|--regexp(?:=.*)?|--file(?:=.*)?|--expression(?:=.*)?)$/;
export function printedFiles(command: string, depth = 0): string[] {
  const { statements, nested } = readings(command);
  const bodies = [...nested];
  const files: string[] = [];
  for (const words of statements) {
    nestedOf(words, bodies);
    const texts = words.slice(commandIndex(words)).map((w) => w.text);
    const at = RUNNERS.has(commandName(texts[0] ?? "")) ? texts.findIndex((w) => PRINTERS.has(commandName(w)) || SEARCHERS.has(commandName(w))) : 0;
    const name = commandName(texts[at] ?? "");
    if (!PRINTERS.has(name) && !SEARCHERS.has(name)) continue;
    const rest = texts.slice(at + 1);
    const named = rest.filter((w) => !w.startsWith("-")).map((w) => w.replace(/^\d*[<>]+/, "")).filter(Boolean);
    files.push(...(SEARCHERS.has(name) && !rest.some((w) => PATTERN_OPTION.test(w)) ? named.slice(1) : named));
  }
  return depth < 3 ? [...files, ...bodies.flatMap((body) => printedFiles(body, depth + 1))] : files;
}

// A git hook is never skipped, asked or not (CLAUDE.md §Hard rules). The shapes read here:
// `--no-verify` on the git commands that run hooks, `git commit -n`, a hook manager's off switch
// (`SKIP=…`, `HUSKY=0`, `HUSKY_SKIP_HOOKS=…`, `LEFTHOOK=0`) that reaches a command that runs hooks,
// a `core.hooksPath` override, `pre-commit uninstall` and a hook file removed, moved or made
// non-executable, through the same nesting as `remoteActions`. A guard against the honest
// shortcut, not a boundary: what it cannot see is listed in rules/paths/hooks.md (3).
const HOOKED = new Set(["commit", "push", "merge", "pull", "rebase", "cherry-pick", "am"]);
// An off switch also silences the hooks of commands that take no `--no-verify`.
const ENV_REACHED = new Set([...HOOKED, "checkout", "switch", "revert"]);
// Their next word is a value («-m "--no-verify"» is a message), never a flag.
const MESSAGE_OPTIONS = new Set(["-m", "--message", "-F", "--file", "-C", "-c", "-t", "--template", "--author", "--date", "--trailer"]);
const BYPASS_ENV = /^(?:\$env:)?(?:SKIP=.+|HUSKY=0|HUSKY_SKIP_HOOKS=.+|LEFTHOOK=0)$/i;
// They set it for every later statement; a prefix or `env` only for its own.
const EXPORTERS = new Set(["export", "declare", "typeset"]);
const HOOK_FILE = /(?:^|[\\/])\.git[\\/]hooks(?:[\\/]|$)/;
const HOOK_REMOVERS = new Set(["rm", "mv", "unlink", "rmdir", "del", "erase", "rd", "ri", "move", "mi", "ren", "rni", "remove-item", "move-item", "rename-item"]);
// `chmod -x`, `a=rw`, `644`: a mode that leaves the file without its exec bit.
const dropsExec = (mode: string) => /^0?[0246]{3}$/.test(mode) || mode.split(",").some((clause) => /^[ugoa]*(?:-[a-zA-Z]*x|=[rwst]*)$/.test(clause));
// Git takes a unique prefix of a long option.
const abbreviates = (word: string, flag: string, least: number) => word.length >= least && flag.startsWith(word);

// Commands that never run their arguments.
const DATA_COMMANDS = new Set(["rg", "grep", "egrep", "fgrep", "git", "echo", "printf", "jq", "cat", "wc", "which", "head", "tail", "ls"]);

// `seen.env`: an earlier statement exported an off switch, so it reaches this one.
function statementBypass(words: Word[], seen: { env: boolean }, depth: number): boolean {
  const first = commandIndex(words);
  const name = commandName(words[first]?.text ?? "");
  const texts = words.map((w) => w.text);
  // A reader only prints its words: `echo git commit -n` runs nothing.
  if (name !== "git" && DATA_COMMANDS.has(name)) return false;
  if (texts.some((w, k) => /^pre[-_]commit(?:\.exe)?$/i.test(commandName(w)) && texts.slice(k + 1).includes("uninstall"))) return true;
  if (texts.some((w) => HOOK_FILE.test(w)) && (HOOK_REMOVERS.has(name) || (name === "chmod" && texts.some(dropsExec)))) return true;
  const sets = texts.some((w) => BYPASS_ENV.test(w));
  const own = sets && ((first > 0 && first < words.length) || name === "env");
  let reached = false;
  for (let i = 0; i < words.length; i++) {
    if (commandName(words[i].text) !== "git") continue;
    const { j, configs } = gitSubcommand(words, i);
    if (configs.some((c) => /^core\.hookspath=/i.test(c)) || /--config-env[= ]core\.hookspath=/i.test(texts.slice(i + 1, j).join(" "))) return true;
    const sub = words[j]?.text ?? "";
    const rest = texts.slice(j + 1);
    // `git config [--get|--unset] core.hooksPath` reads or resets: a write has a value after the key and no such flag.
    const key = rest.findIndex((w) => /^core\.hookspath$/i.test(w));
    if (sub === "config" && key !== -1 && rest[key + 1] !== undefined && !rest.slice(0, key).some((w) => /^(?:--)?(?:get|unset)/.test(w))) return true;
    if (ENV_REACHED.has(sub)) {
      if (seen.env) return true;
      reached = true;
    }
    if (!HOOKED.has(sub)) continue;
    // After `--` every word is a path.
    for (let k = 0; k < rest.length && rest[k] !== "--"; k++) {
      if (MESSAGE_OPTIONS.has(rest[k])) k++;
      else if (abbreviates(rest[k], "--no-verify", 9)) return true;
      // In a short group, an option with a value ends it (`-mn`).
      else if (sub === "commit" && (abbreviates(rest[k], "--no-post-rewrite", 9) || /^-[^-mCcFtSu]*n/.test(rest[k]))) return true;
    }
  }
  if (sets && (EXPORTERS.has(name) || texts.some((w) => /^\$env:/i.test(w)))) seen.env = true;
  if (!own) return false;
  if (reached) return true;
  // `SKIP=tests bash -c 'git commit'`: the prefix reaches what its own statement runs.
  const bodies: string[] = [];
  nestedOf(words, bodies);
  return depth < 3 && bodies.some((body) => hookBypasses(body, depth + 1, { env: true }));
}

// Pure. Does this shell command skip a git hook? Statements are read in order: an off switch
// exported after the commit reaches nothing.
export function hookBypasses(command: string, depth = 0, seen = { env: false }): boolean {
  const { statements, nested } = readings(command);
  for (const words of statements) {
    if (statementBypass(words, seen, depth)) return true;
    const bodies: string[] = [];
    nestedOf(words, bodies);
    if (depth < 3 && bodies.some((body) => hookBypasses(body, depth + 1, seen))) return true;
  }
  return depth < 3 && nested.some((body) => hookBypasses(body, depth + 1, seen));
}

// An order, not a mention: "arregla el push al array", "voy a mergear" or "Explícame gh pr merge."
// must not authorize anything. Both texts are folded first (no accents, lower case), so «mérgeala»
// and «súbelo» need no accented variants. Quoted, code and pasted spans leave the prompt before
// matching. The verbs cover dictation and conjugation the user really sends: «hacer pus»,
// «abrir la PR» after another order, «mergearla», «commit y el push», «comnit push merge».
const ORDER = String.raw`(?:haz|hacer|hazme|haga|ejecuta|lanza|do|run|vamos\s+a\s+\w+)`;
const PUSH_WORD = String.raw`(?:push|pus|puch)`;
const PR = String.raw`(?:prs?|pull requests?)`;
// An article, a count or both: «las 2 PR», «las dos PR», «both PRs».
const ARTICLE = String.raw`(?:(?:la|las|una|unas|el|los|esta|estas|the|this|these|a)(?:\s+(?:\d+|dos|tres|ambas))?|\d+|dos|tres|ambas|both|two)`;
// `--force` counts only as part of a push order: «explícame --force» or «npm i --force» name
// another thing. No conjunction or negation may sit between the push and it.
const NEXT_ORDER = String.raw`(?:^\s*|[.!;:,\n]\s*|\b(?:y|e|and|luego|then|commit|please|ok|vale|si|yes)\s+)`;
const FORCED_GAP = String.raw`(?:(?!(?:y|e|and|luego|then|que|si|if|no|not|sin|nunca|never|without|pero|but|en|evita\w*|quita\w*|salvo|excepto|menos|instead|rather|except|avoid\w*)\b)[^\s,;!]*[^\s,;!.]\s+){0,8}?`;
// The flag may come after what is pushed («haz push de la rama --force»). The bare word counts only
// right after the push or after «con»: «haz push de la rama force-update» names a branch.
const FORCED = String.raw`(?:${FORCED_GAP}(?:(?:con|with)\s+)?--force(?:-with-lease|-if-includes)?|(?:${FORCED_GAP}(?:con|with)\s+)?(?:force(?:-with-lease|-if-includes)?|forzad[oa]|forzando))(?![-\w])`;
// «git push --force es peligroso» says something about it and orders nothing.
const NO_REMARK = String.raw`(?!\s+(?:es|esta|son|seria|puede|is|are|was|would|can)\b)`;
const INTENT: Record<RemoteAction, RegExp> = {
  push: new RegExp(
    [
      String.raw`\b${ORDER}\s+(?:(?:el|un|the|a)\s+)?(?:git\s+)?${PUSH_WORD}\b`,
      String.raw`^\s*(?:git\s+)?push\s*[.!]*\s*$`,
      String.raw`\bpush(?:ea|eas|eame|ealo|eala|ealos|ealas|ear)\b`,
      String.raw`\bpush\s+(?:it|this|that|now|ya)\b`,
      String.raw`\b(?:y|e|and|then|luego)\s+(?:el\s+)?push\b`,
      String.raw`\bsube\w*\s+(?:(?:la|las|los|el)\s+)?(?:rama|cambios?|commits?)\b`,
      String.raw`\bsube\w*\s+(?:a|al)\s+(?:origin|remoto|github)\b`,
      String.raw`\b(?:deja|dejemos)(?:l[oa]s?)?\s+(?:todo\s+)?subid[oa]s?\b`,
    ].join("|"),
    "giu",
  ),
  "push-force": new RegExp(
    [
      String.raw`(?:\b${ORDER}\s+(?:(?:el|un|the|a)\s+)?(?:git\s+)?${PUSH_WORD}|\bpushe(?:a|ame|alo|ala|alos|alas|ar)|${NEXT_ORDER}(?:git\s+)?${PUSH_WORD})\s+${FORCED}${NO_REMARK}`,
      String.raw`(?:\b${ORDER}\s+(?:(?:el|un|the|a)\s+)?|${NEXT_ORDER})force[- ]push\b${NO_REMARK}`,
      String.raw`\b(?:forza\w*|fuerza)\s+(?:el\s+)?push\b`,
      String.raw`${NEXT_ORDER}(?:borra(?:la|las)?|delete)\s+(?:(?:la|las|esa|esas|the)\s+)?(?:\d+\s+)?(?:ramas?\s+remotas?|remote\s+branch(?:es)?)\b`,
    ].join("|"),
    "giu",
  ),
  "pr-create": new RegExp(
    [
      String.raw`\b(?:crea|abre|haz|monta|create|open|make)\w*\s+(?:${ARTICLE}\s+)?${PR}\b`,
      // An infinitive that opens the message is an order only when nothing follows it but the next order.
      String.raw`^\s*(?:abrir|crear|montar)\w*\s+(?:${ARTICLE}\s+)?${PR}(?=\s*(?:[.!,;]|$|\b(?:y|e|and|luego)\b))`,
      String.raw`(?:,\s*|\b(?:y|e|and|luego)\s+|\bvamos\s+a\s+)(?:abrir|crear|montar)\w*\s+(?:${ARTICLE}\s+)?${PR}\b`,
    ].join("|"),
    "giu",
  ),
  "pr-merge": new RegExp(
    [
      String.raw`\b(?:mergea|fusiona|merge)\w*\s+(?:${ARTICLE}\s+)?${PR}\b`,
      String.raw`\bmergea(?:la|lo|las|los)?\b|\bmergear(?:la|lo|las|los)\b`,
      String.raw`\b(?:haz|hacer|hazme|do)\s+(?:(?:el|un|the|a)\s+)?merge\b`,
      String.raw`\bmerge\s+it\b`,
      String.raw`\b(?:y|e|and|then|luego)\s+merge\b`,
    ].join("|"),
    "giu",
  ),
};
// A list of orders headed by a commit or a push order: «haz commit, push y merge», «comnit push
// merge», «haz el push y pr». Each item counts. A list with no such head («la protección de
// push, merge») is a mention.
const LIST = new RegExp(String.raw`(?:\bcomm?n?it\w*|\b${ORDER}\s+(?:(?:el|un|the|a)\s+)?(?:git\s+)?${PUSH_WORD})(?:(?:\s*,\s*|\s+(?:y|e|and|then|luego)\s+|\s+)(?:(?:el|la|las|una|un)\s+)?(?:${PUSH_WORD}|${PR}|merge\w*)\b)+`, "giu");
const LIST_ITEM: Record<Exclude<RemoteAction, "push-force">, RegExp> = {
  push: new RegExp(String.raw`\b${PUSH_WORD}\b`, "iu"),
  "pr-create": new RegExp(String.raw`\b${PR}\b`, "iu"),
  "pr-merge": /\bmerge/iu,
};
// «mergea dev en mi rama», «haz merge de main»: a local merge publishes nothing, so it leaves the
// text before any order is looked for. Told by what is merged (a base branch) or by where to (the
// user's own branch); a phrase that names a PR is never one.
const LOCAL_MERGE = new RegExp(
  String.raw`\b(?:merg\w*|fusion\w*)(?:\s+(?:(?:de|con|from|with)\s+)?(?:(?:la|the)\s+)?(?:(?:rama|branch)\s+)?(?:(?:(?:los|the)\s+)?(?:cambios|changes|commits)\s+(?:de|from)\s+)?(?:origin\/)?(?:dev|develop|main|master)\b|(?:(?!\b(?:y|e|and|luego|then|prs?|pull)\b)[^,.;!?\n])*?\s(?:en|a|con|sobre|in|into|to|with)\s+(?:(?:mi|tu|esta|my|your|this)\s+(?:rama|branch)|la\s+rama\s+(?:actual|local)|the\s+(?:current|local)\s+branch|local)\b)`,
  "giu",
);
// What Claude offers in first person, as a question or not: «¿Hago push?», «la subo y abro la PR».
const OFFER: Record<Exclude<RemoteAction, "push-force">, RegExp> = {
  push: /\b(?:hago|hacemos|lanzo)\s+(?:(?:el|un)\s+)?push\b|\bpush(?:eo|eamos)\b|\bsubo\s+(?:(?:la|las|los|el)\s+)?(?:rama|cambios?|commits?)\b|\bsubo\s+(?:a|al)\s+(?:origin|remoto|github)\b|\b(?:shall|should|can) i push\b/giu,
  "pr-create": new RegExp(String.raw`\b(?:abro|creo|monto|abrimos|creamos|hago)\s+(?:${ARTICLE}\s+)?${PR}\b|\b(?:shall|should|can) i (?:open|create) (?:a|the) ${PR}\b`, "giu"),
  "pr-merge": /\b(?:mergeo|mergeamos|fusiono)\b|\bhago\s+(?:el\s+)?merge\b|\b(?:shall|should|can) i merge\b/giu,
};
// Words that name the action at all. A negated one in the prompt vetoes assent («sí, pero sin push»).
const NAMES: Record<Exclude<RemoteAction, "push-force">, RegExp> = {
  push: /\b(?:push\w*|pus|sub(?:e|ir|elo|ela|elos|elas|irlo|irla|irlos|irlas|o|amos|imos))\b/giu,
  "pr-create": new RegExp(String.raw`\b${PR}\b`, "giu"),
  "pr-merge": /\b(?:merg\w*|fusion\w*)\b/giu,
};
// An AskUserQuestion answer made only of action words («Push y PR», «Mergear») names its choice;
// one that opens with assent is read by ANSWER_ASSENT below.
const ANSWER_WORD = /^(?:push\w*|pus|sub\w*|abr\w*|cre\w*|prs?|pull|requests?|merg\w*|fusion\w*|haz|hacer|y|e|and|then|luego|la|las|el|los|una|un|the|a|si|yes|ok|rama|cambios?|ya|ahora|now)$/u;
const NEGATION_BEFORE = /\b(?:no|sin|nunca|ni|don'?t|do not|never|without|antes\s+de|todavia\s+no|aun\s+no|before|not\s+yet)\b(?:\s+\S+){0,3}\s*$/i;
const CLAUSE_START = /[\s\S]*(?:[,;.!\n]|\bpero\b|\bbut\b)/i;
const SENTENCE_START = /[\s\S]*(?:[;.!\n]|\bpero\b|\bbut\b)/i;
// «Do not comment on, approve, or merge the PR»: the negation reaches every item of an or-list.
const OR_ITEM = /(?:,\s*|\s)(?:or|nor|ni|o)\s+$/i;
const NEGATED_SENTENCE = /\b(?:no|not|don'?t|never|nunca|sin|without)\b/i;
// A question is not an order: "¿por qué hiciste push?" must not authorize one.
const QUESTIONS = /¿[^?]*\?|[^.!?\n]*\?/g;
const QUOTED = /```[\s\S]*?```|`[^`\n]*`|"[^"\n]*"|“[^”\n]*”|«[^»\n]*»|<pasted_content\b[\s\S]*?<\/pasted_content\b[^>]*>/g;
const AFFIRMATIVE = String.raw`(?:si|yes|dale|adelante|venga|vale|ok|okay|hazlo|go ahead|do it|claro|porfa|por favor|please)`;
// The reply's first clause is assent and nothing else: "sí", "sí, adelante. …", "adelante hazlo
// pero …". Not «si me refiero a…» (a conditional) nor «Sí, yo entiendo que…» (agreement).
const ASSENT = new RegExp(String.raw`^[\s¡!]*${AFFIRMATIVE}(?:[\s,!]+${AFFIRMATIVE})*[\s,!]*(?:$|[.;\n]|\b(?:pero|but)\b)`, "iu");
// «pero antes revisa…» defers everything; «pero antes de mergear» only negates the merge.
const DEFERS = /\b(?:pero|but)\s+(?:antes|primero|first)\b(?!\s+de\b)/i;
// An AskUserQuestion answer that opens with assent and names the action chooses it («Sí, push
// ahora»): no word list to keep up, unlike ANSWER_WORD. The assent is its own clause or sits right
// before the action or its verb, because folded «si pasan los tests, push» (if) reads like «sí». What follows
// it may put the action off or tie it to a condition («Sí, push después de revisar», «Sí, push si
// pasa el CI»); a final «luego» defers on both paths («push y luego PR» does not).
const ANSWER_ASSENT = new RegExp(String.raw`^[\s¡!]*${AFFIRMATIVE}(?:[\s,!]+${AFFIRMATIVE})*(?:\s*[,.;:!]|\s+(?=push|sub|prs?\b|pull|merg|fusion|haz\b|abre|crea))`, "iu");
const ANSWER_LATER = /\b(?:despues|mas\s+tarde|manana|cuando|luego\s+de|tras|en\s+cuanto|hasta|si|if|unless|until|later|tomorrow|when|after|once)\b/i;
// Inside a parenthesis only: «(sin merge)» narrows the label, «(no ahora)» and «(pero…)» take it back.
const ASIDE_REFUSES = /\b(?:pero|but|no|not|todavia|aun|yet)\b/i;

// In a prompt only a time puts an order off: «haz push si pasa el CI» is an order whose condition the
// agent checks. «esta mañana» and «por la mañana» are not tomorrow, and «los cambios de esta tarde»
// says which changes.
const DAY = String.raw`(?:lunes|martes|miercoles|jueves|viernes|sabado|domingo)`;
const WEEKDAY = String.raw`(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday)`;
const OTHER_TIME = new RegExp(
  [
    String.raw`(?<!\b(?:esta|la)\s)\bmanana\b`,
    String.raw`\bmas\s+tarde\b|(?<!\bde\s)\besta\s+(?:tarde|noche)\b`,
    String.raw`\bel\s+(?:proximo\s+)?${DAY}\b|\b(?:proxim[oa]\s+\w+|(?:semana|mes|${DAY})\s+que\s+viene)\b`,
    String.raw`\b(?:dentro\s+de|en)\s+(?:\d+|un[oa]?s?|dos|tres|media|un\s+par\s+de)\s*(?:minutos?|min|horas?|h|dias?|semanas?|rato|ratito)\b`,
    String.raw`\b(?:tomorrow|tonight|later)\b|\b(?:on|next)\s+(?:${WEEKDAY}|week|month)\b|\bin\s+(?:\d+|an?|two|three)\s+(?:minutes?|hours?|days?|weeks?|while)\b`,
    String.raw`\b(?:pero|but)\s+(?:(?:no|not)\s+(?:ahora|now|yet|todavia|aun)|(?:todavia|aun)\s+no)\b`,
    String.raw`\bluego\s*[.;!]?\s*$`,
  ].join("|"),
  "i",
);
// The rest of the same time («mañana por la mañana», «mañana a las 9»): no clause of its own.
const TIME_TAIL = /^(?:[\s,]*(?:por\s+la\s+\w+|a\s+las?\s+\S+|a\s+(?:primera|ultima)\s+hora|today|morning|mejor|sin\s+falta|porfa|por\s+favor|please|vale|ok|no))*/i;

// Drops what each sentence leaves for another time: the whole sentence («haz push y abre la PR
// mañana»), or from the time on when it opens a clause of its own («haz push y mañana mergeas»).
// In a reply (`assent`) a comma opens nothing: «sí, mañana por la mañana» says when.
function undeferred(text: string, assent = false): string {
  const opens = assent ? /\b(?:y|e|and|luego|then|que|porque|because)\s*$/i : /(?:,|\b(?:y|e|and|luego|then|que|porque|because))\s*$/i;
  return text
    // «haz push. Pero mañana» is one order. The dot of `config.ts` ends no sentence.
    .replace(/[.;!]\s+(?=(?:pero|but)\b)/gi, " ")
    .split(/(?<=[;!\n]|\.(?=\s|$))/)
    .map((sentence) => {
      const time = OTHER_TIME.exec(sentence);
      if (!time) return sentence;
      const before = sentence.slice(0, time.index);
      if (opens.test(before) && /\w/.test(sentence.slice(time.index + time[0].length).replace(TIME_TAIL, ""))) return before.replace(opens, "");
      // «haz push ahora y abre la PR más tarde»: what is for now stays.
      return /^(.*\b(?:ahora|now)\b.*?)(?:,|\b(?:y|e|and|luego|then)\b)/i.exec(before)?.[1] ?? " ";
    })
    .join("");
}

function negated(text: string, index: number): boolean {
  const before = text.slice(Math.max(0, index - 80), index);
  if (NEGATION_BEFORE.test(before.slice(-40).replace(CLAUSE_START, ""))) return true;
  return OR_ITEM.test(before) && NEGATED_SENTENCE.test(before.replace(SENTENCE_START, ""));
}

function matches(text: string, re: RegExp): boolean {
  for (const m of text.matchAll(re)) if (!negated(text, m.index)) return true;
  return false;
}

// A list that starts a comma item inherits the sentence's negation: «Do not edit code, commit,
// push». «no pasa nada, haz commit y push» stays an order, because its item opens with a verb.
function listed(text: string, action: Exclude<RemoteAction, "push-force">): boolean {
  for (const m of text.matchAll(LIST)) {
    const before = text.slice(Math.max(0, m.index - 80), m.index);
    const item = /,\s*$/.test(before) && NEGATED_SENTENCE.test(before.replace(SENTENCE_START, ""));
    if (!item && !negated(text, m.index) && LIST_ITEM[action].test(m[0])) return true;
  }
  return false;
}

// An order for the action, from a single phrase or as an item of an order list.
function orders(text: string, action: RemoteAction): boolean {
  return matches(text, INTENT[action]) || (action !== "push-force" && listed(text, action));
}

// A tag question («haz un push y luego vemos qué cambiar, no?») is still an order, but only through
// a form that is nothing but an imperative: «hacer push sería un error, no?», «eso lanza un push,
// verdad?» and «has hecho commit y push, no?» ask. So such a sentence keeps its un-negated
// imperatives and loses the rest, the `y push` continuation and the order lists included.
const TAG_QUESTION = /[\s,](?:no|vale|ok|verdad)\s*\?$/;
const TAG_ORDER = new RegExp(String.raw`\b(?:haz|hazme)\s+(?:(?:el|un)\s+)?(?:git\s+)?${PUSH_WORD}\b|\bpushe(?:ame|alo|ala|alos|alas)\b`, "giu");
const questionOrders = (q: string) =>
  q.includes("¿") || !TAG_QUESTION.test(q) ? " " : ` ${[...undeferred(q).matchAll(TAG_ORDER)].filter((m) => !negated(q, m.index)).map((m) => m[0]).join(". ")} `;

const ordersIn = (prompt: string) => foldText(prompt).replace(QUOTED, " ").replace(QUESTIONS, questionOrders).replace(LOCAL_MERGE, " ");
const promptOrders = (turn: Turn) => undeferred(ordersIn(turn.prompt));

export interface Turn {
  prompt: string;
  // The assistant's last text before the prompt: the offer a short "sí" answers.
  previousAssistantText: string;
  // AskUserQuestion answers given during this turn.
  answers?: string[];
}

const mainThread = (e: unknown) => !(e as { isSidechain?: boolean })?.isSidechain;

// The index of the human prompt whose turn launched the background command that `notification`
// reports, or -1. «haz commit y push» with a pre-commit that runs for minutes ends its turn before
// the push: the notification's turn carries that order on. Only for a command that succeeded, and
// only while the user typed nothing since: a failed hook or a later «espera» hands the decision
// back to them. A command launched from a notification's turn inherits nothing (no chains).
function launcherOf(events: unknown[], i: number, notification: string): number {
  const id = tag(notification, "tool-use-id");
  if (!id || tag(notification, "status") !== "completed" || !/\(exit code 0\)\s*$/.test(tag(notification, "summary") ?? "")) return -1;
  const call = events.findLastIndex((e, j) => {
    const a = e as { type?: string; message?: { content?: unknown } };
    return j < i && a?.type === "assistant" && mainThread(e) && Array.isArray(a.message?.content) && (a.message.content as Array<{ type?: string; id?: string }>).some((b) => b?.type === "tool_use" && b.id === id);
  });
  const from = events.findLastIndex((e, j) => j < call && mainThread(e) && userPromptOf(e) !== null);
  if (from === -1 || !isHumanOrigin(events[from])) return -1;
  const typedSince = events.slice(from + 1, i).some((e) => mainThread(e) && ((userPromptOf(e) !== null && isHumanOrigin(e)) || queuedPromptOf(e) !== null));
  return typedSince ? -1 : from;
}

// The prompt whose promptId is `promptId` in the main thread, the assistant text right before it,
// and the AskUserQuestion answers given since. A turn started by a task notification or an agent
// keeps its answers (a human gave them) but its prompt is "": that text never counts as an order.
// The one exception is `launcherOf`: then the prompt, the text before it and the answers given in
// it are the launching turn's too.
// Null when that prompt is not (yet) in the transcript.
export function extractTurn(jsonl: string, promptId: string): Turn | null {
  const events: unknown[] = [];
  for (const line of jsonl.split("\n")) {
    try {
      events.push(JSON.parse(line));
    } catch {
      // a cut first line or a partial write
    }
  }
  for (let i = events.length - 1; i >= 0; i--) {
    const e = events[i] as { promptId?: string; isSidechain?: boolean };
    if (e?.promptId !== promptId || e.isSidechain) continue;
    const typed = userPromptOf(events[i]);
    if (typed === null) continue;
    const launcher = isHumanOrigin(events[i]) ? -1 : launcherOf(events, i, typed);
    const from = launcher === -1 ? i : launcher;
    const prompt = isHumanOrigin(events[from]) ? (userPromptOf(events[from]) ?? "") : "";
    let previousAssistantText = "";
    for (let j = from - 1; j >= 0 && !previousAssistantText; j--) {
      const a = events[j] as { type?: string; isSidechain?: boolean; message?: { content?: unknown } };
      if (a?.type !== "assistant" || a.isSidechain || !Array.isArray(a.message?.content)) continue;
      const texts = (a.message.content as Array<{ type?: string; text?: unknown }>).filter((b) => b?.type === "text" && typeof b.text === "string");
      if (texts.length) previousAssistantText = texts[texts.length - 1].text as string;
    }
    const answered = questionAnswers();
    const turns = new Set([promptId, (events[from] as { promptId?: string }).promptId ?? promptId]);
    const answers = events.slice(from + 1).flatMap((later) => {
      const given = answered(later).map(([, answer]) => answer);
      return turns.has((later as { promptId?: string })?.promptId ?? "") ? given : [];
    });
    return answers.length ? { prompt, previousAssistantText, answers } : { prompt, previousAssistantText };
  }
  return null;
}

// The question the reply answers: the last sentence that ends in «?», else the last sentence. An
// offer earlier in the message («Hago push cuando me lo pidas. ¿Sigo con el refactor?») is not
// what a short «sí» says yes to. The style's closing `ROBIN:` line carries the verdict and the
// user's next step, so when there is one it is the whole message for this purpose.
export function lastQuestion(text: string): string {
  const closing = text.match(/^\s*ROBIN:(.*)$/gm)?.at(-1) ?? text;
  const sentences = closing.split(/(?<=[.!?])\s+|\n+/).map((x) => x.trim()).filter(Boolean);
  return sentences.findLast((x) => /\?["'»”)*_\]]*$/.test(x)) ?? sentences.at(-1) ?? "";
}

function assents(turn: Turn, action: Exclude<RemoteAction, "push-force">): boolean {
  const prompt = undeferred(foldText(turn.prompt), true);
  if (!ASSENT.test(prompt) || DEFERS.test(prompt)) return false;
  for (const m of prompt.matchAll(NAMES[action])) if (negated(prompt, m.index)) return false;
  // The offer often sits in quotes («responde "abre la PR"»), so quotes stay here.
  const offer = foldText(lastQuestion(turn.previousAssistantText)).replace(LOCAL_MERGE, " ");
  return orders(offer, action) || matches(offer, OFFER[action]);
}

function answered(answer: string, action: RemoteAction): boolean {
  // A parenthesis is not part of the label's words («Push ahora (Recomendado)»), but it can still
  // put the action off or refuse it: «Sí, push (pero mañana)», «Push (no ahora)».
  const aside = foldText([...answer.matchAll(/\(([^)]*)\)/g)].map((m) => m[1]).join(" "));
  if (ANSWER_LATER.test(aside) || ASIDE_REFUSES.test(aside)) return false;
  const text = ordersIn(answer.replace(/\([^)]*\)/g, " "));
  const assent = text.match(ANSWER_ASSENT);
  // Before the order itself: «Sí, haz push mañana» spells the order and still puts it off.
  const said = text.slice(assent?.[0].length ?? 0);
  if (DEFERS.test(text) || ANSWER_LATER.test(said) || OTHER_TIME.test(said)) return false;
  if (orders(text, action)) return true;
  if (action === "push-force") return false;
  if ([...text.matchAll(NAMES[action])].some((m) => negated(text, m.index)) || /\bluego\s*$/.test(text)) return false;
  // The action heads the answer, after the assent when there is one: «Sí, en una PR aparte» and
  // «Sí, revisa la PR» mention a PR and ask for none. With no assent the label is action words only.
  const words = said.split(/[\s,+&/.!]+/).filter(Boolean);
  const end = words.findIndex((w) => !ANSWER_WORD.test(w));
  const head = (end === -1 ? words : words.slice(0, end)).join(" ");
  return matches(head, NAMES[action]) && (assent !== null || end === -1);
}

function asks(turn: Turn, action: RemoteAction): boolean {
  if (orders(promptOrders(turn), action)) return true;
  if ((turn.answers ?? []).some((a) => answered(a, action))) return true;
  return action !== "push-force" && assents(turn, action);
}

// A merge covers its PR only when the ask has PR shape: «mergea la PR», or merge as an item of
// «haz commit, push y merge». «mergea dev en mi rama» is a local merge and publishes nothing.
function mergesItsPr(turn: Turn): boolean {
  const text = promptOrders(turn);
  return asks(turn, "pr-merge") && (matches(text, NAMES["pr-create"]) || listed(text, "pr-merge"));
}

// Pure. Did this turn authorize the action? A PR needs its branch on the remote and a merge
// needs its PR, so a bigger ask covers the smaller step. A force push is never implied.
export function authorized(turn: Turn, action: RemoteAction): boolean {
  if (asks(turn, action)) return true;
  if (action === "push") return authorized(turn, "pr-create");
  if (action === "pr-create") return mergesItsPr(turn);
  return false;
}

const LABEL: Record<RemoteAction, string> = { push: "git push", "push-force": "a force push or remote branch delete", "pr-create": "gh pr create", "pr-merge": "gh pr merge" };

function denialReason(missing: RemoteAction[]): string {
  const names = missing.map((a) => LABEL[a]).join(", ");
  return `${names} publishes to the remote and the user did not ask for it in this turn's message (CLAUDE.md §Hard rules). Do not retry it in another form. Stop and ask the user, in chat or with AskUserQuestion; it runs once he asks for it in any wording that names the action ("haz push", "abre la PR", "mergea la PR"), says "sí" to your offer, or picks an answer that names it. A force push always needs the words ("haz push --force").`;
}

export const BYPASS_REASON = "Skipping a git hook (`--no-verify`, `git commit -n`, `SKIP=`, `HUSKY=0`, `core.hooksPath`, `pre-commit uninstall`, removing or disabling a file in `.git/hooks`) is denied in every session, asked or not (CLAUDE.md §Hard rules). When a hook fails, fix what it reports. Do not retry it in another form; the user can run the command himself with the `!` prefix.";

const SUBAGENT_REASON = "Remote git (push, PR create/merge) never runs inside a subagent: its prompt comes from the Lead, not from the user. Report back and let the Lead run it after the user asks.";

// One git query in `dir`: its trimmed stdout, or null when it fails. Injected so tests need no repo.
export type Git = (dir: string, args: string[]) => string | null;

export const realGit: Git = (dir, args) => {
  const r = spawnSync("git", ["-C", dir, ...args], { encoding: "utf8", timeout: 2000, stdio: ["ignore", "pipe", "ignore"] });
  return r.status === 0 ? r.stdout.trim() : null;
};

// Where a `gh pr create` runs and the branch it publishes: the last `cd` before it and its `--head`.
// `moves`: an earlier statement of the same command changes the version, so what is checked now is
// not what would be published.
const MOVES_HEAD = new Set(["commit", "merge", "pull", "rebase", "cherry-pick", "am", "revert", "reset", "checkout", "switch"]);
export function prTarget(command: string, cwd: string): { dir: string; ref?: string; moves: boolean } {
  let dir = cwd;
  let moves = false;
  for (const words of tokenize(command).statements) {
    const i = commandIndex(words);
    const name = commandName(words[i]?.text ?? "");
    if (name === "cd" && words[i + 1]) dir = resolve(dir, words[i + 1].text.replace(/^~(?=\/|$)/, homedir()));
    if (name === "git" && MOVES_HEAD.has(words[gitSubcommand(words, i).j]?.text ?? "")) moves = true;
    if (!prCreates(words)) continue;
    const rest = words.map((w) => w.text);
    for (let k = i + 1; k < rest.length; k++) {
      const [head] = optionValue(rest, k, ["--head", "-H"]);
      if (head) return { dir, ref: head.replace(/^[^:]*:/, ""), moves };
    }
    return { dir, moves };
  }
  return { dir, moves };
}
const prCreates = (words: Word[]): boolean => {
  const found = new Set<RemoteAction>();
  statementActions(words, found);
  return found.has("pr-create");
};

// «abre la PR sin revisión»: the user's own words, in a clause that negates nothing else.
const SKIP_REVIEW = /\b(?:sin\s+(?:(?:hacer|pasar|esperar)\s+)?(?:(?:a|por|la|una|el)\s+)*(?:pr[- ]?)?(?:revision|revisar\w*|review)|without\s+(?:a\s+|the\s+)?review|skip\s+(?:the\s+)?review)\b/;
export function skipsReview(turn: Turn): boolean {
  return [turn.prompt, ...(turn.answers ?? [])].some((text) =>
    ordersIn(text).split(/[.;,!\n]|\bpero\b|\bbut\b/).some((clause) => SKIP_REVIEW.test(clause) && !/\b(?:no|not|don'?t|nunca|never|ni|ningun\w*)\b/.test(clause)));
}

// Pure. The hook's verdict for one command, given a way to read the turn and to look up the review.
export async function judge(command: string, readTurn: () => Promise<Turn | null>, unreviewed: () => string | null = () => null): Promise<string | null> {
  const actions = remoteActions(command);
  if (actions.length === 0) return null;
  let turn: Turn | null = null;
  try {
    turn = await readTurn();
  } catch {
    turn = null; // fail closed below
  }
  const missing = turn ? actions.filter((a) => !authorized(turn, a)) : actions;
  if (missing.length) return denialReason(missing);
  return turn && actions.includes("pr-create") && !skipsReview(turn) ? unreviewed() : null;
}

// The transcript is written asynchronously: re-read for up to ~2 s before giving up. The last
// attempt reads a 16 MB tail, for a turn whose tool output pushed the prompt past 2 MB. A turn
// found with no prompt may be a notification whose launching prompt lies before the short tail
// (a suite that ran for minutes): it is read once more from the long tail before it is believed.
async function readTurnWithRetry(path: string, promptId: string): Promise<Turn | null> {
  const ATTEMPTS = 8;
  const LONG = 16 * 1024 * 1024;
  for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
    const bytes = attempt === ATTEMPTS - 1 ? LONG : 2 * 1024 * 1024;
    const turn = extractTurn(await readTranscriptTail(path, bytes), promptId);
    if (turn) return turn.prompt || bytes === LONG ? turn : (extractTurn(await readTranscriptTail(path, LONG), promptId) ?? turn);
    if (attempt < ATTEMPTS - 1) await Bun.sleep(250);
  }
  return null;
}

const SHELL_TOOLS = new Set(["Bash", "PowerShell", "Monitor"]);

export interface GateDeps {
  env: Record<string, string | undefined>;
  git: Git;
  reviews: string; // where pr-review leaves its records
}

// The whole hook for one raw stdin payload: a denial reason, or null to let the call run.
// Throws on a malformed payload; the entrypoint turns any throw into a fail-closed verdict.
export async function gateVerdict(rawPayload: string, deps: Partial<GateDeps> = {}): Promise<string | null> {
  const { env = process.env, git = realGit, reviews = stampDir(env) } = deps;
  const payload = JSON.parse(rawPayload) as { tool_name?: string; tool_input?: Record<string, unknown>; transcript_path?: unknown; prompt_id?: unknown; agent_id?: unknown; cwd?: unknown };
  const typed = payload.tool_input?.command;
  if (!SHELL_TOOLS.has(payload.tool_name ?? "") || typeof typed !== "string") return null;
  // PowerShell's escape character: ``g`h pr m`erge`` runs `gh pr merge`.
  const command = payload.tool_name === "PowerShell" ? typed.replace(/`(?=[A-Za-z])/g, "") : typed;
  // Before the subagent rule: no session and no ask skips a hook.
  if (hookBypasses(command)) return BYPASS_REASON;
  if (payload.agent_id && remoteActions(command).length) return SUBAGENT_REASON;
  const { transcript_path: path, prompt_id: promptId } = payload;
  return judge(command, async () => (typeof path === "string" && path && typeof promptId === "string" && promptId ? readTurnWithRetry(path, promptId) : null), () => {
    const { dir, ref, moves } = prTarget(command, typeof payload.cwd === "string" && payload.cwd ? payload.cwd : process.cwd());
    if (moves) return "gh pr create stopped: the same command changes the version first (commit, merge, checkout…), so its review cannot be checked. Run that part alone, review the result, then open the PR.";
    return reviewRefusal(git, dir, ref, reviews);
  });
}
