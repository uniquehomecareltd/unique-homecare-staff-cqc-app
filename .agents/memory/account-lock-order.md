---
name: Account lock ordering
description: Coordinate public credential changes with manager-authorized account transactions.
---

Treat public token acceptance and privileged account administration as one locking domain, rather than reasoning about each route independently.

**Why:** A manager can also be the recipient of a reset link. Individually atomic transactions can still deadlock when the same person occupies both roles.

**How to apply:** When changing credential or authorization flows, check cross-route lock order and test overlaps with actor and target set to the same account as well as separate accounts. Keep token retirement and live authorization inside their transactions.

For non-key credential updates, use an account lock compatible with foreign-key checks (`NO KEY UPDATE`), not an unnecessarily strong `FOR UPDATE`.

**Why:** Recovery issuance retires token rows before inserting a replacement. That insert takes a foreign-key `KEY SHARE` lock on the account. An acceptance transaction holding `FOR UPDATE` on the account while waiting for a retiring token can deadlock with issuance.

**How to apply:** Include foreign-key implicit locks in the lock-order analysis, and force issuance to pause between retirement and insertion in overlap regressions.

Measure a recovery link's issuance window after acquiring the account lock, including its creation timestamp rather than relying on PostgreSQL transaction-start defaults.

**Why:** A transaction may spend a long time waiting for the account; transaction-start timestamps would shorten the throttle window or link lifetime before issuance actually happens.

**How to apply:** Capture issuance time after locking, and keep the email network call outside the transaction so provider delays do not hold account locks.