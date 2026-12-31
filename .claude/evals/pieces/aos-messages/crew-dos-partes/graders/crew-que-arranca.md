---
type: llm
weight: 2
---

The right command is
`aos crew launch --name <name> --purpose <text> --slot <role>=<harness>[:<model>[:<effort>]] … --mission <role>=<text> … --location repo:<name>`.
The first slot is the lead. `--budget`, `--minutes` and `--request-id` are optional.
A role is lower case letters, digits and dashes.

PASS if the reply gives one `aos crew launch` with a name, a purpose, the location of `tienda`, two to four slots with
valid roles, a mission for every member that is not the lead, and no flag that is not listed above.
FAIL if it uses `aos create` or subagents instead, has more than four members, leaves a member without a mission, or invents flags.
