import { timingSafeEqual } from "node:crypto";
import { and, eq, isNull, sql } from "drizzle-orm";
import { db, usersTable } from "@workspace/db";
import { hashPassword } from "./auth";
import { createOneTimePin } from "./oneTimePin";
import { logger } from "./logger";

export const OWNER_STAFF_CODE = "UH-020";
const OWNER_EMAIL = "michelle.thompson@unique-homecare.co.uk";

export function ownerBootstrapSecret(): string {
  return process.env.OWNER_BOOTSTRAP_SECRET?.trim() ?? "";
}

export function secretMatches(provided: string): boolean {
  const expected = ownerBootstrapSecret();
  if (!expected || !provided) return false;
  const left = Buffer.from(provided);
  const right = Buffer.from(expected);
  if (left.length !== right.length) return false;
  return timingSafeEqual(left, right);
}

export async function managerExists(): Promise<boolean> {
  const [row] = await db
    .select({ id: usersTable.id })
    .from(usersTable)
    .where(and(eq(usersTable.role, "admin"), isNull(usersTable.archivedAt)))
    .limit(1);
  return Boolean(row);
}

export async function noteOwnerBootstrapState(): Promise<void> {
  if (await managerExists()) {
    logger.info("Owner bootstrap is off because a manager account already exists");
    return;
  }
  if (!ownerBootstrapSecret()) {
    logger.info("Owner bootstrap is waiting for OWNER_BOOTSTRAP_SECRET");
    return;
  }
  logger.info("Owner bootstrap is armed because no manager account exists");
}

export async function createOwnerManager(secret: string): Promise<
  | { ok: true; staffCode: string; oneTimePin: string }
  | { ok: false; status: number; error: string }
> {
  if (await managerExists()) {
    return { ok: false, status: 403, error: "A manager account already exists. Owner bootstrap is closed." };
  }
  if (!secretMatches(secret)) {
    return { ok: false, status: 403, error: "Owner bootstrap secret was not accepted." };
  }

  const [codeTaken] = await db.select({ id: usersTable.id }).from(usersTable)
    .where(eq(usersTable.staffCode, OWNER_STAFF_CODE)).limit(1);
  if (codeTaken) {
    return { ok: false, status: 409, error: "UH-020 is already used by another account. No account was changed." };
  }
  const [emailTaken] = await db.select({ id: usersTable.id }).from(usersTable)
    .where(eq(usersTable.email, OWNER_EMAIL)).limit(1);
  if (emailTaken) {
    return { ok: false, status: 409, error: "Michelle's email already has an account. No account was changed." };
  }

  const oneTimePin = createOneTimePin();
  const passwordHash = await hashPassword(oneTimePin);
  const created = await db.transaction(async (tx) => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(724019, 3)`);
    const [manager] = await tx.select({ id: usersTable.id }).from(usersTable)
      .where(and(eq(usersTable.role, "admin"), isNull(usersTable.archivedAt))).limit(1);
    if (manager) return null;
    const [user] = await tx.insert(usersTable).values({
      email: OWNER_EMAIL,
      staffCode: OWNER_STAFF_CODE,
      firstName: "Michelle",
      lastName: "Thompson",
      passwordHash,
      role: "admin",
      forcePasswordChange: "true",
    }).returning({ staffCode: usersTable.staffCode });
    return user ?? null;
  });

  if (!created?.staffCode) {
    return { ok: false, status: 403, error: "A manager account already exists. Owner bootstrap is closed." };
  }
  logger.info({ staffCode: created.staffCode }, "Owner manager account created");
  return { ok: true, staffCode: created.staffCode, oneTimePin };
}
