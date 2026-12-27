# Publishing the Staff Portal

This project uses Replit's managed database. New portal tables are declared in
`lib/db/src/schema/staff-health.ts` and `lib/db/src/schema/personnel.ts` and applied
to development with `pnpm --filter @workspace/db run push`.

**Production upgrade path:** the Replit Publish flow compares development and
production schemas, generates and validates the SQL diff, and applies it before
promoting the new application. Review the database changes in Publish. These
portal additions create tables and constraints; they do not intentionally drop
or rename existing tables. Do not choose to overwrite production data with test
data. Temporary browser test accounts and records were removed from development.

Do **not** add application-startup DDL, a custom production migration script, or
a deployment `db:push` hook. These bypass the managed Publish migration process.
Existing legacy startup migration helpers are not a pattern for new portal work.

The exact pending production diff could not be inspected in this agent session:
the platform required an authenticated user. Review it in the Publish UI before
publishing; the live schema has not been modified by the agent.

Official guidance:
- https://docs.replit.com/features/data-and-storage/publish-database-changes
- https://docs.replit.com/features/data-and-storage/development-and-production

After publishing, verify manager Staff Portal access and generate fresh live
applicant/referee invitations. Development invitations and accounts are not live
production records. Copyable invitation links use the configured published origin.
