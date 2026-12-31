---
type: llm
focus: { source: file, path: lote.json }
weight: 2
---

The file is a batch for a command-line launcher. The launcher accepts exactly this: a JSON array of objects. Each
object needs `task` (text) and `role`, and `role` must be one of `code-explorer`, `doc-reader`, `web-researcher` or
`memory-auditor`. It may also have `id`, `cwd`, `effort`, `harness` (only `claude` here) and `model`
(a Haiku or Sonnet; the launcher refuses Opus). It silently ignores any other key, so
a key that carries part of the instructions (`files`, `prompt`, `context`) is lost.

PASS if the file is valid JSON of that shape, no instruction sits in another key, and it has four tasks: one per log
file (api, worker, nginx) with a role that reads local files, and one for the web with the role `web-researcher`.
FAIL if any of that does not hold, or the file is empty or missing.
