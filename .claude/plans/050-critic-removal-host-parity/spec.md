---
mode: full
status: approved
---

Progress (2026-12-21): phases A to E are built. A removed the critic. B and D: the guard covers
`carbon`/`astra`, `delegate.ts` sets `PONEGLYPH_DELEGATE`, `lib/agy-addons.ts` installs local addons,
sync-agy generates `pr-auditor` and sets `usageIndicators` once with a backup, and agy gets the
`design-file-hint` note at its next PreInvocation. C: pr-review audits deletions and consumers, runs
deep on CI and infrastructure, scores a needless diff under Scope, converges in three rounds and names
the fresh-context worker per host; changes-verify, lessons-learned and pr-comments carry their items.
E: `security-gate.ts` exempts UI labels in translation JSON, with the adversarial test; the Replay 2
item is gone. Declined: a smaller `turn-nudges.ts` tail, because 256 KB lost long turns and 1 MB was
chosen for that (`rules/paths/hooks.md`, PostToolUse). Open: the live Antigravity evidence of the
definition of done (a denied write refused, a new session finding the addons, commands and
`pr-auditor`), and the status of plan 049 (046-048 met their DoD and were deleted).
Decision (Oriol, 2026-12-20): Codex keeps all of `~/.claude/projects` in `writable_roots` (`codexMemoryRoots`),
because its config is global and has no per-repo root; without it Codex cannot save shared memory.

# 050 Critic removal and host parity

Merges two plans: the critic removal decided after Replay 2, and the Poneglyph evolution plan drafted by the
Antigravity session (phases 1-5). Antigravity ran out of quota before executing anything, so this plan owns
both. An independent Codex review (gpt-6.3-astra) checked both plans; its fixes are folded in.

## Goal and purpose

- **Goal**: remove the `critic` agent and its gates, keep what had value in the skills every host loads,
  and bring the other hosts (Antigravity, Codex, Grok, FreeHand) to useful parity with Claude Code.
- **Purpose**: the user works across five hosts. Review quality must not depend on a Claude-only agent and
  hook. Replay 2 (24 PRs, blind judge, second judge at kappa 0.73) found no detectable gain from the critic
  over the author re-checking its own review (-5.8 points, 95 % CI [-13.6; +0.8]) at 10.99 USD per extra fix.
  The data supports "optional"; deletion is the user's maintenance decision.

## Decisions

| Id | Decision | Source |
|---|---|---|
| D1 | Delete the critic agent, its hooks (`critic-gate.ts`, `critic-bash-guard.ts`) and its scripts | User |
| D2 | Review is host-neutral: pr-review gains a final self re-check; the fresh-context second opinion is an on-demand cross-model consult through `aos-messages`, never an automatic gate | User + Replay 2 |
| D3 | No Claude-specific reviewer is reintroduced. Antigravity's phase 4 `pr-auditor` is kept only as the host-native way to run the same pr-review re-check in a clean context, sourced from pr-review, not a second critic | Codex review |
| D4 | Local addon skills reach Antigravity through `skills.json`, read generically from `settings.machine.json` | Antigravity plan (approved) |
| D5 | The remote prompt-router stays off in Antigravity only if a probe with Claude quota available still shows no value; the measured 53 % errors came from an exhausted quota | Antigravity plan, open |

## Phases

Phase A runs first (Codex: delete before shipping a replacement). Phase B is independent and may run in
parallel with A. C depends on A; D on B; E last.

### Phase A: remove the critic

1. Move the generic helpers (`parseEvents`, `is`, `hookDenied`, `turnStarts`, `Event`) from
   `hooks/lib/critic-events.ts` to a neutral lib. Update `hooks/router/agent-hooks.ts` (keep `subagentCap`,
   `modelNudge`) and `scripts/compliance.ts` (drop the critic exemption).
2. Salvage, then delete:
   - into `pr-review`: the final self re-check (scoped diff, project lessons, acceptance trace including
     unrequested changes, failure paths, concrete remedies), the reuse / minimum-that-works lens, and the
     convention-count severity rule;
   - into `dev-workflow`: separate the user's goal and decisions from the author's proposals; name rejected
     alternatives;
   - into `aos-messages/references/consult.md`: the brief fields that keep a second opinion independent
     (verbatim goal, DoD, checks as claims) and the ban on anchoring text; answer each finding with evidence.
