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
   model the project's lessons skill names. Give it the repo path, base and head commits, the checks
   to run and what was asked: the ticket with its comments or the user's request word for word, and apart, quoted, what the user
   decided while planning. Not your reasons, doubts or conclusions. Without a request to give, ask the user first.
3. The reviewer edits nothing in the repo. It ends by recording its own verdict, whatever it is:
   `bun ~/.claude/scripts/review-stamp.ts --verdict ready|minor|pending|not-ready --head <sha> --summary "<one line>"`
4. Check each finding and fix the real ones; committing them still needs the user's
   ask. Any changed line needs a new review: give the next
   reviewer the earlier findings and the new diff, so it checks the fixes and what they touch.
   A finding you reject goes to the user with your reason; never record the verdict yourself.
   Give the user the reviewer's table of points checked too: they do not see its report.
5. `pending` lets the PR open: tell the user which step is missing before opening it. If what is pending is a
   design decision, ask it and do not open the PR until the user answers.

A review the user asks for on someone else's PR records nothing.
