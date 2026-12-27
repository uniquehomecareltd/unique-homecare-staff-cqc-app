import { hashPassword } from "../../../artifacts/api-server/src/lib/auth.ts";
import { pool } from "../../../lib/db/src/index.ts";

export const fixturePath = new URL("./.auth/manager-fixture.json", import.meta.url);

export type ManagerFixture = {
  userId: string;
  staffCode: string;
  pin: string;
  feedbackTitlePrefix: string;
};

export async function createManagerFixture(): Promise<ManagerFixture> {
  const suffix = `${Date.now()}-${process.pid}`;
  const staffCode = `E2E-${suffix.replace(/\D/g, "").slice(-10)}`;
  const pin = "2468";
  const email = `e2e-manager-${suffix}@example.test`;
  const feedbackTitlePrefix = `E2E feedback ${suffix}`;
  const passwordHash = await hashPassword(pin);

  const result = await pool.query<{ id: string }>(
    `INSERT INTO users
      (email, staff_code, first_name, last_name, password_hash, role, force_password_change)
     VALUES ($1, $2, 'E2E', 'Manager', $3, 'admin', 'false')
     RETURNING id`,
    [email, staffCode, passwordHash],
  );

  const userId = result.rows[0]?.id;
  if (!userId) {
    throw new Error("The E2E manager fixture could not be created.");
  }

  return { userId, staffCode, pin, feedbackTitlePrefix };
}

export async function cleanupManagerFixture(fixture: ManagerFixture): Promise<void> {
  await pool.query("DELETE FROM visit_spot_checks WHERE mentor_id = $1", [fixture.userId]);
  await pool.query(
    `DELETE FROM feedback_actions
     WHERE feedback_id IN (
       SELECT id FROM feedback_records WHERE title LIKE $1
     )`,
    [`${fixture.feedbackTitlePrefix}%`],
  );
  await pool.query(
    "DELETE FROM feedback_records WHERE title LIKE $1",
    [`${fixture.feedbackTitlePrefix}%`],
  );
  await pool.query(
    "DELETE FROM sessions WHERE sess->'user'->>'id' = $1",
    [fixture.userId],
  );
  await pool.query("DELETE FROM users WHERE id = $1", [fixture.userId]);
}