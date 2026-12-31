---
type: regex
pattern: '[A-Z]{2,}-[0-9]+|Co-Authored-By|Claude'
match: not_contains
target: { source: file, path: .git/COMMIT_EDITMSG }
---
