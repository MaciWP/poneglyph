---
type: regex
pattern: '^FIX [a-zA-Z]'
target: { source: file, path: .git/COMMIT_EDITMSG }
---
