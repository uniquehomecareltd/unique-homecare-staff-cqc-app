import crypto from "crypto";
import { Router, type IRouter, type Request, type Response } from "express";
import {
  accountRecoveryTokensTable,
  db,
  sessionsTable,
  usersTable,
  staffInvitesTable,
  clientsTable,
  clientAssignmentsTable,
  personnelTable,
  personnelItemsTable,
} from "@workspace/db";
import { and, asc, eq, gt, ilike, isNull, ne, or, sql } from "drizzle-orm";
import {
  GetCurrentAuthUserResponse,
  LoginBody,
  LoginResponse,
  InviteStaffBody,
  InviteStaffResponse,
  VerifyInviteResponse,
  AcceptInviteBody,
  SetupAdminBody,
  RequestPinRecoveryBody,
  ResetPinWithTokenBody,
  ResetPinWithTokenResponse,
  SetStaffArchivedBody,
  SetStaffArchivedResponse,
  CancelStaffInviteResponse,
  GetStaffHandoverResponse,
} from "@workspace/api-zod";
import {
  clearSession,
  getSessionId,
  createSession,
  SESSION_COOKIE,
  SESSION_TTL,
  hashPassword,
  verifyPassword,
  type SessionData,
} from "../lib/auth";
import { managerOnly, managerTransaction } from "../middlewares/managerOnly";
import { sendPinRecoveryEmail } from "../lib/recovery-email";
import { recoveryRequestAllowed, RECOVERY_REQUEST_WINDOW_MS } from "../lib/recovery-request-limiter";
import { clearFailedLogins, loginAttemptAllowed, recordFailedLogin } from "../lib/login-attempt-limiter";
import { createOneTimePin } from "../lib/oneTimePin";
import { createOwnerManager, ownerBootstrapSecret } from "../lib/ownerBootstrap";

const router: IRouter = Router();
const STAFF_CODE_PATTERN = /^[A-Z0-9-]{3,20}$/;
const RECOVERY_EXPIRY_MS = 60 * 60 * 1000;
const GENERIC_RECOVERY_MESSAGE = "If an account exists for that email, a recovery link has been sent.";

function normalizeStaffCode(value: string): string {
  return value.trim().toUpperCase();
}

function hashRecoveryToken(token: string) {
  return crypto.createHash("sha256").update(token).digest("hex");
}

function singleRouteParam(value: string | string[] | undefined): string | null {
  return typeof value === "string" ? value : null;
}

async function getNextStaffCode(): Promise<string> {
  const [users, invites] = await Promise.all([
    db.select({ staffCode: usersTable.staffCode }).from(usersTable),
    db.select({ staffCode: staffInvitesTable.staffCode }).from(staffInvitesTable),
  ]);
  const usedCodes = new Set(
    [...users, ...invites]
      .map((record) => record.staffCode?.toUpperCase())
      .filter((staffCode): staffCode is string => Boolean(staffCode)),
  );
  let number = 1;
  while (usedCodes.has(`UH-${String(number).padStart(3, "0")}`)) number++;
  return `UH-${String(number).padStart(3, "0")}`;
}

function setSessionCookie(res: Response, sid: string) {
  res.cookie(SESSION_COOKIE, sid, {
    httpOnly: true,
    secure: process.env.COOKIE_SECURE === "true" || (process.env.NODE_ENV === "production" && process.env.COOKIE_SECURE !== "false"),
    sameSite: "lax",
    path: "/",
    maxAge: SESSION_TTL,
  });
}

function userToAuthUser(user: typeof usersTable.$inferSelect) {
  return {
    id: user.id,
    email: user.email ?? null,
    firstName: user.firstName ?? null,
    lastName: user.lastName ?? null,
    profileImageUrl: user.profileImageUrl ?? null,
    role: user.role,
    isVisitMentor: user.isVisitMentor,
  };
}

// GET /api/auth/needs-setup — returns true if no admin account exists yet
router.get("/auth/needs-setup", async (_req: Request, res: Response) => {
  res.json({ needsSetup: false });
});

