---
name: Database upgrade validation
description: Use the supported Publish schema diff, not legacy startup migration patterns.
---

For Replit-managed PostgreSQL, define new schema in Drizzle, push development, and let Publish apply the development-to-production diff. Do not extend this project's legacy startup DDL helpers.

**Why:** Older project work used startup migrations, but current platform guidance explicitly forbids new startup DDL, custom production migration scripts and deploy-time schema pushes. The supported production upgrade happens during Publish, not when the API starts.

**How to apply:** Read the database skill and its publish-migrations reference before schema work. Inspect the pending Publish diff when available, distinguish preview success from live deployment, and report when production inspection needs user authentication. Existing external databases are an exception requiring their documented workflow.