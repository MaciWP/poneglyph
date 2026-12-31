---
parent: harness-config
name: evaluate
description: The criteria to judge any tool or piece (skill, mod, hook, MCP, plugin, external tool), and how to review every skill at once.
---

# Evaluate a tool or a piece

## Criteria

First the gates. One "no" ends it: do not install, or turn it off.

| Gate | Question | Evidence |
|---|---|---|
| Need | Does it fix something that has really failed, and that nothing here or in the harness already does? | The real case; the search |
| Security | What does it read, run and send? Which permissions and secrets does it ask for? Who publishes it? | Its code, its page, a pinned version |
| Works here | Does it load in every harness that will use it? | Seen loaded, not read in a README |

Then measure it, with it and without it, on the same requests:

| Criterion | What to look at | With |
|---|---|---|
| Quality | Is the result right? Which cases get worse? | `prove.ts`, the score per case |
| Reliability | Does it come out the same every time? When it breaks, does it say so? | The worst run, not only the average |
| Fixed tokens | What it adds to every session, used or not | `bun run budget`, `/context all` |
| Tokens in use | What it reads and writes when it runs | `prove.ts`, "per run" |
| Speed | Seconds until the answer | `prove.ts`, "per run" |
| Money | USD per run, plus any subscription | `prove.ts`, "per run"; its price page |
| Verbosity | Words in the reply that say the same | `prove.ts`, "reply of N words" |
| Activation | Does it start when it should, and stay out when not? | [skill.md](skill.md) §Measuring a description |
| Fit | Does it contradict or repeat another piece that loads with it? | Search the topic in what always loads |
| Upkeep | Who maintains it, last release, lines we take on, how to remove it | Its repository |

**Decide in this order:** gates, quality, reliability. Spending, speed and verbosity decide only between
options of equal quality; when quality goes up and so does spending, give both numbers and let the user
choose. Write "not measured" in a cell nobody measured. Leave out a criterion that does not apply.

End with one verdict per item: **keep**, **shorten**, **merge**, **remove**, **adopt**, **try** or **skip**.

## Review every skill

For "repasa mis skills" or "¿qué sobra?".

1. **Use.** `bun run skill-usage --days 30` (`--host agy|codex` for theirs), and `/skill-doctor` for the size of each listing. A hook or a
   mod that forces a skill inflates its count, and so do trials and reviews of the skill: count them
   apart. A guard is worth having even if it rarely starts.
2. **Pick candidates**, cheapest first: never used, same job as another one, done by the harness today,
   or long and used often. The last group saves the most.
3. **Propose the list** with use, size, reason and number of runs. Stop: the user chooses which to measure.
4. **Read real cases** of each chosen one before paying for a trial: what it changed after it loaded,
   which references were opened, what the user corrected or repeated. Extract those turns with a
   script; never hand over a whole transcript. Look at public skills for the same job, and ask whether
   one line in `CLAUDE.md` would do.
5. **Measure one at a time** with [prove.md](prove.md). First against nothing: a skill that adds nothing
   is not worth shortening.
6. **Shorten** the ones that help: cut what the model already does without it, one block at a time, and
   compare with `--against HEAD`. Keep the cut only on SAME or HELPS.
7. **Report** a table with the criteria that decided. Remove or merge only what the user approves.
