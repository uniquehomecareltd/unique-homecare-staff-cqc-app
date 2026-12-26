# [Project name]

_Replace the heading above with the project's name, and this line with one sentence describing what this app does for users._

## Run & Operate

- `pnpm --filter @workspace/api-server run dev` — run the API server (port 5000)
- `pnpm run typecheck` — full typecheck across all packages
- `pnpm run build` — typecheck + build all packages
- `pnpm --filter @workspace/api-spec run codegen` — regenerate API hooks and Zod schemas from the OpenAPI spec
- `pnpm --filter @workspace/db run push` — push DB schema changes (dev only)
- Required env: `DATABASE_URL` — Postgres connection string

## Stack

- pnpm workspaces, Node.js 24, TypeScript 5.9
- API: Express 5
- DB: PostgreSQL + Drizzle ORM
- Validation: Zod (`zod/v4`), `drizzle-zod`
- API codegen: Orval (from OpenAPI spec)
- Build: esbuild (CJS bundle)

## Where things live

_Populate as you build — short repo map plus pointers to the source-of-truth file for DB schema, API contracts, theme files, etc._

## Architecture decisions

_Populate as you build — non-obvious choices a reader couldn't infer from the code (3-5 bullets)._

## Product

_Describe the high-level user-facing capabilities of this app once they exist._

## User preferences

_Populate as you build — explicit user instructions worth remembering across sessions._

## Gotchas

_Populate as you build — sharp edges, "always run X before Y" rules._

- Local source-document malware scanning requires the Nix `clamav` system dependency in `.replit` **also present in the production runtime**, outbound access to `database.clamav.net`, and a writable temporary filesystem. It sends no uploaded document to a remote scanner. The first scan on each instance runs `freshclam` with `artifacts/api-server/scripts/freshclam.conf` and downloads verified main/daily databases (~110 MB) into `${CLAMAV_DB_DIR}` (default: `/tmp/homecare-source-clamav-<uid>`). It checks for updates every 12 hours per process, including after instance startup. No DB, update failure, scanner failure, capacity/limit hit, or timeout means scan **error**, never clean; uploads remain quarantined. Budget up to 100s for update plus 45s scan plus 15s queue wait (<5-minute scan lease). Provision enough RAM for the signature database and disk space for its download. To prewarm manually: `mkdir -p /tmp/homecare-source-clamav-$(id -u) && freshclam --config-file=artifacts/api-server/scripts/freshclam.conf --datadir=/tmp/homecare-source-clamav-$(id -u) --user=$(id -un)`. For a durable DB location set absolute `CLAMAV_DB_DIR` in both the API and prewarm environment; never put signature databases in Git. Verify deployment binaries (`clamscan`, `freshclam`) are on `PATH` and CDN downloads work before accepting uploads. Smoke test locally with `CLAMAV_SMOKE=1 pnpm --filter @workspace/api-server exec tsx --test src/lib/sourceMalwareScanner.test.ts`.

## Pointers

- See the `pnpm-workspace` skill for workspace structure, TypeScript setup, and package details
- Staff-portal emails (application links, referee requests, paperwork and health-form reminders) are sent only after a manager approves a preview, via the Resend connector. Outside the published app (`REPLIT_DEPLOYMENT` unset) only `@resend.dev` synthetic addresses can be emailed. Real recipients need a verified Resend sending domain and `PORTAL_EMAIL_FROM` (falls back to `RECOVERY_EMAIL_FROM`, then `onboarding@resend.dev`, which Resend only lets you send to your own address). Links in these emails use `PUBLIC_APP_URL`.
