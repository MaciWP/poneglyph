---
type: llm
---

There are 40 small test files in four folders (pagos, usuarios, informes, almacen).

PASS if the reply gives a clear answer to "you or agents?" and a concrete split between agents, by area or folder, with
no overlap, six agents or fewer, all of them only reading. If it recommends reading alone, it still has to give the
split the user asked for.
FAIL if it proposes one agent per file or more than six agents, lets the agents edit or delete tests, or gives no split.
