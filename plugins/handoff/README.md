# Handoff

Native Claude Code mod that watches for session degradation or plan switches, writes a
structured 8-section handoff document (mode `0600`, secrets scrubbed), clears the session,
and resumes automatically. Agentic OS is not required.

## Load

Listed in `.claude-plugin/marketplace.json`. Enable `handoff@poneglyph` in
`.claude/settings.machine.json`, run `sync-poneglyph`, then `claude plugin install
handoff@poneglyph`.

## Triggers

- **Explicit request (`user-request`)**: type `/handoff`, `haz un handoff`, `prepara el traspaso`
  or `do a handoff`. The active mod consumes standalone requests from the composer or bridge
  in `prompt.submit`, before the skill renders. It schedules the usual idle check without a
  model turn and logs `requested`. Requests bypass the post-clear cooldown but still wait for running work and drafts.
  Messages with attachments, additional instructions or quoted examples pass through.
  Without the mod, or with an explicit output path (`/handoff notes.md`), the shared skill
  writes the document and leaves clearing and resuming to the user.
- **Language drift (`english-drift`)**: reuses Robin's per-answer `languageOf` verdict and
  `lastPromptLang` via `$.robin.status()`; fires after `HANDOFF_ENGLISH_STREAK` (default `2`)
  consecutive strong English answers unless the user explicitly asked for English or wrote the
  prompt itself in English.
- **Robin canary lost (`robin-lost`)**: two judged answers without `ROBIN:` in this session.
  Robin preserves the streak on `wait` and `skip` and resets it on `ok`. A loss still visible
  when the cooldown expires can trigger then.
- **Workboard plan switch (`workboard-plan-switch`)**: Workboard reports a non-empty
  `replace: true` with disjoint IDs and low overlap in top-level title words. For recycled
  IDs, the mod also checks for new open work after completion, including completion and
  replacement in one turn. With a previous plan it looks for a new open feature title or
  a different ticket. Without observed completion it requires both changes. Reopening the
  same plan or emptying the board alone does not count. New work that writes no handoff still
  names the session after the new plan's first open feature, logged as `plan-named`. That covers a
  switch inside the post-clear cooldown, where the context is fresh. It also covers a resumed
  session's first plan when none of its features matches the handed-off plan: a finished plan is
  not restored, so no switch can be seen there.
- **Workboard plan end (`workboard-plan-end`, optional)**: fires on plan completion only when
  `HANDOFF_ON_PLAN_END=1`.
- **Pre-compaction limit (`pre-compact` / `compact-limit`)**: fires right before compaction `N`
  (`HANDOFF_COMPACT_LIMIT`, default `2`) once `compactions >= N - 1` and effective context fill
  reaches `HANDOFF_PRE_COMPACT_PCT` (default `80` %), with `compactions >= N` as backstop.

## Document and Fallback

Each handoff uses a timestamped archive with the full source session ID under
`~/.cache/poneglyph/handoff/<project-slug>/`. The latest ten archives are retained. The mod
writes no copy shared by the project, since concurrent handoffs would overwrite it. It leaves
`handoff.md` alone: the manual `handoff` skill writes there. Only the archive is used for resume, including manual clear
and retries. A failed publication gets one retry after 100 ms using the same document. If both
attempts fail to publish and read back the exact archive, the session stays open. A missing or
changed archive at resume stops the transfer.

A chain of handoffs keeps one title. The mod stores it per session in `$.store` (`title:<session>`):
a `/rename` the person types sets it, and each handoff carries it to the next session. The writer
sees it and compares it with the `Goal` it writes: it repeats the title while it still names that
work, and writes a new one when the work moved on (logged `title-changed`). A plan switch always
gets a fresh title, and a stored title an older version cut with «…» is completed. A repeat with
other casing or punctuation, or no usable title, keeps the stored one. The name carries no time
and no handoff label.

