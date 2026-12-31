// How a Bash command is named in the usage measurements.

// `cd X && git status` → "git status"; `VAR=1 cat f` → "cat"; `echo a; ls` → "echo" (the composite habit).
export function bashFamily(command: string): string {
  const stripped = command
    .replace(/^\s*cd\s+(?:"[^"]*"|'[^']*'|\S+)\s*&&\s*/, "")
    .replace(/^(?:[A-Za-z_]\w*=(?:"[^"]*"|'[^']*'|\S+)\s*(?:&&|;)?\s*)+/, "")
    .trim();
  const words = stripped.split(/\s+/);
  const head = words[0] ?? "?";
  const sub = words[1];
  return /^(git|gh|bun|npx|npm|python|docker|codex|grok)$/.test(head) && sub && !sub.startsWith("-") ? `${head} ${sub}` : head;
}
