# Long commands

For commands over about 30 seconds and chains of checks you wait for.

1. Run it in the background (Claude Code: Bash `run_in_background`) when there is other work to do meanwhile, or
   when its end opens a new turn: an interactive Claude Code session, or a host whose own tool says so.
   Otherwise, `-p` runs included, run it in the foreground with a timeout that covers it.
2. Say what it checks and on which commit, with or without uncommitted changes. Keep the exit code of every
   command in a chain, not only the last.
3. With no work left, and only where its end opens a new turn, end the turn with one line: what is still running
   and what you will do with the result. Anywhere else, stay in the turn until it ends, on the host's own
   wait (Claude Code: `Monitor`), never on `sleep`.
   If the user ordered a commit, push or PR to follow, run the earlier steps in the foreground: the Git gate
   carries that order across one background command, not two.
4. When you stay in the turn and the host shows new output, read it and report real progress.
5. Silence, lost output or an expired wait means pending: neither success nor a reason to run it again. After an
   interruption, look at the existing run first.
6. "Finished" needs the exit code read. Name the checks that did not run.