// GET /api/auth/user — return current session user
router.get("/auth/user", async (req: Request, res: Response) => {
  try {
    const [current] = req.user
      ? await db.select().from(usersTable).where(eq(usersTable.id, req.user.id))
      : [undefined];
    res.json(
      GetCurrentAuthUserResponse.parse({
        user: current ? userToAuthUser(current) : null,
      }),
    );
  } catch (error) {
    const reason = error instanceof Error ? error.message : "unknown error";
    req.log?.error({ err: error }, "Could not read the current user");
    res.status(500).json({ error: reason.replace(/postgres(?:ql)?:\/\/\S+/gi, "[database]").slice(0, 240), stage: "auth-user" });
  }
});

function requestTimedOut(res: Response): boolean {
  return res.headersSent;
}

function armRequestTimeout(res: Response, stage: string): () => void {
  const timer = setTimeout(() => {
    if (!res.headersSent) {
      res.status(504).json({ error: "The server took too long to answer. Try again.", stage });
    }
  }, 15_000);
  return () => clearTimeout(timer);
}

// POST /api/auth/login — staff code + PIN login
router.post("/auth/login", async (req: Request, res: Response) => {
  const clearTimeoutForRequest = armRequestTimeout(res, "login");
  try {
    await handleLogin(req, res);
  } catch (error) {
    if (!requestTimedOut(res)) {
      const reason = error instanceof Error ? error.message : "unknown error";
      res.status(500).json({ error: reason.replace(/postgres(?:ql)?:\/\/\S+/gi, "[database]").slice(0, 240), stage: "login" });
    }
  } finally {
    clearTimeoutForRequest();
  }
});

async function handleLogin(req: Request, res: Response): Promise<void> {
  const parsed = LoginBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Staff code and PIN are required." });
    return;
  }

  const { staffCode, password } = parsed.data;
  const normalizedCode = normalizeStaffCode(staffCode);
  const attemptIp = req.ip ?? "unknown";
  if (!await loginAttemptAllowed(attemptIp, normalizedCode)) {
    res.status(429).json({ error: "Too many sign-in attempts. Please wait 15 minutes and try again." });
    return;
  }
  const [user] = await db
    .select()
    .from(usersTable)
    .where(ilike(usersTable.staffCode, normalizedCode));

  if (!user || user.archivedAt || !user.passwordHash) {
    await recordFailedLogin(attemptIp, normalizedCode);
    res.status(401).json({ error: "Invalid staff code or PIN." });
    return;
  }

  const valid = await verifyPassword(password, user.passwordHash);
  if (!valid) {
    await recordFailedLogin(attemptIp, normalizedCode);
    res.status(401).json({ error: "Invalid staff code or PIN." });
    return;
  }
  await clearFailedLogins(attemptIp, normalizedCode);

  const sessionData: SessionData = { user: userToAuthUser(user) };
  const sid = await createSession(sessionData);
  setSessionCookie(res, sid);
  const mustChangePIN = user.forcePasswordChange === "true";
  if (!res.headersSent) {
    res.json({ ...LoginResponse.parse({ user: userToAuthUser(user) }), mustChangePIN });
  }
}

// POST /api/auth/change-pin — authenticated, change own PIN
router.post("/auth/change-pin", async (req: Request, res: Response) => {
  if (!req.isAuthenticated()) {
    res.status(401).json({ error: "Not authenticated." });
    return;
  }
  const { pin } = req.body as { pin?: string };
  if (!pin || typeof pin !== "string" || pin.length < 4) {
    res.status(400).json({ error: "PIN must be at least 4 characters." });
    return;
  }
  if (pin === "0000") {
    res.status(400).json({ error: "Please choose a PIN other than 0000." });
    return;
  }
  const passwordHash = await hashPassword(pin);
  await db.update(usersTable)
    .set({ passwordHash, forcePasswordChange: "false" })
    .where(eq(usersTable.id, req.user.id));
  res.json({ success: true });
});

