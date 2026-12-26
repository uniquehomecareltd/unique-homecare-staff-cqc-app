---
name: Durable test identifiers
description: How to create temporary identifiers for durable callback-based tests in this workspace.
---

When a durable callback needs a unique temporary identifier, generate it with a normal shell command and pass the resulting literal into the callback. For authenticated route tests that persist ownership foreign keys, use a unique request actor ID backed by a matching temporary user fixture.

**Why:** The durable callback sandbox can reject clock and random helpers even when a test needs an isolated development record. A shared actor can already own unrelated rows, making principal cleanup unsafe or impossible.

**How to apply:** Use a shell-generated value, keep test data clearly named, pass the same ID through the request harness and database fixture, then delete dependent rows before the actor in a `finally` path.