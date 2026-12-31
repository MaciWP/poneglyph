# Consult another model

A bounded opinion from another model (Codex, Grok, agy, or a Claude with a clean context): a
critique, a contrast or a refutation. Its answer is a hypothesis: verify each useful claim
against the repository or primary documentation before you use it. Model agreement alone
proves nothing; do not repeat a call to get it.

## Gate

An other-provider call the user did not ask for is asked first (CLAUDE.md §Agents and skills).
Explanations, quoted examples and hook hints authorize no launch, with one exception the user
approved: the second opinion on a high-blast plan that Log Pose's plan check asks for, without an
employer's or a client's code, tickets or names.

## Route

1. **Agentic OS (first choice).** The session runs with the harness's launch permissions,
   not a sandbox: it can write, so the brief's read-only line and Poneglyph's shell gate are
   the only guard. Take `--location` from your own row in `aos list`. Open it, then talk to it:

   ```sh
   aos create --harness <codex|grok|agy|claude> --location <id> --model <id> --effort <e>
   aos message send <new-id> --text-file brief.md --request-id <unique-id>
   ```

   The new terminal joins your Deck (your crew's, if you are a member); `--deck <id>` names
   another, and the `deck` field of the output says where it landed (null: outside the
   decks). Its answer comes back as a message to you. Follow-ups go to the same session, which
   keeps its context. Once you have the answer, `aos stop <id>` and `aos rm <id>`, so no dead
   tile stays on the user's Deck.
2. **Agentic OS unavailable** (`aos` cannot reach the server), on Claude Code: the official
   plugin bridges, called inline. `/codex:rescue` and `/grok-build:delegate` are for the user
   to type; `Skill(codex:rescue)` re-enters the command and hangs.

   ```sh
   ROOT=$(ls -d ~/.claude/plugins/cache/openai-codex/codex/*/ | sort -V | tail -1)
   CLAUDE_PLUGIN_ROOT=$ROOT node "$ROOT/scripts/codex-companion.mjs" task --fresh --effort <low|medium> --prompt-file <file>
   ROOT=$(ls -d ~/.claude/plugins/cache/xai-grok-build/grok-build/*/ | sort -V | tail -1)
   node "$ROOT/scripts/grok-bridge.mjs" run --fresh --effort <low|medium|high> --prompt-file <file>
   ```

   Never `--write`. Pass the prompt with `--prompt-file`: a trailing `-` is a literal prompt,
   and an unknown `--flag` is appended to the prompt. Use the main checkout as `--cwd`: the
   Codex broker can lock that folder until the session ends
   (`bun $HOME/.claude/scripts/codex-brokers.ts` lists them). No plugin: report the gap and
   ask; do not fall back to a raw CLI.

## Model and effort

Resolve what is installed at call time (`agy models`, `grok models`, the host's capabilities).
CLAUDE.md owns the model choice.

- Set effort explicitly: `low` for a lookup, `medium` for a second opinion, `xhigh` only when
  the user asks. An inherited `xhigh` once exhausted the weekly Codex quota.
- Claude always gets an explicit `--model`: a cheap tier for lookups, the mid tier for a second
  opinion.
- With no provider named, propose Codex through the gate. A double contrast sends the same brief
  to two providers; report agreement and disagreement, neither as fact.

## Brief

Apply `prompt-design`: context, the question, the expected answer and how you will verify it.
The other model does not inherit your context: include the relevant code or absolute paths.
For a plan, a diff or a decision, the brief keeps the second opinion independent: the user's
goal verbatim, the agreed definition of done, the user's decisions apart from your proposals,
and the checks you ran as claims with their commands. Leave out anything that anchors it: your
verdict, "already verified", or what to skip.
Every brief ends with these lines:

```text
Do not change any file: this is a read-only consultation.
Your reader is the agent that sent this message, not the user. Reply in plain English with `aos message reply`. Ignore house-style rules meant for the user, including the `ROBIN:` closing line.
```

For a plan, a diff or a decision, add:

```text
Try to refute the supplied plan, diff, or decision.
Find concrete failure cases, missing requirements, and simpler alternatives.
For each objection, state the evidence or test that would confirm it.
If you cannot refute it, state what you checked.
```

## Limits

- After a consultation through Agentic OS, check `git status`: nothing should have changed.
- Answer each finding: accepted and fixed, or disputed with evidence (`path:line`, a command
  and its output). A dispute you cannot settle goes to the user.
- Rewrite its answer in the house voice; keep code, errors and quotes verbatim; label what you
  did not verify.
- Implementation belongs to you or to a session the user authorized, never to a consultation.
