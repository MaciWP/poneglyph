# 045: factory mode

**Shelved.** The grant and its gate were removed: never used, and the user wants a push or a PR only when he
asks for it. The code, its rules (`.claude/docs/factory-mode.md`), the spec, the tasks and the three reviews
are in Git history. The launcher (F3) was never built. This keeps what it would need.

## Preconditions for F3 (launcher)

- The target repo's base branch requires a review and admins cannot bypass it: the boundary when
  the hook does not fire or a script gets past it (D1, D6). Personal repos may lack it; the
  launcher refuses a repo without it.
- Every push URL of `origin` in the worktree is `https://github.com/<repo>` (D6): a repo cloned
  through an SSH alias gets its push URL set by the launcher, or every push is denied.
- No `--agent` at launch: it sets `agent_id`, so every factory push is denied by `SUBAGENT_REASON`.
- `CLAUDE_CODE_SUBPROCESS_ENV_SCRUB=1` stays unset: with it, hooks may not inherit `PONEGLYPH_FACTORY`.
- High blast radius tickets (migrations, auth, deletion, schema) never run in factory mode: the launcher
  refuses them (D4).
- An interactive launch passes `permissions.denyInsteadOfPrompting: true` through `--settings` (Claude
  Code 2.1.319), so a call that would wait on a permission prompt is denied and the turn goes on; with
  nobody there, a prompt stalls the ticket. A `-p` launch needs none: it never prompts.
  [Suposición: verificar en F3 que `--settings` admite la clave y que llega a los subagentes]
- The kickoff prompt carries the limit from the old `docs/factory-mode.md`: the draft PR is the last step and
  the merge is never attempted, asked for or offered. `CLAUDE.md` does not load that doc, and the
  gate's denial alone teaches the limit only after an attempt.

## Why the gate is not the boundary

- **D7 (amendment after review rounds 2 and 3, decided via AskUserQuestion on 2026-11-04:
  "Reacotar, haz push, abre la PR y mergea")**: the "injected one-liners" claim in D6 is withdrawn.
  Three rounds each closed every reproduced bypass and found a new family (shells behind
  wrappers, git options and settings that run commands, `GIT_*` variables, `${IFS}`, names built
  at run time), because shell, git and PowerShell semantics give a session unbounded ways to build
  one command line. The text gate is a guard against honest mistakes and the common shapes it
  tests; it is not a boundary. The boundary is GitHub, and F3 must not launch without it: a token
  scoped to the ticket's repo, required review on the base branch with admin bypass off, the
  `https` push URL, and protection on every branch other than the ticket's (check whether a ruleset
  can limit which branches the token updates before relying on it). Round 3's open findings are listed
  below.

## Open findings (round 3)

| # | Severity | Shape still allowed under a grant |
|---|---|---|
| 1 | high | git options that run a command: `git grep -O'…'`, `difftool -x`, `--upload-pack`, `archive --exec`, `clone -u` |
| 2 | high | `GIT_*` command variables whose value does not start with a command word (`GIT_SSH_COMMAND='x;gh …'`, `GIT_EDITOR`, `GIT_PAGER`) |
| 3 | high | a `-c` value with no whitespace (`core.fsmonitor=gh${IFS}pr${IFS}merge`) |
| 4 | high | a shell on stdin behind an unknown wrapper or a leading redirect (`\| stdbuf -oL sh`, `\| >/dev/null sh`) |
| 5 | high | the command `sh -c` runs built at run time (`"$(printf 'g%sh …' '')"`) |
| 6 | high | the grant name built at run time (`n=PONEGLYPH; export ${n}_FACTORY=x`) |
| 7 | high | PowerShell: `SetEnvironmentVariable` with a built name, `Set-Item -Path ('env:'+…)` (`setx` closed) |
| 8 | medium | Write of a built name into a start-up file (`export ${P}_FACTORY=…` into `~/.zshenv`) |

## Not checked

Settings `env` reaching a child session's hooks; gh's real base-repo order; `realGit` timing on
Windows; the Monitor payload field; AC7; the live probe (US5).
