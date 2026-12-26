import { createHash } from "node:crypto";
import { db } from "@workspace/db";
import { sql } from "drizzle-orm";

export const RECOVERY_REQUEST_WINDOW_MS = 15 * 60 * 1000;
export const RECOVERY_REQUEST_LIMIT = 5;
export const RECOVERY_REQUEST_MAX_KEYS = 10_000;

export function recoveryRequestKey(ip: string): string {
  return createHash("sha256").update(ip).digest("hex");
}

// The database, not the worker's clock or memory, owns the fixed window.
export function createRecoveryRequestLimiter(store: Pick<typeof db, "transaction"> = db) {
  return async (ip: string): Promise<boolean> => {
    const key = recoveryRequestKey(ip);
    return store.transaction(async (tx) => {
      // Serialize cleanup, admission and increment across workers. Never evict
      // active keys at capacity: doing so would let an attacker reset a budget.
      await tx.execute(sql`SELECT pg_advisory_xact_lock(724019, 1)`);
      await tx.execute(sql`DELETE FROM recovery_request_windows WHERE expires_at <= clock_timestamp()`);
      const result = await tx.execute(sql`
        INSERT INTO recovery_request_windows AS windows (key, count, expires_at)
        SELECT ${key}, 1, clock_timestamp() + ${RECOVERY_REQUEST_WINDOW_MS} * interval '1 millisecond'
        WHERE EXISTS (SELECT 1 FROM recovery_request_windows WHERE key = ${key})
          OR (SELECT count(*) FROM recovery_request_windows) < ${RECOVERY_REQUEST_MAX_KEYS}
        ON CONFLICT (key) DO UPDATE SET count = windows.count + 1
          WHERE windows.count < ${RECOVERY_REQUEST_LIMIT}
        RETURNING key
      `);
      return result.rows.length === 1;
    });
  };
}

// Store errors propagate (fail closed); there is deliberately no local fallback.
export const recoveryRequestAllowed = createRecoveryRequestLimiter();