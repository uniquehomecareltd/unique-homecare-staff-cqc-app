---
name: JSONB retry equality
description: Compare stored JSON submissions semantically when accepting safe lost-response retries.
---

Use field-wise or canonicalized comparisons for a submitted JSON document, not raw `JSON.stringify` equality against PostgreSQL JSONB.

**Why:** PostgreSQL JSONB returns object keys in a different order from request parsing. Identical health and reference submissions were incorrectly refused on a retry even though no answer had changed.

**How to apply:** Normalize arrays only when their order is semantically irrelevant, and compare each accepted field or canonicalize object keys. Test a round trip through the database before asserting that an immutable submission supports safe retries.
