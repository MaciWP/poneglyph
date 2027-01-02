#!/usr/bin/env bun

// PreToolUse (Bash|PowerShell|Monitor), remote git actions run only when Oriol asked for them
// this turn, and a command that skips a git hook never runs. Contract and logic: ./lib/remote-git.ts.
//
// This entrypoint has no static imports on purpose. A hook that exits with any code other than
// 0 or 2, or that times out, does not block the call (code.claude.com/docs/en/hooks), and a
// failed static import exits 1 before any code runs (a partial sync that ships this file without
// its library). So stdin is read first, the logic is imported lazily, and every failure path
// (import error, throw, unhandled rejection or the internal deadline) blocks with exit 2 when the
// payload looks remote or like a hook skip. The deadline sits below the hook's 60 s timeout in settings.global.json: with the
// machine under load, 10 and 15 s blocked harmless commands (about 45 of 113 denials in five weeks).
const REMOTE_HINT = /\bpush\b|\bgh(?:\.exe)?\b[\s\S]*\b(?:pr|api)\b|--no-veri|--no-post|\bcommit\b[^;|&]*\s-[a-zA-Z]*n|\bSKIP=|\bHUSKY|\bLEFTHOOK=|hookspath|pre[-_]commit\s+uninstall|\.git[\\/]+hooks/i;
const FAILURE_REASON = "The remote-git gate could not judge this command, so it blocks anything that looks like a push, a gh pr call or a skipped git hook. Do not retry it in another form; tell the user the gate failed and let them run it themselves.";
const DEADLINE_MS = 45_000;

let raw = "";
// Installed settings also call this for the file tools until the next sync: a broken library must
// not freeze the edit that fixes it. Delete with that registration.
let fileTool = false;

function failClosed(): never {
  if (!fileTool && REMOTE_HINT.test(raw)) {
    process.stderr.write(FAILURE_REASON + "\n");
    process.exit(2);
  }
  process.exit(0);
}

// Same Node-style reader as lib/hook-stdin.ts, inlined so that no import can fail before stdin is
// read (Bun.stdin.text() hangs on Windows when a Bun parent feeds stdin).
function readStdin(): Promise<string> {
  return new Promise<string>((resolve) => {
    const chunks: string[] = [];
    process.stdin.setEncoding("utf8");
    process.stdin.on("data", (chunk: string) => chunks.push(chunk));
    process.stdin.on("end", () => resolve(chunks.join("")));
    process.stdin.on("error", () => resolve(chunks.join("")));
    process.stdin.resume();
  });
}

process.on("uncaughtException", failClosed);
process.on("unhandledRejection", failClosed);

raw = await readStdin();
setTimeout(failClosed, DEADLINE_MS).unref();
try {
  fileTool = ["Write", "Edit", "MultiEdit"].includes(JSON.parse(raw)?.tool_name);
} catch {
  // a malformed payload is judged as a command
}
try {
  const { gateVerdict } = await import("./lib/remote-git");
  const reason = await gateVerdict(raw);
  if (reason) {
    process.stderr.write(reason + "\n");
    process.exit(2);
  }
  process.exit(0);
} catch {
  failClosed();
}
