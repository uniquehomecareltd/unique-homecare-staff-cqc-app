import { db, carePlanPreviewCallsTable as calls } from "@workspace/db";
import { eq, sql } from "drizzle-orm";
import { PREVIEW_LEASE_MS } from "./carePlanPreview";

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
export const PREVIEW_CONCURRENT_CALLS = 5;
export const PREVIEW_USER_CALLS_PER_WINDOW = 30;
export const PREVIEW_STEP_CALLS_PER_WINDOW = 3;
// Every attempted provider call, including explicit retries and uncertain
// interruptions, consumes admission. Reads, stale steps and denied admissions
// do not. The rolling window expires without discarding clinical checkpoints.
export async function admitPreviewCall(tx: Tx, input: {
  token: string; userId: string; previewId: string; step: number;
}) {
  await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext('care_plan_preview_call_admission'))`);
  await tx.delete(calls).where(sql`${calls.startedAt} <= statement_timestamp() - interval '10 minutes' AND ${calls.leaseUntil} <= statement_timestamp()`);
  const [counts] = await tx.select({
    active: sql<number>`count(*) FILTER (WHERE ${calls.releasedAt} IS NULL AND ${calls.leaseUntil} > statement_timestamp())::int`,
    user: sql<number>`count(*) FILTER (WHERE ${calls.userId} = ${input.userId} AND ${calls.startedAt} > statement_timestamp() - interval '10 minutes')::int`,
    step: sql<number>`count(*) FILTER (WHERE ${calls.previewId} = ${input.previewId} AND ${calls.step} = ${input.step} AND ${calls.startedAt} > statement_timestamp() - interval '10 minutes')::int`,
  }).from(calls);
  if (counts.active >= PREVIEW_CONCURRENT_CALLS) return "PROVIDER_CONCURRENCY_LIMIT" as const;
  if (counts.user >= PREVIEW_USER_CALLS_PER_WINDOW || counts.step >= PREVIEW_STEP_CALLS_PER_WINDOW)
    return "PROVIDER_ATTEMPT_LIMIT" as const;
  await tx.insert(calls).values({
    ...input, startedAt: sql`clock_timestamp()`,
    leaseUntil: sql`clock_timestamp() + ${PREVIEW_LEASE_MS} * interval '1 millisecond'`,
  });
  return null;
}

export async function releasePreviewCall(token: string) {
  // Release only this attempt. A late worker cannot free its replacement's slot.
  await db.update(calls).set({ releasedAt: sql`now()` }).where(eq(calls.token, token));
}