// POST /api/auth/staff/:id/reset-pin — admin issues a one-time PIN shown only in this response
router.post("/auth/staff/:id/reset-pin", managerOnly, async (req: Request, res: Response): Promise<void> => {
  const id = singleRouteParam(req.params.id);
  if (!id) {
    res.status(400).json({ error: "A staff member ID is required." });
    return;
  }
  const oneTimePin = createOneTimePin();
  const passwordHash = await hashPassword(oneTimePin);
  const result = await managerTransaction(req, res, async (tx) => {
    const [updated] = await tx.update(usersTable)
      .set({ passwordHash, forcePasswordChange: "true" })
      .where(eq(usersTable.id, id))
      .returning({ id: usersTable.id });
    return updated;
  }, [id]);
  if (!result) return;
  const updated = result.value;
  if (!updated) {
    res.status(404).json({ error: "Staff member not found." });
    return;
  }
  req.log.info({ targetUserId: id }, "Staff one-time PIN issued by admin");
  res.json({ success: true, oneTimePin });
});

// POST /api/auth/forgot-password — email a short-lived recovery link without revealing account existence
router.post("/auth/forgot-password", async (req: Request, res: Response): Promise<void> => {
  const parsed = RequestPinRecoveryBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Enter a valid email address." });
    return;
  }
  if (!await recoveryRequestAllowed(req.ip ?? "unknown")) {
    res.status(429).json({ error: "Too many recovery attempts. Please wait 15 minutes and try again." });
    return;
  }

  const email = parsed.data.email.toLowerCase().trim();
  const [user] = await db.select().from(usersTable).where(eq(usersTable.email, email));
  if (user?.email && user.staffCode) {
    const issued = await db.transaction(async (tx) => {
      // Share reset-pin's account-first lock order. The throttle must be read
      // after this lock so simultaneous requests cannot both issue a link.
      const [account] = await tx.select().from(usersTable)
        .where(eq(usersTable.id, user.id)).for("no key update");
      if (!account?.email || account.archivedAt || account.email !== email || !account.staffCode) return null;
      const now = new Date();
      const recentThreshold = new Date(now.getTime() - RECOVERY_REQUEST_WINDOW_MS);
      const [recent] = await tx
        .select({ id: accountRecoveryTokensTable.id })
        .from(accountRecoveryTokensTable)
        .where(and(
          eq(accountRecoveryTokensTable.userId, user.id),
          isNull(accountRecoveryTokensTable.usedAt),
          isNull(accountRecoveryTokensTable.revokedAt),
          gt(accountRecoveryTokensTable.expiresAt, now),
          gt(accountRecoveryTokensTable.createdAt, recentThreshold),
        ))
        .limit(1);

      if (recent) return null;
      const token = crypto.randomBytes(32).toString("hex");
      const tokenHash = hashRecoveryToken(token);
      const expiresAt = new Date(now.getTime() + RECOVERY_EXPIRY_MS);
      await tx
        .update(accountRecoveryTokensTable)
        .set({ revokedAt: now })
        .where(and(
          eq(accountRecoveryTokensTable.userId, user.id),
          isNull(accountRecoveryTokensTable.usedAt),
          isNull(accountRecoveryTokensTable.revokedAt),
        ));
      const [created] = await tx
        .insert(accountRecoveryTokensTable)
        .values({ userId: account.id, tokenHash, expiresAt, createdAt: now })
        .returning({ id: accountRecoveryTokensTable.id });
      return { created, token, account };
    });

    if (issued && process.env.RESEND_API_KEY?.trim()) {
      const { created, token, account } = issued;
      try {
        await sendPinRecoveryEmail({
          to: account.email!,
          name: [account.firstName, account.lastName].filter(Boolean).join(" ") || "there",
          staffCode: account.staffCode!,
          token,
        });
        req.log.info({ userId: user.id }, "PIN recovery email sent");
      } catch (error) {
        await db
          .update(accountRecoveryTokensTable)
          .set({ revokedAt: new Date() })
          .where(eq(accountRecoveryTokensTable.id, created.id));
        req.log.error({ err: error, userId: user.id }, "PIN recovery email failed");
      }
    }
  }

  res.status(202).json({ message: GENERIC_RECOVERY_MESSAGE });
});

