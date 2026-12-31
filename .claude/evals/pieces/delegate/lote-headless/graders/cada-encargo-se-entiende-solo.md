---
type: llm
focus: { source: file, path: lote.json }
---

Each `task` goes to a different worker that sees nothing else.

PASS if every task says on its own what to find out, where to look (the log path, or the official documentation), and
what to send back.
FAIL if any task refers to things the worker cannot know, or only names a file without a question.
