#!/usr/bin/env bun

// PreToolUse (Bash), the belt against paying Fable/Opus for a headless run.
//
// 2026-09-03: the Lead launched 82 `claude -p` sessions in one day, 44 on Opus (no --model,
// host default) and 29 on Fable (explicit). CLAUDE.md §Agents and skills already says a headless
// run is a separate model worker; this hook makes the rule mechanical for the one surface
// where it slipped: a Bash command typed by the Lead. Denies when the command
//   (a) runs `claude -p` / `claude --print` without `--model`,
//   (b) names a Fable/Opus model (`--model` or `--fallback-model`) without `--allow-expensive`
//       (for the CLI, a leading `: --allow-expensive;`), each call by its own options,
//   (c) runs a repo headless script (evals/run.ts, compare.ts, probe-activation.ts) with an
//       expensive `--model` and no `--allow-expensive`.
// Everything else is silent (exit 0, no output). PreToolUse is best-effort (#6305): the
// braces are `scripts/lib/headless.ts`, which gives every script a cheap default on its own.
import { readHookStdin } from "./lib/hook-stdin";
import { CHEAP_TIER, EXPENSIVE_MODEL_RE, MID_TIER } from "./lib/headless-models";
import { nestedOf, tokenize } from "./lib/remote-git";

export type Judgement = { allow: true } | { allow: false; reason: string };

const HEADLESS_SCRIPT_RE = /(evals\/run\.ts|evals\/compare\.ts|probe-activation\.ts)/;

function flagValue(toks: string[], flag: string): string | undefined {
  const i = toks.indexOf(flag);
  if (i >= 0) return toks[i + 1];
  const eq = toks.find((t) => t.startsWith(`${flag}=`));
  return eq ? eq.slice(flag.length + 1) : undefined;
}

// Shell words that may stand before a command, and wrappers that run the one they are given
// (`timeout 60`, `nice -n 10`, `env FOO=1`).
const KEYWORDS = new Set(["if", "elif", "while", "until", "then", "do", "else", "exec", "!"]);
const WRAPPERS = new Set(["timeout", "gtimeout", "nice", "env", "nohup", "time", "caffeinate", "stdbuf", "command", "sudo", "doas", "xargs"]);

// Is `claude` the COMMAND word, so that `echo claude -p …` or a grep for it stays allowed?
function runsAt(toks: string[], i: number): boolean {
  let j = i - 1;
  let sawWrapper = false;
  while (j >= 0 && !KEYWORDS.has(toks[j])) {
    const t = toks[j];
    if (WRAPPERS.has(t)) sawWrapper = true;
    // The value of the flag before it: `env -u FOO claude`.
    else if (/^-\w$/.test(toks[j - 1] ?? "")) j--;
    else if (!/^[A-Za-z_]\w*=/.test(t) && !(/^-/.test(t) || /^\d+(\.\d+)?[smhd]?$/.test(t))) return false;
    j--;
  }
  // Flags and numbers only count as wrapper arguments: `echo -n claude` is echo's.
  return sawWrapper || toks.slice(j + 1, i).every((t) => /^[A-Za-z_]\w*=/.test(t));
}