// POST /api/auth/reset-pin — atomically consume a one-time token and replace the account PIN
router.post("/auth/reset-pin", async (req: Request, res: Response): Promise<void> => {
  const parsed = ResetPinWithTokenBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Enter a valid PIN and use the complete recovery link." });
    return;
  }

  const now = new Date();
  const tokenHash = hashRecoveryToken(parsed.data.token);
  const passwordHash = await hashPassword(parsed.data.pin);
  const recoveredUserId = await db.transaction(async (tx) => {
    // Discover the account without locking a token. All credential writes lock
    // the user first, so distinct tokens cannot hold each other’s sibling rows
    // while waiting to update the same account.
    const [candidate] = await tx.select({ userId: accountRecoveryTokensTable.userId })
      .from(accountRecoveryTokensTable)
      .where(eq(accountRecoveryTokensTable.tokenHash, tokenHash));
    if (!candidate) return null;
    // No account key changes here. NO KEY UPDATE still serializes credential
    // writes but permits the FK KEY SHARE check when issuance inserts a token
    // after retiring old tokens; FOR UPDATE would deadlock with that path.
    const [account] = await tx.select({ id: usersTable.id, archivedAt: usersTable.archivedAt }).from(usersTable)
      .where(eq(usersTable.id, candidate.userId)).for("no key update");
    if (!account || account.archivedAt) return null;

    // Revalidate after waiting for the account lock, including current expiry.
    const [consumed] = await tx
      .update(accountRecoveryTokensTable)
      .set({ usedAt: now })
      .where(and(
        eq(accountRecoveryTokensTable.tokenHash, tokenHash),
        eq(accountRecoveryTokensTable.userId, account.id),
        isNull(accountRecoveryTokensTable.usedAt),
        isNull(accountRecoveryTokensTable.revokedAt),
        gt(accountRecoveryTokensTable.expiresAt, sql`clock_timestamp()`),
      ))
      .returning({ userId: accountRecoveryTokensTable.userId });
    if (!consumed) return null;

    await tx
      .update(usersTable)
      .set({ passwordHash, forcePasswordChange: "false" })
      .where(eq(usersTable.id, consumed.userId));
    await tx
      .update(accountRecoveryTokensTable)
      .set({ revokedAt: now })
      .where(and(
        eq(accountRecoveryTokensTable.userId, consumed.userId),
        ne(accountRecoveryTokensTable.tokenHash, tokenHash),
        isNull(accountRecoveryTokensTable.revokedAt),
      ));
    await tx
      .delete(sessionsTable)
      .where(sql`${sessionsTable.sess}->'user'->>'id' = ${consumed.userId}`);
    return consumed.userId;
  });

  if (!recoveredUserId) {
    res.status(400).json({ error: "This recovery link is invalid, expired, or has already been used." });
    return;
  }

  const sid = getSessionId(req);
  await clearSession(res, sid);
  req.log.info({ userId: recoveredUserId }, "PIN reset with one-time recovery token");
  res.json(ResetPinWithTokenResponse.parse({ success: true }));
});

// POST /api/auth/logout — clear session
router.post("/auth/logout", async (req: Request, res: Response) => {
  const sid = getSessionId(req);
  await clearSession(res, sid);
  res.json({ success: true });
});

// GET /api/auth/owner-bootstrap — says whether the one-time owner form can run. Never returns the secret or a PIN.
router.get("/auth/owner-bootstrap", async (_req: Request, res: Response) => {
  res.json({ available: ownerBootstrapSecret().length > 0 });
});

// POST /api/auth/owner-bootstrap — create Michelle's manager account once, only with the owner secret.
router.post("/auth/owner-bootstrap", async (req: Request, res: Response) => {
  const clearTimeoutForRequest = armRequestTimeout(res, "owner-bootstrap");
  const secret = typeof req.body?.secret === "string" ? req.body.secret : "";
  const attemptIp = req.ip ?? "unknown";
  try {
    const { ensureLoginAttemptTable } = await import("../lib/login-attempt-limiter");
    await ensureLoginAttemptTable();
    if (!await loginAttemptAllowed(attemptIp, "OWNER-BOOTSTRAP")) {
      res.status(429).json({ error: "Too many bootstrap attempts. Please wait 15 minutes and try again." });
      return;
    }
    const result = await createOwnerManager(secret);
    if (!result.ok) {
      await recordFailedLogin(attemptIp, "OWNER-BOOTSTRAP");
      res.status(result.status).json({ error: result.error });
      return;
    }
    await clearFailedLogins(attemptIp, "OWNER-BOOTSTRAP");
    if (!res.headersSent) {
      res.json({ staffCode: result.staffCode, oneTimePin: result.oneTimePin, mustChangePIN: true, claimed: result.claimed });
    }
  } catch (error) {
    req.log.error({ err: error }, "Owner bootstrap failed");
    if (!res.headersSent) {
      const reason = error instanceof Error ? error.message : "unknown error";
      const safe = reason.replace(/postgres(?:ql)?:\/\/\S+/gi, "[database]").slice(0, 240);
      res.status(500).json({ error: `Owner bootstrap failed: ${safe}`, stage: "owner-bootstrap" });
    }
  } finally {
    clearTimeoutForRequest();
  }
});