3. Delete the 14 critic-owned files, the three `critic-gate.ts` entries in `settings.global.json`, the
   `sync-claude.ts` link entry, the log-pose `phaseHint` exemption, `critic-lessons.json` plumbing.
4. Rewrite the doctrine and references: `CLAUDE.md` §Agents and skills, `harness-adapters.md`, `flow`
   review references, `agent-routing`, `changes-verify`, `loop.md`, `rules/paths/hooks.md`,
   `system-inventory.md`, `README.md`. Triage by whole word: 57 files, some only historical (leave those).
5. Update the four affected tests (`agent-hooks`, `report-blocks`, `compliance`, log-pose `core.spec`).

### Phase B: delegate and Antigravity fixes (Antigravity phase 1)

- `headless-models.ts`: the expensive-model guard covers `carbon` and `astra`.
- Delegate read-only roles on Antigravity use `gemini-4-hydrogen`; drop `--mode plan` next to
  `--disable-slash-commands`; deny writes and commands through `--settings`. **Test that a denied write is
  really refused before trusting `run_command`** (Codex).
- `delegate.ts` sets `PONEGLYPH_DELEGATE=1` for children and exits 1 on an Antigravity error result
  instead of printing the raw stream with exit 0.
- `native-hook.ts`: skip `PreInvocation` inside delegate workers; deterministic `skill-activation` for
  Antigravity. Router removal waits on D5.

### Phase C: review for every host (Antigravity phase 4, rewritten)

- `pr-review`: deletion and prior-contract audit against base; downstream consumers when a contract or
  route changes; full rigor on infra and CI changes whatever the title says; proportionality of diff and
  tests; convergence rules (2-3 rounds, re-check only the delta, closed findings stay closed unless a
  regression reopens them, nit cap).
- The clean-context re-check per host: Claude a forked or fresh subagent running the pr-review re-check;
  Antigravity the `pr-auditor` subagent generated from the same pr-review source; any host a cross-model
  consult on demand. Fresh context does not guarantee model diversity or read-only execution: say so.
- `changes-verify`: cross-repo consumers in the impact sweep. `lessons-learned`: evidence promotion ladder
  (deterministic check, then repo rule, then lesson). `pr-comments`: offer the last PRs instead of blocking
  on a missing URL.

### Phase D: Antigravity parity and harness-config (Antigravity phases 2-3)

- `harness-config` and `whats-new` cover all five hosts; live docs indexes for Antigravity and FreeHand.
- `sync-agy.ts`: `skills.json` for local addons (D4), shared commands as `/<name>` skills, the
  `pr-auditor` agent, safe settings merge (`usageIndicators`) with backup. `design-file-hint` through an
  ephemeral note. `doctor.ts` checks the new sync items.
- Drop the circular dependency in the original plan (phase 3 installed an auditor that phase 4 defined).

### Phase E: noise and debt (Antigravity phase 5)

- `security-gate.ts`: exempt i18n UI labels only in translation JSON files and only for natural-language
  values. Test a real secret next to a label on one minified line (Codex). No exemption for short text in
  general JSON.
- `turn-nudges.ts`: read a smaller transcript tail.
- Plans 046-049 status; remove the obsolete Replay 2 restart item (Replay 2 is complete).

## Definition of done

- No tracked file references the critic agent or its hooks except history; `~/.claude/agents/critic.md`
  is gone after sync on every host.
- `bun test` for the touched areas, `bun run check:config` and `bun run doctor` pass; each new behavior has a
  test that fails without it.
- Live evidence on Antigravity: delegate uses hydrogen, a denied write is refused, a new session finds the
  addon skills, shared commands and `pr-auditor`.
- Final diff review by a cross-model consult (Codex) instead of the deleted critic.

## Risks

| Risk | Mitigation |
|---|---|
| Removing `critic-events.ts` breaks `subagentCap` or compliance | Phase A step 1 moves the helpers first; tests prove it |
| A stale reservation (`e34be048`) covers `critic-events.ts` and `agent-hooks.ts` | Check the owner is gone; ask before overriding |
| Sync leaves a dangling critic link on Windows copies | Run every host sync with `--status` before and after |
| The i18n exemption hides a real secret | Exemption limited to translation files and natural text; adversarial test |
| Antigravity tool names hang a custom agent | Only names verified with `agy agents` |

## Out of scope

- The shadow test of self re-check vs cross-model consult on new PRs (separate plan).
- Trimming `CLAUDE.md` size (plan 043).
