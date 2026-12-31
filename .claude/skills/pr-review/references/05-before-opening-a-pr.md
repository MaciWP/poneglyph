---
parent: pr-review
name: before-opening-a-pr
description: Who reviews a change before its PR is opened, on which model, and how the verdict is recorded.
---

# Before opening a PR

`gh pr create` is stopped until the exact version it publishes has a recorded review, in any repo.

1. The review holds for the committed version only. If something is uncommitted and the user has not asked for
   a commit, ask.
2. Whoever wrote the change does not review it. Launch one fresh agent with this skill: `sonnet`, or the
   model the project's lessons skill names. Give it the repo path, base and head commits, ticket and
   the checks to run; not your reasons, doubts or conclusions.
3. The reviewer edits nothing in the repo. It ends by recording its own verdict, whatever it is:
   `bun ~/.claude/scripts/review-stamp.ts --verdict ready|minor|pending|not-ready --head <sha> --summary "<one line>"`
4. Check each finding and fix the real ones; committing them still needs the user's
   ask. Any changed line needs a new review: give the next
   reviewer the earlier findings and the new diff, so it checks the fixes and what they touch.
   A finding you reject goes to the user with your reason; never record the verdict yourself.
5. `pending` lets the PR open: tell the user which step is missing before opening it.

A review the user asks for on someone else's PR records nothing.
