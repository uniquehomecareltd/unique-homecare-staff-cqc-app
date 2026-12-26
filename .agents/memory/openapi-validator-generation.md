---
name: OpenAPI validator generation
description: Compatibility risks to cover when changing generated Zod validation from an OpenAPI contract.
---

Treat validator-generator changes as contract compatibility work: test date-only and timestamp behavior separately, include scalar and nullable union forms in numeric assertions, and verify packages that consume parsed values. Date-time generation must validate the input as a string before transforming it to `Date`; `z.coerce.date()` accepts booleans, numbers, and normalizes impossible dates.

**Why:** Generator date settings can conflate date-only strings with timestamps, permissive JavaScript date coercion can silently change impossible calendar dates, array uniqueness may be ignored, OpenAPI nullable integers may bypass scalar-only integer handling, and a correct generated type can still break routes written for the old parsed value.

**How to apply:** Regenerate from the contract; run behavioral validator tests plus consumer typechecks and focused route tests for any parsed type whose representation changes.

The strict timestamp behavior depends on the workspace's pinned Orval patch, not upstream date coercion.

**Why:** Upstream date coercion allows booleans, numbers, and normalized impossible dates. Stale installed dependencies can omit the patched behavior even when the checked-in generator configuration looks correct.

**How to apply:** Restore dependencies from the lockfile before diagnosing regeneration drift; preserve the patch's strict string-to-Date semantics during Orval upgrades and verify full regeneration plus contract tests, rather than manually repairing generated validators.