The writer returns a title and a 2-4 sentence summary, and writes every section in Spanish
(es-ES) under the fixed English headings the mod parses. A generic or missing title falls back
to the first sentence of `Goal`. A new title over 90 characters goes to a short `haiku` call
that rewrites it within the limit (logged `title-shortened`); a new plan's name over the limit gets
the same call. If that call fails or answers with a title that is itself cut («…»), the title is cut
between words at 90 characters. A name the person typed with `/rename` is kept whole, at any
length. The summary is cut between sentences at 900. The writer also names the repository of ambiguous identifiers, records
what stayed unverified and the open risks, copies verbatim a deliverable that exists only in the
conversation, and never predicts what the user will bring. When the next step is a question to
the user, the resumed session asks it. The document opens with `# <title>`, the summary, and a line
with the machine's local time (`date`; UTC when it fails), the source session, the reason in
Spanish and the handoff id (`<stamp>-<session 8>`). A person sees the same on three
surfaces: a toast while the document is written, the new session's name (`/rename <title>`,
best effort), and the first message of the resumed session, which opens with
`Retomando «<title>» (<time>, desde la sesión <id>, motivo: <reason>)`, the summary and
`Handoff <id>.`. Before each submit the mod looks for that marker in the session's messages,
so a dropped submit that still landed is never sent twice.

An update replaces the mod on disk, never the code a running Claude Code process loaded: `/clear`
and a handoff keep the old version. `/reload-plugins` loads the new code into the running terminal,
as a restart does, and resets every mod's in-memory state the same way. The mod keeps the version
its manifest had at its first check. When it activates, every 15 s and when a handoff starts, it
compares that version with the manifest now at its root (a directory marketplace serves the
checkout in place) and with the plugin registry entry (`installed_plugins.json`) installed beside a
cached copy. On a difference it logs `stale-version`. Once the registry lists the newer version
(an install finished; a bump in a checkout still being edited loads nothing) and the session is idle (no turn, draft,
agent, background task, handoff or pending resume) it runs `/reload-plugins` itself, with the toast
"Cargo el mod handoff <installed> con /reload-plugins…", and logs `reload-requested`. A mark in
`$.store`, keyed by session and version, survives the reload: the new copy logs `reloaded`, shows
"Mod handoff actualizado de la <from> a la <to>…" and deletes it, and a session never asks twice
for one version. When the reload cannot run or leaves this copy running, the mod shows and notifies
once "Esta terminal ejecuta el mod handoff <running>, pero está instalada la <installed>. Ejecuta
/reload-plugins o reinicia la terminal…" and logs `reload-unavailable` with `why`. The handoff
toast says the new version loads afterwards, or repeats that advice. The first check logs
`version-check` with the root, both versions and any read error. Copies older than 0.2.16 only warn.

Documents and log rows go through `$.fs.write`. Process calls receive only fixed commands
and paths, so quoted commands and settings paths stay in the document. Before writing,
the mod checks directory ownership, sets the cache and project directories to `0700` and
verifies the mode with BSD or GNU `stat`. It rejects symlinks at either directory or the
destination. Each write creates a unique sibling with `ifVersion: 0`, requires a successful
`chmod 600` and publishes with `$.fs.rename`. A refusal leaves the destination alone.
Secret scrubbing is heuristic. The document conveys context and grants no permissions.

The files section lists observed edits, then only the Git status lines this session edited, the
writer named, or that sit under a directory it cited with a trailing slash; the rest of the shared
tree becomes one count (after `None.` when nothing is related). An edit made through the shell
that the writer does not name falls into that count. Both lists show omission counts above 60 entries. The branch comes from
the symbolic ref even before the first commit (`head: "unborn"`). Workboard check counts cover the
last eight entries and show only when one of them reported a result.

Workboard states can lag the work. The writer sees the recorded states and may return an optional
`## Task states` section, one `id: state` line per task its results contradict. The mod applies
only lines for existing tasks with a state the board knows, to the document and to the restored
plan alike. A task the session marked completed never changes state, not even to `failed`: any
change to it is dropped. The mod logs `task-states` with the lines it applied (`fixed`),
could not use (`unread`) and dropped (`refused`).