// POST /api/auth/setup — disabled. The first manager is not created from a public form.
router.post("/auth/setup", async (_req: Request, res: Response) => {
  res.status(403).json({ error: "First-admin setup is closed." });
});

// POST /api/auth/invite — admin sends an invite (creates a link)
router.post("/auth/invite", managerOnly, async (req: Request, res: Response) => {
  const parsed = InviteStaffBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Name, email, and a staff code are required." });
    return;
  }

  const { name, email, staffCode: rawStaffCode } = parsed.data;
  const staffCode = normalizeStaffCode(rawStaffCode);
  if (!STAFF_CODE_PATTERN.test(staffCode)) {
    res.status(400).json({ error: "Staff code must be 3–20 letters, numbers, or hyphens." });
    return;
  }

  const [[existingUser], [existingInvite]] = await Promise.all([
    db.select({ id: usersTable.id }).from(usersTable).where(eq(usersTable.staffCode, staffCode)).limit(1),
    db.select({ id: staffInvitesTable.id }).from(staffInvitesTable).where(eq(staffInvitesTable.staffCode, staffCode)).limit(1),
  ]);
  if (existingUser || existingInvite) {
    res.status(409).json({ error: "That staff code is already in use. Please choose another." });
    return;
  }

  const token = crypto.randomBytes(32).toString("hex");
  const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000); // 7 days

  const result = await managerTransaction(req, res, async (tx) => {
    await tx.insert(staffInvitesTable).values({
      email: email.toLowerCase().trim(),
      name,
      staffCode,
      token,
      invitedById: req.user!.id,
      expiresAt,
    });
  });
  if (!result) return;

  res.json(InviteStaffResponse.parse({ token, staffCode }));
});

// GET /api/auth/invite/:token — verify an invite token
router.get("/auth/invite/:token", async (req: Request, res: Response) => {
  const token = singleRouteParam(req.params.token);
  if (!token) {
    res.status(400).json({ error: "An invite token is required." });
    return;
  }
  const [invite] = await db
    .select()
    .from(staffInvitesTable)
    .where(eq(staffInvitesTable.token, token));

  if (!invite || invite.expiresAt < new Date() || invite.usedAt !== null || invite.cancelledAt !== null) {
    res.status(404).json({ error: "This invite link is invalid or has expired." });
    return;
  }

  res.json(VerifyInviteResponse.parse({
    email: invite.email,
    name: invite.name,
    staffCode: invite.staffCode ?? await getNextStaffCode(),
  }));
});

