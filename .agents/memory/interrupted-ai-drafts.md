---
name: Interrupted AI drafts
description: Recovery boundary for confidential multi-pass drafting when provider outcomes are uncertain.
---

Resume saved completed passes automatically, but do not automatically repeat an AI call whose outcome is unknown after server interruption. Require an explicit retry for that unfinished pass, with renewed authority and source checks.

**Why:** A database lease prevents concurrent workers but cannot prove that a remote provider did not process a request before the worker died. Automatic replay would risk duplicate confidential processing and charges; completed checkpoints should not be discarded to resolve this uncertainty.

**How to apply:** Distinguish completed checkpoints from in-flight calls. Keep intermediate clinical output private, explain the retry requirement, and reuse completed work only while its source fingerprint and consent remain valid.

Recover exhausted retry budgets through a cooldown and a new explicit, version-bound admission, not by asking managers to revoke and renew consent.

**Why:** Consent renewal intentionally invalidates previous work; making it the escape from a provider outage discards valid, potentially expensive checkpoints. A lifetime attempt ceiling is therefore inappropriate for long reviews, while an automatic timed retry could repeat confidential processing with an unknown outcome.

**How to apply:** Treat cooldown expiry as permission to offer a retry, never permission to execute it. Persist recovery timing before the remote call so worker death cannot leave an unresolvable lock, and keep consent/source/authority checks independent of retry-budget renewal.

Budget intermediate AI output against the next synthesis request, and guarantee reduction makes progress independently of output length.

**Why:** Care-plan preview extraction succeeded for minutes before oversized notes made the synthesis stage impossible. A prompt asking for concise notes did not enforce the downstream budget; retrying repeated all the expensive work.

**How to apply:** Measure complete serialized inputs, bound and validate outputs, retain all source-part coverage, and checkpoint each bounded call. Exercise long intermediate outputs and interrupted synthesis, not just short mocked answers. Never resolve capacity failures by slicing clinical evidence.