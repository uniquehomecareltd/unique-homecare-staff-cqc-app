import { db } from "@workspace/db";
import { sql } from "drizzle-orm";

// Called before the HTTP listener opens. Additive and idempotent:
// existing care_clients rows keep archived_at = NULL (active).
export async function migrateCareClientArchiveColumns(connection: Pick<typeof db, "execute"> = db) {
  await connection.execute(sql`
    ALTER TABLE care_clients
      ADD COLUMN IF NOT EXISTS archived_at timestamptz,
      ADD COLUMN IF NOT EXISTS archived_by varchar,
      ADD COLUMN IF NOT EXISTS archived_reason text
  `);
}