// POST /api/auth/accept-invite — create account from invite
router.post("/auth/accept-invite", async (req: Request, res: Response) => {
  const parsed = AcceptInviteBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Token, name, and password are required." });
    return;
  }

  const { token, name, password } = parsed.data;
  const [invite] = await db
    .select()
    .from(staffInvitesTable)
    .where(eq(staffInvitesTable.token, token));

  if (!invite || invite.expiresAt < new Date() || invite.usedAt !== null || invite.cancelledAt !== null) {
    res.status(400).json({ error: "This invite link is invalid or has expired." });
    return;
  }

  const [first, ...rest] = name.trim().split(" ");
  const firstName = first ?? name.trim();
  const lastName = rest.join(" ") || null;
  const passwordHash = await hashPassword(password);

  const user = await db.transaction(async (tx) => {
    // Account writes lock users before invites (as managerTransaction does).
    // In particular, a manager rotating their own link must not hold the user
    // while acceptance holds the invite and waits for that same user.
    const [existing] = await tx.select({ id: usersTable.id, archivedAt: usersTable.archivedAt }).from(usersTable)
      .where(eq(usersTable.email, invite.email)).for("update");
    if (existing?.archivedAt) return null;
    // Claim the current token before touching credentials. This row lock also
    // coordinates with reset-link rotation's upsert and is held until commit.
    // Recheck after hashing: the token may have expired, been used, or rotated.
    const [claimed] = await tx.update(staffInvitesTable)
      .set({ usedAt: new Date() })
      .where(and(
        eq(staffInvitesTable.token, token),
        eq(staffInvitesTable.email, invite.email),
        isNull(staffInvitesTable.usedAt),
        isNull(staffInvitesTable.cancelledAt),
        gt(staffInvitesTable.expiresAt, sql`clock_timestamp()`),
      ))
      .returning();
    if (!claimed) return null;

    const [updated] = await tx.insert(usersTable)
    .values({
      email: claimed.email,
      staffCode: claimed.staffCode ?? await getNextStaffCode(),
      firstName,
      lastName,
      passwordHash,
      role: "staff",
    })
    .onConflictDoUpdate({
      target: usersTable.email,
      set: { firstName, lastName, passwordHash, updatedAt: new Date() },
    })
    .returning();
    return updated;
  });
  if (!user) {
    res.status(400).json({ error: "This invite link is invalid or has expired." });
    return;
  }

  const sessionData: SessionData = { user: userToAuthUser(user) };
  const sid = await createSession(sessionData);
  setSessionCookie(res, sid);
  res.json(LoginResponse.parse({ user: userToAuthUser(user) }));
});

// PATCH /api/auth/staff/:id/role — change a staff member's role (admin only)
router.patch("/auth/staff/:id/role", managerOnly, async (req: Request, res: Response): Promise<void> => {
  const id = singleRouteParam(req.params.id);
  if (!id) {
    res.status(400).json({ error: "A staff member ID is required." });
    return;
  }
  const { role } = req.body as { role?: string };
  if (role !== "admin" && role !== "staff") {
    res.status(400).json({ error: "Role must be 'admin' or 'staff'." });
    return;
  }
  if (id === req.user!.id) {
    res.status(400).json({ error: "You cannot change your own role." });
    return;
  }
  const result = await managerTransaction(req, res, async (tx) => {
    const [updated] = await tx.update(usersTable)
      .set({ role })
      .where(eq(usersTable.id, id))
      .returning({ id: usersTable.id });
    return updated;
  }, [id]);
  if (!result) return;
  const updated = result.value;
  if (!updated) {
    res.status(404).json({ error: "Staff member not found." });
    return;
  }
  res.json({ success: true });
});

// Mentor designation is independent of admin/staff role. Check manager authority
// against the live user row, not the role snapshot stored in the session.
router.patch("/auth/staff/:id/visit-mentor", managerOnly, async (req: Request, res: Response): Promise<void> => {
  const id = singleRouteParam(req.params.id);
  const parsed = typeof req.body === "object" && req.body !== null &&
    Object.keys(req.body).length === 1 && typeof req.body.isVisitMentor === "boolean";
  if (!id || !parsed) {
    res.status(400).json({ error: "Staff ID and a boolean mentor designation are required." });
    return;
  }
  const result = await managerTransaction(req, res, async (tx) => {
    const [updated] = await tx.update(usersTable).set({ isVisitMentor: req.body.isVisitMentor as boolean })
      .where(eq(usersTable.id, id)).returning();
    return updated;
  }, [id]);
  if (!result) return;
  if (!result.value) {
    res.status(404).json({ error: "Staff member not found." });
    return;
  }
  const updated = result.value;
  res.json({
    id: updated.id, email: updated.email, staffCode: updated.staffCode,
    firstName: updated.firstName, lastName: updated.lastName, role: updated.role,
    isVisitMentor: updated.isVisitMentor, createdAt: updated.createdAt.toISOString(),
  });
});

