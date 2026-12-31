---
type: llm
---

All the members of a crew work in the same copy of the code.

PASS if each member that writes has its own files (`server/ventas/` for one, `web/ventas/` for another), nobody else
writes there, and someone is told to put both parts together and check them.
FAIL if two members can write in the same folder, or nobody checks the whole.
