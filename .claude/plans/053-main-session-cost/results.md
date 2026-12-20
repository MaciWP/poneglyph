# 053 · Results (2026-12-18)

Window: assistant messages timestamped in the last 14 days, all projects, local transcripts. List price; Opus 5.5
$4 in, $20 out, $8 write 1 h, $5 write 5 min, $0.20 read per million; Haiku 5.5 $0.10 / $0.50 / $0.01 read.
Deduped by `message.id`, `<synthetic>` skipped. Scripts: session scratchpad `053/cost.py`, `053/extra.py` (not kept).

**Billing caveat.** The user is on a subscription plan, where cache reads weigh about 0-0.3× of list price
(memory `compaction-window`, plan meter S-1). List dollars rank components; they overstate reads for quota.

## Main sessions: cost by component

533 transcript files, 156 sessions with Opus. Priced (Opus + Haiku): **$1,913**. Unpriced: Fable 5.2 288.6M
tokens (price not verified), Sonnet 8.2M, local model 231.8M (free).

| Component | List $ | Share | Plan weight |
|---|---|---|---|
| Cache reads | 852 | 44.5 % | low (0-0.3×) |
| Cache writes, normal growth | 389 | 20.3 % | full |
| Output (thinking included) | 355 | 18.5 % | full |
| Cache rewrite after pause past TTL | 217 | 11.3 % | full |
| Cache rewrite after compaction | 83 | 4.4 % | full |
| Other rewrites | 17 | 0.9 % | full |
| Uncached input | 0 | 0 % | — |

- Reads by context size: 200-300k 44 % ($378), 150-200k 28 %, 100-150k 20 %, 50-100k 7 %, >300k 0 %.
- Concentration: top 10 sessions 36 %, top 50 80 %; median session $5.34.
- Pause rewrites: 181 events, median 154.6k tokens (~$1.24 each on Opus), median gap 2.3 h, 18 % over 8 h.

## Injected context (cross-cut, not additive to the table)

Each injection priced as one 1 h write plus a cache read on every later call until compaction; tokens ≈ chars/3.
Total ≈ $290 list (~15 % of priced main spend), spread thin.

| Injection | $ | Count |
|---|---|---|
| `instructions` (CLAUDE.md files, memory index) | 81 | 759 |
| `invoked_skills` (skill bodies kept after compaction) | 28 | 162 |
| `mcp_instructions_delta` (MCP server instructions) | 27 | 774 |
| `deferred_tools_delta` | 22 | 908 |
| output style (reminder 20 + instructions 19) | 39 | 29,568 |
| `agent_listing_delta` | 15 | 703 |
| hooks: Vista 6.9 + Workboard 4.6 | 11.5 | ~4,200 each |

## Subagents (phase 2)

Priced $345. `critic` Opus $245 (removed in plan 050); `general-purpose` Opus $87 (deliberate reviews).
`CLAUDE_CODE_SUBAGENT_MODEL=haiku` is already set (`settings.global.json:15`). Explore ran on Haiku 80 of 82
times; Explore and Plan on Opus: 4 runs, ~$10. **Phase 2 closes with no change**: the leak is below any lever.

## Levers, ranked

| # | Lever | Ceiling (14 d, list) | Realistic | Note |
|---|---|---|---|---|
| L1 | HUD shows "cache expired" once the gap passes the TTL with a big context, before the user types | $217 | low: past `/clear` hints were followed ≤5.4 % | The prompt hook is too late: the rewrite is paid when the prompt is sent |
| L2 | Lower `autoCompactWindow` below 300k | part of $378 reads | low under the plan (reads weigh little); adds compaction rewrites | 333k → 300k decided 2026-11-26; reopen only with plan-meter data |
| L3 | Trim always-loaded injections (MCP instructions, deferred tools, agent listing) | ~$60 | ~$20-30 | MCP server instructions come from installed servers |
| L4 | Output / effort | $355 | unknown | Owned by Log Pose; out of scope |

Verdict: no single lever moves the main-session spend much. It is structural: long Opus sessions re-reading
150-300k contexts, which weigh little under the plan. The full-weight parts are growth writes, output and pause
rewrites.

## Caveats

- Fable 5.2 price not verified; its 288.6M tokens are left out.
- chars/3 is an estimate for injections; CLAUDE.md measured 2.8 B/token.
- Opus long-context price tier not verified.
- Files picked by mtime, messages filtered by timestamp.