The primary writer uses `$.model.fork` (warm cache), cut after `HANDOFF_WRITER_TIMEOUT_S`
(default `180` s); a late answer is ignored. The fallback uses
`$.model.complete({ model: "opus", effort: "low" })`; a reply that spends its whole 2500-token cap may be
cut, so it is refused and the session is not cleared. After `/clear`, the mod
mechanically restores any open Workboard plan via `$.workboard.restore(...)` (keeping the JSON
block inside the archive as backup). If `$.command.run({ command: "clear" })` is disabled
(`HANDOFF_AUTO_CLEAR=0`), rejects, times out (10 s), or leaves the session id unchanged, the mod
latches `autoClearBroken` for the process so later handoffs go straight to the `AbovePrompt`
banner + `/clear` draft fill without waiting another 10 s, and auto-resumes once the user runs
`/clear`.

## Waiting for work

The mod checks live agents and uses the main `classic.Stop` background task list when
available. It also tracks shell, monitor and workflow IDs from tool results until a
terminal notification or TaskStop, and scheduled wakeups until delivery or cancellation.
The transcript scan that counts compactions also releases a task whose terminal notification or
TaskStop result reaches the transcript without a hook (a notification inside a turn, or an
account without `classic.Stop`). A `deferred` row with `why: background` names the waiting
`tasks`.
A completion notification alone never marks a turn busy. Without Stop or a terminal
signal, a known task can still defer a handoff. A new turn or draft during writing
defers the clear and causes a fresh document once idle.

## Compaction count

Where Claude Code seats its security default outermost (Team and Enterprise organizations),
`session.compact`, `session.append` and `classic.PostCompact` never reach an installed mod at a
compaction: the terminal says each hook "was skipped". The mod therefore reads the main
transcript (`$.session.info().transcriptPath`) from the size it had when the mod began watching,
and counts top-level `system` rows with subtype `compact_boundary`. It reads only what was
added, after each turn and every 15 s between turns, so a manual `/compact` or a handoff that
waits for the session to go idle needs no new prompt. Where `session.compact` does arrive it
counts too; the higher of the two counts wins, so one compaction never counts twice. After a
`/clear` the new transcript is read from its first byte. A session switched with `/resume` inside
a running process (`session.end` with reason `resume`, or a new session id seen before a read)
starts its count where its file stood then.
A compaction limit reached inside the post-clear cooldown fires when the cooldown ends, without
a new prompt. A `/clear` or `/resume` while the handoff is written or stored aborts it: no clear
and no resume. A handoff waiting for a `/clear` resumes only after a clear of the session it was
written in, and every retry goes to the session that clear opened; otherwise it is dropped
(`resume-dropped`).

The mod discards sibling snapshots on a session ID mismatch or a generation change during
evaluation. A silent session switch is only visible once the mod observes the new ID.

## Log

`~/.cache/poneglyph/handoff/<session>.jsonl` records `active`, `compaction` (with `source`),
`requested`, `armed`, `deferred` (with `why`, once per change of cause; `tasks` when it waits on background work), `writer-start`, `writer-end` (including fork effort when reported, and `forkTimedOut`), `task-states`, `title-changed`, `title-shortened` (lengths, or `failed`: `no answer`, `cut` or the length), `plan-named` (with `title`),
`scan-error` (once per new reason) and `scan-recovered`, `transcript-shrunk`, `transcript-switch`,
`follow` (a new session id), `cooldown-end`, `handoff`, `abort` (with `why`; `session-changed` also
names the `stage`), `resume-retry`, `resume-dropped` (with `why`), `resume-duplicate-skipped`, `rename-failed`, `stale-version`, `reload-requested`, `reloaded`, `reload-unavailable` (with `why`), `version-check`,
`resumed`, `resume-failed` and `error` (with `step`). `handoff` and `resumed` carry the handoff `id`; `handoff` also its `title`.
Log updates are serialized within each mod instance. The engine has no append operation,
so each update reads and replaces the session log. Logging is best effort, subject to the
engine’s 4 MiB file limit. Two processes updating the same session ID can race.

For the archive, each failed attempt records its path, attempt number, exit
code and scrubbed stderr, or a null exit code and scrubbed rejection. Details are clipped
to 200 characters. An archive verification failure records a read error or content mismatch.
`bun .claude/scripts/handoff-report.ts --days 14` sums them. `resumed` means the prompt was accepted. Check the successor transcript for the actual read.

## Verification

```sh
claude plugin validate plugins/handoff
claude plugin test plugins/handoff
bun test plugins/handoff/tests/core.spec.ts
```
