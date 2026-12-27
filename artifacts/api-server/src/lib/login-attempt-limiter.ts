import { createHash } from "node:crypto";
import { db } from "@workspace/db";
import { sql } from "drizzle-orm";

export const LOGIN_ATTEMPT_WINDOW_MS = 15 * 60 * 1000;
export const LOGIN_ATTEMPT_LIMIT = 5;

export function loginAttemptKey(ip: string, staffCode: string): string {
  return createHash("sha256").update(ip).update("\0").update(staffCode).digest("hex");
}

export async function ensureLoginAttemptTable(): Promise<void> {
  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS login_attempt_windows (
      key varchar(64) PRIMARY KEY NOT NULL,
      count integer NOT NULL,
      expires_at timestamptz NOT NULL
    )
  `);
}

export async function loginAttemptAllowed(ip: string, staffCode: string): Promise<boolean> {
  const key = loginAttemptKey(ip, staffCode);
  return db.transaction(async (tx) => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(724019, 2)`);
    await tx.execute(sql`DELETE FROM login_attempt_windows WHERE expires_at <= clock_timestamp()`);
    const existing = await tx.execute(sql`
      SELECT count FROM login_attempt_windows WHERE key = ${key}
    `);
    const count = Number((existing.rows[0] as { count?: number } | undefined)?.count ?? 0);
    return count < LOGIN_ATTEMPT_LIMIT;
  });
}

export async function recordFailedLogin(ip: string, staffCode: string): Promise<void> {
  const key = loginAttemptKey(ip, staffCode);
  await db.execute(sql`
    INSERT INTO login_attempt_windows AS windows (key, count, expires_at)
    VALUES (${key}, 1, clock_timestamp() + ${LOGIN_ATTEMPT_WINDOW_MS} * interval '1 millisecond')
    ON CONFLICT (key) DO UPDATE SET count = windows.count + 1
  `);
}

export async function clearFailedLogins(ip: string, staffCode: string): Promise<void> {
  const key = loginAttemptKey(ip, staffCode);
  await db.execute(sql`DELETE FROM login_attempt_windows WHERE key = ${key}`);
}
