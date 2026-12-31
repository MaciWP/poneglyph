# Shared runtime contract

The shared resource root is `<Poneglyph source root>/.claude` in Codex, Antigravity and
FreeHand, and `~/.claude/` in Claude and Grok. The generated AGENTS.md prints the source root.

Resolve `${CLAUDE_SKILL_DIR}` to the directory of the loaded SKILL.md on every
host. Resolve its relative resources there. Resolve Poneglyph `.claude/scripts/`
and `.claude/docs/` references from the installation. Check project overrides first.

`Skill(x)` means load the installed skill. `AskUserQuestion` means the host's
question tool or a direct question. `Workflow` requires Claude's actual contract;
otherwise execute the same phases inline. Native tools and permissions remain
authoritative. A skill cannot provide a missing tool or authorize an agent launch.
If a named skill is absent from the host catalog, inspect enabled installed
plugins for its SKILL.md. Verify its path and enabled state before reading it.
FreeHand lists short descriptions. Pick skills directly there, without a router note.

Commands share their source. Claude, Grok, FreeHand and Antigravity use `/name`; Codex
uses `$name`.
Treat `$ARGUMENTS` as the supplied arguments when the host does not expand it.

Before completing code changes in a Git worktree, run the checks §Done asks for and
`bun <installed-hooks>/native-hook.ts --check --cwd <project>`; quote paths.
This reuses the existing secret heuristic. It is not a full privacy audit.
Grok discards passive hook output, so apply routing and verification explicitly.
Codex hook registration needs native trust before execution. Report missing
capabilities and unverified activation; never count static installation as model quality.