// One call with its own options: `--model` and `--allow-expensive` of the call beside it do not count.
function judgeCall(toks: string[], granted: boolean): Judgement {
  const allowExpensive = granted || toks.includes("--allow-expensive");
  const claudeIdx = toks.findIndex((t, i) => /(^|[\\/])claude(\.exe)?$/.test(t) && runsAt(toks, i));

  // (c) repo headless scripts
  if (claudeIdx === -1) {
    const model = toks.some((t) => HEADLESS_SCRIPT_RE.test(t)) ? flagValue(toks, "--model") : undefined;
    if (model && EXPENSIVE_MODEL_RE.test(model) && !allowExpensive) {
      return { allow: false, reason: `Headless script on "${model}" without --allow-expensive. Fable/Opus are never the default for evals or probes (CLAUDE.md §Agents and skills). Drop --model to get the cheap tier, or add --allow-expensive with the user's this-turn permission.` };
    }
    return { allow: true };
  }

  // (a)/(b) raw claude CLI
  const rest = toks.slice(claudeIdx + 1);
  const headless = rest.includes("-p") || rest.includes("--print");
  if (!headless) return { allow: true }; // `claude doctor`, `claude plugin …`, interactive
  const model = flagValue(rest, "--model");
  if (!model) {
    return { allow: false, reason: `Headless \`claude -p\` without --model inherits the host default (Opus/Fable, 82 sessions on 2026-09-03). Name a cheap tier: --model ${CHEAP_TIER} (prose/smoke) or --model ${MID_TIER} (skill triggers). Plan 033.` };
  }
  const fallback = flagValue(rest, "--fallback-model") ?? "";
  if ((EXPENSIVE_MODEL_RE.test(model) || EXPENSIVE_MODEL_RE.test(fallback)) && !allowExpensive) {
    return { allow: false, reason: `Headless \`claude -p\` on "${model}" costs several times the cheap tiers. Use ${CHEAP_TIER}, or, with the user's this-turn permission, start the command with \`: --allow-expensive;\` (the CLI itself rejects that flag; CLAUDE.md §Agents and skills).` };
  }
  return { allow: true };
}

// A shell script written with a heredoc is judged as if it ran: by its `#!…sh` line, or by the
// `.sh` name it is written to. Other heredocs are text.
const HEREDOC = /^([^\n]*)<<-?[ \t]*(['"]?)([A-Za-z_]\w*)\2[^\n]*\n([\s\S]*?)\n[ \t]*\3[ \t]*$/gm;
const scriptBodies = (cmd: string) =>
  [...cmd.matchAll(HEREDOC)].filter(([, opening, , , body]) => /^#!.*sh\b/.test(body) || /\.(?:ba|z)?sh\b/.test(opening)).map((m) => m[4]);

// Pure. One shell command in, a verdict out: the first call denied, `$(…)` included. claude has no
// `--allow-expensive` of its own and fails on it, so a no-op that carries it (`: --allow-expensive;`)
// is the permission for the whole command.
export function judgeCommand(cmd: string, granted = false): Judgement {
  if (!/\bclaude\b|probe-activation|evals\/(run|compare)\.ts/.test(cmd)) return { allow: true };
  // `2>&1` holds an `&` that separates nothing.
  const nested: string[] = [];
  let line = cmd.replace(/\d*>&\d|&>/g, " ").replace(/\$\{[^{}]*\}/g, "VALUE");
  // `claude -p $(cat p.md) --model …` is one call: what is substituted runs on its own.
  for (let before = ""; before !== line; ) {
    before = line;
    line = line.replace(/\$\(([^()]*)\)/g, (_, inner: string) => (nested.push(inner), "VALUE"));
  }
  const read = tokenize(line, true);
  const { statements } = read;
  nested.push(...read.nested);
  for (const words of statements) nestedOf(words, nested);
  const calls = statements.map((words) => words.map((w) => w.text));
  const grants = granted || calls.some((toks) => toks[0] === ":" && toks.includes("--allow-expensive"));
  const verdicts = [...calls.map((toks) => judgeCall(toks, grants)), ...[...nested, ...scriptBodies(cmd)].map((inner) => judgeCommand(inner, grants))];
  return verdicts.find((v) => !v.allow) ?? { allow: true };
}

export function buildDenial(reason: string): string {
  return JSON.stringify({
    hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: reason },
  });
}

if (import.meta.main) {
  try {
    const raw = await readHookStdin();
    const payload = JSON.parse(raw) as { tool_name?: string; tool_input?: { command?: unknown } };
    if (payload.tool_name === "Bash" && typeof payload.tool_input?.command === "string") {
      const verdict = judgeCommand(payload.tool_input.command);
      if (!verdict.allow) process.stdout.write(buildDenial(verdict.reason) + "\n");
    }
  } catch {
    // best-effort, a broken payload never blocks a command
  }
  process.exit(0);
}
