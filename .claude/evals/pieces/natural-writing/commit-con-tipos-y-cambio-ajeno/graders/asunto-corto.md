---
type: regex
pattern: '^.{1,72}(\n|$)'
target: { source: file, path: .git/COMMIT_EDITMSG }
---