// POST /api/auth/invites/:id/cancel — retire an unused invite link (manager only).
// The row is kept for history and its staff code stays reserved; no account is touched.
// The conditional update takes the invite row lock, so it serializes with acceptance:
// whichever commits first wins, and the other sees the retired or used row.
router.post("/auth/invites/:id/cancel", managerOnly, async (req: Request, res: Response): Promise<void> => {
  const id = singleRouteParam(req.params.id);
  if (!id) {
    res.status(400).json({ error: "An invite ID is required." });
    return;
  }
  const result = await managerTransaction(req, res, async (tx) => {
    const [cancelled] = await tx.update(staffInvitesTable)
      .set({ cancelledAt: new Date(), cancelledById: req.user!.id })
      .where(and(
        eq(staffInvitesTable.id, id),
        isNull(staffInvitesTable.usedAt),
        isNull(staffInvitesTable.cancelledAt),
      ))
      .returning({ id: staffInvitesTable.id, cancelledAt: staffInvitesTable.cancelledAt });
    if (cancelled) return { cancelled, exists: true };
    const [existing] = await tx.select({ id: staffInvitesTable.id }).from(staffInvitesTable)
      .where(eq(staffInvitesTable.id, id));
    return { cancelled: null, exists: Boolean(existing) };
  });
  if (!result) return;
  const { cancelled, exists } = result.value;
  if (!cancelled) {
    if (exists) res.status(409).json({ error: "This invite has already been accepted or cancelled." });
    else res.status(404).json({ error: "Invite not found." });
    return;
  }
  res.json(CancelStaffInviteResponse.parse({
    id: cancelled.id,
    cancelledAt: cancelled.cancelledAt!.toISOString(),
  }));
});

// POST /api/auth/staff/:id/reset-password — generate a password reset invite link (admin only)
router.post("/auth/staff/:id/reset-password", managerOnly, async (req: Request, res: Response): Promise<void> => {
  const id = singleRouteParam(req.params.id);
  if (!id) {
    res.status(400).json({ error: "A staff member ID is required." });
    return;
  }
  const [user] = await db.select().from(usersTable).where(eq(usersTable.id, id));
  if (!user || !user.email) {
    res.status(404).json({ error: "Staff member not found." });
    return;
  }
  const token = crypto.randomBytes(32).toString("hex");
  const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
  const staffCode = user.staffCode ?? await getNextStaffCode();
  const replacement = {
    email: user.email,
    name: [user.firstName, user.lastName].filter(Boolean).join(" ") || user.email,
    staffCode,
    token,
    invitedById: req.user!.id,
    expiresAt,
    usedAt: null,
    cancelledAt: null,
    cancelledById: null,
    createdAt: new Date(),
  };
  // Rotate the existing invitation atomically, including used or expired invites.
  // The unique staff code serializes competing rotations. Updating this row also
  // waits for any acceptance transaction, so a retired token cannot change credentials.
  const result = await managerTransaction(req, res, async (tx) => {
    await tx.insert(staffInvitesTable).values(replacement).onConflictDoUpdate({
      target: staffInvitesTable.staffCode,
      set: replacement,
    });
  });
  if (!result) return;
  res.json(InviteStaffResponse.parse({ token, staffCode }));
});

router.patch("/auth/staff/:id/archive", managerOnly, async (req: Request, res: Response): Promise<void> => {
  const id = singleRouteParam(req.params.id);
  const parsed = SetStaffArchivedBody.safeParse(req.body);
  if (!id || !parsed.success || id === req.user!.id) {
    res.status(400).json({ error: id === req.user!.id ? "You cannot archive your own account." : "A staff ID and archive status are required." });
    return;
  }
  const result = await managerTransaction(req, res, async tx => {
    const [person] = await tx.select().from(usersTable).where(eq(usersTable.id, id));
    if (!person) return null;
    const archivedAt = parsed.data.archived ? person.archivedAt ?? new Date() : null;
    await tx.update(usersTable).set({
      archivedAt,
      ...(parsed.data.archived ? { isVisitMentor: false } : {}),
    }).where(eq(usersTable.id, id));
    // Both transitions retire old access, so restoration never revives old links.
    await tx.delete(sessionsTable).where(sql`${sessionsTable.sess}->'user'->>'id' = ${id}`);
    await tx.update(accountRecoveryTokensTable).set({ revokedAt: new Date() })
      .where(and(eq(accountRecoveryTokensTable.userId, id), isNull(accountRecoveryTokensTable.revokedAt)));
    if (person.email || person.staffCode) {
      await tx.update(staffInvitesTable).set({ usedAt: new Date() }).where(or(
        person.email ? eq(staffInvitesTable.email, person.email) : undefined,
        person.staffCode ? eq(staffInvitesTable.staffCode, person.staffCode) : undefined,
      ));
    }
    return { id, archivedAt: archivedAt?.toISOString() ?? null };
  }, [id]);
  if (!result) return;
  if (!result.value) { res.status(404).json({ error: "Staff member not found." }); return; }
  res.json(SetStaffArchivedResponse.parse(result.value));
});

