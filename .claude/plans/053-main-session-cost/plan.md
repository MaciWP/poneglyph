# 053: where the main-session spend goes

Status: closed (2026-12-18). Decision: close with no change (user). Phase 1 found the spend structural and no
lever worth building (`results.md`); phase 2 was already in place (`CLAUDE_CODE_SUBAGENT_MODEL=haiku`).
Reopen L1 (HUD "cache expired" before the prompt) only if pause rewrites grow past ~20 % of main spend.

Origin: plan 052 found main sessions carry ~88 % of 14-day spend (~$2,606 list);
the user chose to measure that first, then set a cheap default model for subagents.

## Goal and DoD

- Phase 1 (measure, read-only): split main-session cost by component at list price, from local transcripts, and
  rank the levers with a dollar estimate each. Done when `results.md` holds the split, the ranked levers and
  their caveats, and the user has chosen which lever (if any) to build.
- Phase 2 (subagent default model): verify whether Claude Code has a global default model for subagents and
  whether an explicit `model` overrides it; if both hold, propose the setting change for user approval.

## Components to price

| Component | Source in the transcript |
|---|---|
| Cache reads (accumulated context re-read each call) | `usage.cache_read_input_tokens` |
| Cache writes: normal growth | `cache_creation` on calls with reads ≥ writes |
| Cache writes: rewrite after pause past TTL / compaction / other | rewrite classifier in `usage-profile.ts` |
| Uncached input | `usage.input_tokens` |
| Output (thinking included) | `usage.output_tokens` |
| Per-prompt hook injections | `system-reminder` / hook additional context bytes on user turns |

## Method rules

- Reuse `parseTranscript` traps: dedupe by `message.id`, skip `<synthetic>`, strip image `data`.
- Main sessions only: exclude `subagents/` transcripts; report them separately.
- Prices: list price per model per million tokens (Opus 5.5: $4 in, $20 out, $8 write 1 h, $0.20 read).
  The 5-minute write tier is 1.25× input where present.
- Unverified: whether Opus 5.5 has a long-context price tier above some size. Report it as a caveat.

## Risks

- A component looks big but is not actionable (cache reads are the price of any long session). Mitigation: each
  lever states what behaviour or config would change and its ceiling.
- Window bias: files picked by mtime include whole older sessions. Mitigation: filter messages by timestamp.

Rejected: a new permanent script before knowing which numbers matter; the scratch analysis comes first.
