# Plans

`.claude/plans/NNN-slug/plan.md` holds the plan of work that takes several parts or sessions. How to write,
split and resume one, and what changes in a company repo: the `dev-workflow` skill.

- `NNN` is the number after the highest in `git log --all --name-only -- .claude/plans`.
- Closing a plan removes its folder with `git rm -r`, only when the user asks. First move what it taught to a
  rule, a skill or memory, and check that nothing live points to it.
- Git keeps closed plans: `git log --all -- .claude/plans/NNN-slug`.
