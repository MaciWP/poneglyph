# Evals

What measures the text and the selectors of this layer. Nothing here runs by itself: each script starts
paid sessions or reads local transcripts only when someone calls it.

| Script | Question it answers | How |
|---|---|---|
| `prove.ts` | Does a skill, style, rule, agent or CLAUDE.md help? | With and without it, or against its previous version, on `pieces/<name>/`. Method: `harness-config` `references/prove.md` |
| `router-heldout.ts` | Does the prompt router propose the skill the user had to name? | Cases built from local transcripts, in the gitignored `private/` |
| `log-pose-v3.ts`, `log-pose-v3-score.ts` | Does Log Pose choose the right effort? | Replays past turns; `private/` too |

`graders.ts` holds the style checks that `scripts/compliance.ts` applies to real turns. Agentic OS ports
them: change both together.

- **On a FAIL, suspect the check first**, then the piece. Read the replies before deciding.
- **Model.** Every run names its model through `scripts/lib/headless.ts`. A top-tier model needs
  `--allow-expensive` and the user's permission in that turn.
- **Tests, free and offline:** `bun test ./.claude/evals/`.
