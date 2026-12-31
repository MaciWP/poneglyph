# Prove that a piece helps

For text a model follows: skill, CLAUDE.md, rule, output style, agent. Hooks and mods are code: send
them payloads, or run `claude plugin test`. Skip it for a typo or a change that alters no behaviour,
and say so.

`.claude/evals/prove.ts` sends the same requests with and without the piece through Claude Code's own
`claude plugin eval`, in clean sessions, and says whether the difference is more than luck. It also
shows what each side spends per run: tokens, seconds, USD and words of the reply.

The script lives only in the Poneglyph repo. From any other project, call it by its real path, and keep
the cases in that project with `--cases`:

```bash
bun "$(realpath ~/.claude/skills)/../evals/prove.ts" <path> --against HEAD --cases <cases folder>
```

Cases stay in the repository: run them again when the model that reads the piece changes.

## Steps

1. **Write the cases first**, in `.claude/evals/pieces/<name>/<case>/`: `prompt.md` and `graders/*.md`,
   in the [native format](https://code.claude.com/docs/en/plugin-evals.md). At least four:
   - two or more requests as the user types them, taken from real failures when there are any;
   - one close request that the piece must leave alone;
   - one tagged `reserved` in its frontmatter: do not look at its result until step 6.
2. **Grade the result, not the obedience.** A check that only the new text could satisfy (a heading it
   asks for, a line it dictates) always goes up and proves nothing. Ask what the user would notice.
   `regex`, `tool_used` and `file_exists` first; `llm` only for a short answer, with PASS and FAIL
   conditions. Read one good and one bad answer against each check.
3. **Measure today:** `bun .claude/evals/prove.ts <name> --baseline`. If it already works, stop: the
   piece is not needed, or the cases are too easy. Say which.
4. **Write the smallest piece** that fixes the failures you saw.
5. **Compare:** `bun .claude/evals/prove.ts <path>`. To change an existing piece, add `--against HEAD`
   (or the path of a copy) and compare with its previous version, taken from the Git of the piece's own repo.
6. **Act on the verdict**, then run once with `--reserved` and report both numbers. One reserved case
   always reads NOT PROVEN, since three runs cannot rule out luck: look for the same direction.

| Verdict | Do |
|---|---|
| HELPS | Keep it. Read any case it names as worse |
| SAME | Only with `--against`. Keep the shorter version. First be sure the piece HELPS against nothing |
| NOT PROVEN | Read the replies in the file the run names: the failed ones with their reasons, and a few that passed. A wrong check is fixed, not the piece. Change one thing, repeat. After two rounds, drop it or ask |
| NOT NEEDED | Do not add it. For an existing piece, propose removing it only after harder cases |
| WORSE | Undo |
| INVALID | Fix what broke; there is no result. If the skill never loaded, repeat with `--load` |

## Limits

- Clean sessions load neither the user's CLAUDE.md nor the other skills nor Log Pose. It measures what
  the piece adds, not whether it gets chosen among the others: test that apart, in a real session.
- A skill that did not load says nothing about its content. `--load` announces it, as Log Pose does.
- It runs on Claude only, on the mid tier. `--model` and `--effort` choose another; Opus or Fable also need
  `--allow-expensive` and the user's yes. For another harness, say that it was not measured there.
- A rule is loaded as plain text: check its `paths` separately.
- A task that edits or browses needs `--allow-tools "Edit,Write"`. Files it needs go in the prompt, or in a
  `scaffold_script` of the case, which runs as you and only with `--scaffold`. A run whose cases need one of the two and lack it is refused.
- `--max-cost` caps each side, so with `--against` the total can be twice as much.
- With `--against` and another skill, both sides carry the name of the first one: it compares their content.
- Each case costs three runs per side, on the user's plan. Say how many before a large batch.
