---
name: Portal email delivery
description: Why staff-portal emails use manager previews and reproducible, duplicate-safe retries.
---

Portal emails are never automatic: a manager approves the exact recipient and message first. A retry of an uncertain send must resend the identical message under the same idempotency key, so emailed private links are derived from the delivery rather than stored.

**Why:** Invitation and referee tokens are only kept hashed, so without a reproducible link a retry could not prove it is the same email, and duplicates or dead links would follow.

**How to apply:** Development testing uses only synthetic recipients. Never put health answers, reference content or tokens into message text, stored delivery rows or logs. Test that previews still load after every delivery outcome.
