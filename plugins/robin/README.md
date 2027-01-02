# Robin

Claude Code mod for two duties of the output style: the closing `ROBIN:` line, a canary whose absence
means the context may have degraded, and notes in Spanish. During a session it is the only piece that
checks them.

- **Box.** A reply that ends with the line shows it in a box, drawn as markdown so its links
  open on a click. It is amber, «ROBIN · TE TOCA A TI», when the line asks the person for something,
  and grey otherwise. It never says that the work is finished: the words alone do not tell.
  It is read from the drawn text, so it also shows after a resume.
- **Missing line.** When a main-loop answer ends without it, the chat gets one line («Falta la línea
  ROBIN…») and Claude reads one line of context with the next prompt of that session. Subagents,
  interrupted turns and «No response requested.» do not count, nor does an answer given after
  background work was launched, or reported back, since the person last wrote.

- **Note in English.** When the last visible note of a main-loop turn is in English, Claude reads one
  line of context after its next tool result, once per turn. An API error, which Claude Code shows in
  English, is not a note. Each reminder leaves one line in `~/.claude/learned/hook-runs/`.

It offers nothing to other mods. How often the line is there is measured from the
transcripts: `S-ROBIN` in `.claude/scripts/compliance.ts` and in the Agentic OS Panel.

New sessions load it from this folder. Tests: `claude plugin test plugins/robin`.
