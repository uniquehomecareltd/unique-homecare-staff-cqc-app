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
  const candidate = provided.trim();
  if (!expected || !candidate) return false;
  const left = Buffer.from(candidate);
  const right = Buffer.from(expected);
  if (left.length !== right.length) return false;
  return timingSafeEqual(left, right);
}

async function findOwnerManager() {
  const [row] = await db
    .select({
      id: usersTable.id,
      staffCode: usersTable.staffCode,
      email: usersTable.email,
      firstName: usersTable.firstName,
      lastName: usersTable.lastName,
      role: usersTable.role,
    })
    .from(usersTable)
    .where(and(
      eq(usersTable.email, OWNER_EMAIL),
      eq(usersTable.firstName, "Michelle"),
      eq(usersTable.lastName, "Thompson"),
      eq(usersTable.role, "admin"),
      isNull(usersTable.archivedAt),
    ))
    .limit(1);
  return row ?? null;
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
  if (await findOwnerManager()) {
    logger.info("Owner bootstrap can reclaim the seeded Michelle Thompson manager record");
    return;
  }
  if (await managerExists()) {
    logger.info("Owner bootstrap is off because a different manager account already exists");
    return;
  }
  if (!ownerBootstrapSecret()) {
    logger.info("Owner bootstrap is waiting for OWNER_BOOTSTRAP_SECRET");
    return;
  }
  logger.info("Owner bootstrap is armed because no manager account exists");
}

export async function createOwnerManager(secret: string): Promise<
  | { ok: true; staffCode: string; oneTimePin: string; claimed: boolean }
  | { ok: false; status: number; error: string }
> {
  if (!ownerBootstrapSecret()) {
    return { ok: false, status: 503, error: "The owner bootstrap secret is not available on the live app yet. Wait for the redeploy to finish, then try again." };
  }
  if (!secretMatches(secret)) {
    return { ok: false, status: 403, error: "Owner bootstrap secret was not accepted." };
  }

  const existingOwner = await findOwnerManager();
  if (existingOwner) {
    if (!existingOwner.staffCode) {
      return { ok: false, status: 409, error: "Michelle Thompson's manager record has no staff code. No account was changed." };
    }
    const oneTimePin = createOneTimePin();
    const passwordHash = await hashPassword(oneTimePin);
    const [updated] = await db.update(usersTable)
      .set({ passwordHash, forcePasswordChange: "true" })
      .where(and(
        eq(usersTable.id, existingOwner.id),
        eq(usersTable.email, OWNER_EMAIL),
        eq(usersTable.role, "admin"),
      ))
      .returning({ staffCode: usersTable.staffCode });
    if (!updated?.staffCode) {
      return { ok: false, status: 409, error: "Michelle Thompson's manager record could not be updated. No other account was changed." };
    }
    logger.info({ staffCode: updated.staffCode }, "Owner bootstrap set a one-time PIN on the existing Michelle Thompson manager record");
    return { ok: true, staffCode: updated.staffCode, oneTimePin, claimed: true };
  }

  if (await managerExists()) {
    return { ok: false, status: 403, error: "A different manager account already exists. Owner bootstrap will not change it." };
  }

  const [codeTaken] = await db.select({ id: usersTable.id, email: usersTable.email }).from(usersTable)
    .where(eq(usersTable.staffCode, OWNER_STAFF_CODE)).limit(1);
  if (codeTaken) {
    return { ok: false, status: 409, error: "UH-020 is already used by another account. No account was changed." };
  }
  const [emailTaken] = await db.select({ id: usersTable.id }).from(usersTable)
    .where(eq(usersTable.email, OWNER_EMAIL)).limit(1);
  if (emailTaken) {
    return { ok: false, status: 409, error: "Michelle's email already has an account that is not the manager record. No account was changed." };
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
  return { ok: true, staffCode: created.staffCode, oneTimePin, claimed: false };
}
