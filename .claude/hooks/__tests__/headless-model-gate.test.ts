import { describe, expect, it } from "bun:test";
import { buildDenial, judgeCommand } from "../headless-model-gate";

describe("headless-model-gate: judgeCommand", () => {
  const allowed = [
    "git status",
    "claude doctor",
    "claude plugin validate .claude",
    "claude plugin details poneglyph-work@poneglyph-work",
    'claude -p --model claude-haiku-5-5 "Reply READY"',
    'claude -p "x" --output-format text --model=claude-sonnet-5-5',
    'claude --print --model claude-sonnet-5-5 "x"',
    "bun .claude/evals/prove.ts x --baseline", // the script picks its own cheap default
    "bun .claude/evals/prove.ts x --model claude-sonnet-5-5",
    'claude -p --model claude-fable-5-1 --allow-expensive "x"',
    "bun .claude/evals/prove.ts x --model claude-fable-5-1 --allow-expensive",
    'timeout 60 claude -p --model claude-haiku-5-5 "x"', // a wrapper with a cheap model
    "echo -n claude -p", // a flag before claude, but echo is the command
    "ls 5 claude -p",
    "bun src/improve.ts --model opus", // another project's script
    "bun scripts/my-prove.ts --model opus",
    'echo "claude -p is documented here" > notes.md', // mentions claude but does not run it headless… wait: it contains -p? no, echo is the command',
    // Each call is judged with its own options, and an operator inside quotes cuts nothing.
    'claude -p --model claude-haiku-5-5 "x" && claude -p --model claude-sonnet-5-5 "y"',
    'claude -p "a; b && c | d" --model claude-haiku-5-5',
    'claude -p "x" --model claude-haiku-5-5 2>&1 | tail -5',
    'claude -p "x" 2>&1 --model claude-haiku-5-5',
    'claude -p --model claude-opus-5 --allow-expensive "x" && claude -p --model claude-haiku-5-5 "y"',
    // The CLI rejects the flag, so a no-op carries the permission for the whole command.
    ': --allow-expensive; claude -p --model claude-opus-5 "x"',
    ': --allow-expensive && cd repo && claude -p --model opus "x" && claude -p --model opus "$(claude -p --model opus y)"',
    // Escaped quotes and substitutions leave the options of the call where they are.
    'claude -p "say \\"hi\\"" --model claude-haiku-5-5',
    "claude -p $(cat p.md) --model claude-haiku-5-5",
    "claude -p ${PROMPT} --model claude-haiku-5-5",
    'git commit -m "claude -p --model opus x"',
    // `-p` of the command after a pipe or an operator is not claude's.
    "claude plugin test plugins/x 2>&1 | tail -4; bunx tsc --noEmit -p plugins/x",
    "cat >> notes.md <<'EOF'\nclaude -p --model opus x\nEOF",
    "claude -p \\\n  --model claude-haiku-5-5 \\\n  'x'",
  ];
  for (const cmd of allowed) {
    it(`allows: ${cmd}`, () => {
      expect(judgeCommand(cmd)).toEqual({ allow: true });
    });
  }

  const denied: Array<[string, RegExp]> = [
    ['claude -p "hola"', /without --model/],
    ['claude --print "hola" --output-format json', /without --model/],
    ['claude -p --model claude-fable-5-1 "x"', /--allow-expensive/],
    ['claude -p --model opus "x"', /--allow-expensive/],
    ['claude -p --model claude-sonnet-5-5 --fallback-model claude-opus-5 "x"', /--allow-expensive/],
    ["bun .claude/evals/prove.ts x --model claude-fable-5-1", /never the default/],
    ["bun .claude/evals/log-pose-v3.ts --arm x --model=claude-opus-5", /never the default/],
    ["cd scratch && bun prove.ts after claude-fable-5-1 --model claude-fable-5-1", /never the default/],
    ['C:\\Users\\Oriol\\.local\\bin\\claude.exe -p "x"', /without --model/],
    // Wrappers and env assignments before the command word still run claude.
    ['timeout 1500 claude -p --model opus "x"', /--allow-expensive/],
    ['cd repo && timeout 60s claude -p --model opus "x"', /--allow-expensive/],
    ['nice -n 10 claude -p "x"', /without --model/],
    ['FOO=1 claude -p --model opus "x"', /--allow-expensive/],
    ['env FOO=1 nohup claude -p "x"', /without --model/],
    // A cheap call covers no other, whatever joins them (B12, 2026-12-26).
    ['claude -p --model claude-haiku-5-5 "x" && claude -p --model opus "y"', /--allow-expensive/],
    ['claude -p --model claude-haiku-5-5 "x"; claude -p "y"', /without --model/],
    ['claude -p --model claude-haiku-5-5 "x"\nclaude -p --model opus "y"', /--allow-expensive/],
    ['claude doctor && claude -p "y"', /without --model/],
    ['claude -p "y" | claude -p --model claude-haiku-5-5 "x"', /without --model/],
    ['claude -p --model claude-opus-5 --allow-expensive "x" && claude -p --model claude-opus-5 "y"', /--allow-expensive/],
    ['bun .claude/evals/prove.ts x --baseline && claude -p --model opus "y"', /--allow-expensive/],
    ['for i in 1 2; do claude -p --model opus "y"; done', /--allow-expensive/],
    ["cat > $S/run.sh <<'EOF'\ncd repo\nclaude -p --model opus x\nEOF\nzsh $S/run.sh", /--allow-expensive/],
    ["cat > run <<'EOF'\n#!/bin/zsh\nclaude -p x\nEOF", /without --model/],
    ['OUT="$(claude -p --model opus y)"', /--allow-expensive/],
    ['git commit -m "fix \\"x\\"" && claude -p --model opus x', /--allow-expensive/],
    ["claude -p $(cat p.md) --model opus", /--allow-expensive/],
    ['bash -c "claude -p --model opus x"', /--allow-expensive/],
    ["if claude -p --model opus x; then echo; fi", /--allow-expensive/],
    ["env -u FOO claude -p --model opus x", /--allow-expensive/],
    ["cat a | xargs claude -p --model opus", /--allow-expensive/],
  ];
  for (const [cmd, re] of denied) {
    it(`denies: ${cmd}`, () => {
      const v = judgeCommand(cmd);
      expect(v.allow).toBe(false);
      expect((v as { reason: string }).reason).toMatch(re);
    });
  }

  it("emits the PreToolUse deny shape", () => {
    const out = JSON.parse(buildDenial("why"));
    expect(out.hookSpecificOutput.hookEventName).toBe("PreToolUse");
    expect(out.hookSpecificOutput.permissionDecision).toBe("deny");
    expect(out.hookSpecificOutput.permissionDecisionReason).toBe("why");
  });
});
