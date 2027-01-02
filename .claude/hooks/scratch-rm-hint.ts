#!/usr/bin/env bun

// PreToolUse (Bash, `if: Bash(rm *)`): every `rm -r` asks the user, and agents write one for scratch files
// out of habit. When `scripts/scratch-rm.ts` would take every target, this stops the call before the
// prompt and names the script. In any other case it is silent and the prompt comes as always.
//
// It never approves a deletion and never writes a path: the agent repeats its own command, the shell
// expands it, and the script judges the result. So a command misread here costs one retry, not a
// wrong deletion. A relative path after a `cd` is left to the prompt: judged from another folder, the
// script could refuse what this hook asked for, and the agent would go back and forth between them.
import { isAbsolute } from "node:path";
import { tokenize } from "./lib/remote-git";
import { readHookStdin } from "./lib/hook-stdin";
import { inScratchpad, judge, sessionRoot } from "../scripts/scratch-rm";

export const HINT =
  "This `rm -r` would stop and wait for the user, and it does not need to: every target is below the session scratchpad or is build output that Git ignores. " +
  "Send the same command again with `bun ~/.claude/scripts/scratch-rm.ts` in place of `rm` and its options, and the paths as you wrote them. " +
  "If the script refuses a path, ask the user about it.";

const ASSIGNMENT = /^([A-Za-z_]\w*)=([\s\S]*)$/;
const KEYWORDS = new Set(["if", "while", "until", "then", "do", "else", "!"]);

/** The targets of every recursive `rm` with their variables filled in, or null when one is in doubt. */
export function recursiveTargets(command: string): string[] | null {
  // The tokenizer splits at braces, and at the `&` of `2>&1`.
  const line = command.replace(/\$\{(\w+)(?::\?[^}]*)?\}/g, "$$$1").replace(/\d*>&\d|&>/g, " ");
  const values = new Map<string, string | null>();
  const fill = (word: string): string | null => {
    let known = true;
    const text = word.replace(/\$(\w+)/g, (_, name: string) => {
      const value = values.get(name);
      known &&= typeof value === "string";
      return value ?? "";
    });
    return known && !/[$`~*?[\]]/.test(text) ? text : null;
  };
  const targets: string[] = [];
  let moved = false;
  for (const statement of tokenize(line, true).statements) {
    const words = statement.map((w) => w.text);
    while (KEYWORDS.has(words[0])) words.shift();
    for (let m = ASSIGNMENT.exec(words[0] ?? ""); m; m = ASSIGNMENT.exec(words[0] ?? "")) {
      const value = fill(m[2]);
      values.set(m[1], values.has(m[1]) && values.get(m[1]) !== value ? null : value);
      words.shift();
    }
    const [name, ...rest] = words;
    if (name === "for" || name === "read") for (const word of rest) values.set(word, null);
    if (name === "cd" || name === "pushd" || name === "popd") moved = true;
    if (name !== "rm") continue;
    const paths: string[] = [];
    let recursive = false;
    for (let i = 0; i < rest.length; i++) {
      if (/^\d*[<>]/.test(rest[i])) {
        if (/^\d*[<>]+$/.test(rest[i])) i++; // `2> file`: the next word is the file
      } else if (rest[i].startsWith("-")) recursive ||= /^-[a-zA-Z]*[rR]|^--recursive$/.test(rest[i]);
      else paths.push(rest[i]);
    }
    if (!recursive) continue;
    if (!paths.length) return null;
    for (const path of paths) {
      const text = fill(path);
      if (text === null || (moved && !isAbsolute(text))) return null;
      targets.push(text);
    }
  }
  return targets.length ? targets : null;
}

/** Would `scratch-rm.ts` delete every target of this command? */
export function shouldHint(command: string, cwd: string, root = sessionRoot()): boolean {
  const targets = recursiveTargets(command);
  return !!targets && targets.every((target) => {
    const result = judge(target, cwd, root);
    // The script takes any path that is not there. Outside the scratchpad that says nothing about
    // the path once an earlier part of the command creates it.
    return !("refusal" in result) && (result.stat !== null || inScratchpad(root, result.path));
  });
}

if (import.meta.main) {
  try {
    const payload = JSON.parse(await readHookStdin()) as { tool_name?: string; cwd?: string; tool_input?: { command?: unknown } };
    const command = payload.tool_input?.command;
    if (payload.tool_name === "Bash" && typeof command === "string" && shouldHint(command, payload.cwd ?? process.cwd())) {
      process.stderr.write(HINT + "\n");
      process.exit(2); // before the permission rules, so the prompt never shows
    }
  } catch {
    // best-effort: the prompt is still there
  }
  process.exit(0);
}