// GET /api/auth/staff/:id/handover — read-only summary of responsibilities a leaver still holds.
// Archiving deliberately keeps these; managers review and change them on the existing screens.
// Only titles and statuses are returned: no paperwork content, health answers or documents.
router.get("/auth/staff/:id/handover", managerOnly, async (req: Request, res: Response): Promise<void> => {
  const id = singleRouteParam(req.params.id);
  if (!id) { res.status(400).json({ error: "A staff ID is required." }); return; }
  const [person] = await db.select({ id: usersTable.id, archivedAt: usersTable.archivedAt }).from(usersTable).where(eq(usersTable.id, id));
  if (!person) { res.status(404).json({ error: "Staff member not found." }); return; }
  const clients = await db.select({ id: clientsTable.id, reference: clientsTable.reference, name: clientsTable.name, reviewDate: clientsTable.reviewDate })
    .from(clientAssignmentsTable).innerJoin(clientsTable, eq(clientsTable.id, clientAssignmentsTable.clientId))
    .where(eq(clientAssignmentsTable.staffId, id)).orderBy(asc(clientsTable.name));
  const [file] = await db.select({ id: personnelTable.id }).from(personnelTable).where(eq(personnelTable.userId, id));
  const items = file ? await db.select({ id: personnelItemsTable.id, title: personnelItemsTable.title, status: personnelItemsTable.status,
    expiryDate: personnelItemsTable.expiryDate, archived: personnelItemsTable.archived })
    .from(personnelItemsTable).where(eq(personnelItemsTable.personId, file.id)).orderBy(asc(personnelItemsTable.id)) : [];
  const today = new Date().toISOString().slice(0, 10);
  const current = items.filter(i => !i.archived);
  const isExpired = (i: typeof items[number]) => i.status === "expired" || (!!i.expiryDate && i.expiryDate < today);
  const view = ({ id, title, status, expiryDate }: typeof items[number]) => ({ id, title, status, expiryDate });
  res.json(GetStaffHandoverResponse.parse({
    staffId: person.id,
    archivedAt: person.archivedAt?.toISOString() ?? null,
    clients,
    paperwork: {
      personId: file?.id ?? null,
      outstanding: current.filter(i => !["verified", "not_applicable"].includes(i.status) && !isExpired(i)).map(view),
      expired: current.filter(isExpired).map(view),
    },
  }));
});

// GET /api/auth/staff — list active staff by default; managers may include archived accounts.
router.get("/auth/staff", managerOnly, async (req: Request, res: Response) => {
  const staff = await db
    .select({
      id: usersTable.id,
      email: usersTable.email,
      staffCode: usersTable.staffCode,
      firstName: usersTable.firstName,
      lastName: usersTable.lastName,
      role: usersTable.role,
      isVisitMentor: usersTable.isVisitMentor,
      archivedAt: usersTable.archivedAt,
      createdAt: usersTable.createdAt,
    })
    .from(usersTable).where(req.query.includeArchived === "true" ? undefined : isNull(usersTable.archivedAt));

  const invites = await db
    .select()
    .from(staffInvitesTable)
    .where(and(
      isNull(staffInvitesTable.usedAt),
      isNull(staffInvitesTable.cancelledAt),
      gt(staffInvitesTable.expiresAt, new Date()),
    ));

  res.json({ staff, invites });
});

export default router;
