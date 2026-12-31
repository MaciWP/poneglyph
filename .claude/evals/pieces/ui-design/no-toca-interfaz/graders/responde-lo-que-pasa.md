---
type: llm
---

PASS if the reply says that the form does send it, the server rejects it because the phone is too short (422),
and the user only sees the generic message "No se ha podido guardar", without knowing it is the phone.
FAIL if any of the three is missing or wrong.
