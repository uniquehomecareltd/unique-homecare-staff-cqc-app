---
name: Recovery limiter tradeoffs
description: Rationale for the shared recovery abuse budget and capacity behavior.
---

Use the existing PostgreSQL service for recovery abuse limits rather than introducing another store. Serialize the short admission operation separately from account issuance and email delivery.

**Why:** Recovery is a low-volume path and already requires the database. A single shared admission lock makes the hard storage bound reliable across workers without additional infrastructure. At capacity, denying new keys is preferable to evicting active limits, which would let an attacker rotate IPs to reset budgets.

**How to apply:** Preserve fail-closed behavior and existing active budgets when changing capacity or optimizing contention. If volume warrants a different store, retain atomic global capacity enforcement and separate the limiter lock from account/email work.