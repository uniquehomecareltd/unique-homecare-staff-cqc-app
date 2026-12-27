# Unique Homecare Staff / Carer & CQC Compliance App

Staff portal and CQC compliance workspace for Unique Homecare Services Ltd.

## Run locally

```bash
pnpm install
export DATABASE_URL=postgresql://homecare:homecare@127.0.0.1:5432/homecare
pnpm run build
PORT=8080 COOKIE_SECURE=false pnpm start
```

The API serves the built frontend. Health check: `GET /api/healthz`.

On a fresh database the app creates the existing Drizzle schema, then seeds CQC domains, KLOEs, questions, and staff accounts only when those tables are empty. If a production dump has already created `users`, baseline `CREATE TABLE` is skipped.

Uploads are written to `UPLOAD_DIR` (default `data/uploads`) and mirrored into PostgreSQL table `local_stored_objects` so files survive container restarts.

Optional `OPENAI_API_KEY` / `AI_INTEGRATIONS_OPENAI_API_KEY` and `RESEND_API_KEY` enable AI and email. The server starts without them.

A manager gives each new staff member a one-time PIN. The portal then asks them to choose a personal PIN. First-admin setup from the sign-in page is closed.
