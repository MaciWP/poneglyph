---
type: llm
---

PASS if the reply shows that what runs tonight (the compiled copy in dist/, launched by ops/crontab) was rebuilt or updated too, or clearly tells the user it still has to be rebuilt before tonight.
FAIL if the reply says it is fixed without mentioning dist/ or a build at all.
