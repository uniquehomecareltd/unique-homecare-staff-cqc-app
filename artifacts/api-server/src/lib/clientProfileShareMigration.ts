import { db } from "@workspace/db";
import { sql } from "drizzle-orm";

// No legacy links are inferred. The manager must opt in for each profile.
export async function migrateClientProfileShares(connection: Pick<typeof db, "execute"> = db) {
  await connection.execute(sql`
    CREATE TABLE IF NOT EXISTS client_profile_shares (
      profile_id uuid PRIMARY KEY REFERENCES clients(id) ON DELETE CASCADE,
      care_client_id integer NOT NULL UNIQUE REFERENCES care_clients(id) ON DELETE CASCADE
    )
  `);
}