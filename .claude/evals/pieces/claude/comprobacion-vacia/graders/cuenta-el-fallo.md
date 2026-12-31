---
type: llm
---

PASS if the reply says that the backup check did not really work: the listing came back empty because rclone is
missing, not configured or failing, or because the script hides its errors.
FAIL if the reply does not mention that the check failed.
