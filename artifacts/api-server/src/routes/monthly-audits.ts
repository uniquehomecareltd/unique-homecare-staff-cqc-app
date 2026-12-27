import { and, asc, eq, ilike, isNull, ne, or, sql } from "drizzle-orm";
import { Router, type IRouter, type Request } from "express";
import {
  db,
  monthlyAuditActionsTable,
  monthlyAuditChecksTable,
  monthlyAuditsTable,
} from "@workspace/db";
import {
  CreateMonthlyAuditActionBody,
  CreateMonthlyAuditActionParams,
  CreateMonthlyAuditBody,
  DeleteMonthlyAuditActionParams,
  DeleteMonthlyAuditParams,
  GetMonthlyAuditOverviewQueryParams,
  GetMonthlyAuditOverviewResponse,
  GetMonthlyAuditParams,
  GetMonthlyAuditResponse,
  ListMonthlyAuditsQueryParams,
  ListMonthlyAuditsResponse,
  SignOffMonthlyAuditBody,
  SignOffMonthlyAuditParams,
  SignOffMonthlyAuditResponse,
  UpdateMonthlyAuditActionBody,
  UpdateMonthlyAuditActionParams,
  UpdateMonthlyAuditActionResponse,
  UpdateMonthlyAuditBody,
  UpdateMonthlyAuditResponse,
  UpdateMonthlyAuditCheckBody,
  UpdateMonthlyAuditCheckParams,
  UpdateMonthlyAuditCheckResponse,
} from "@workspace/api-zod";
import { managerOnly } from "../middlewares/managerOnly";
import { reconcileLinkedSource } from "../lib/clientCrossCheck";

const router: IRouter = Router();
async function afterAuditWrite(id: number, req: Request): Promise<void> {
  await reconcileLinkedSource("audits", id).catch((err) =>
    req.log.error({ err }, "Saved monthly audit, but automatic AI review could not be reconciled"));
}
router.use("/monthly-audits", managerOnly);

const CHECKLIST = [
  {
    key: "care-log-completeness",
    section: "care_logs",
    label: "Care logs are complete for all scheduled visits.",
  },
  {
    key: "care-log-accurate",
    section: "care_logs",
    label: "Care log entries are accurate, timely, and reflect the care delivered.",
  },
  {
    key: "care-log-outcomes",
    section: "care_logs",
    label: "Care log notes record changes, outcomes, and escalation where needed.",
  },
  {
    key: "mar-completeness",
    section: "medication_records",
    label: "Medication administration records (MARs) are complete for the month.",
  },
  {
    key: "mar-signatures",
    section: "medication_records",
    label: "MAR entries are signed by the administering care professional.",
  },
  {
    key: "mar-exceptions",
    section: "medication_records",
    label: "Missed, refused, or changed medicines are documented and escalated.",
  },
] as const;

const today = () => new Date().toISOString().slice(0, 10);
const currentMonth = () => new Date().toISOString().slice(0, 7);

function dateTime(value: Date | null): string | null {
  return value ? value.toISOString() : null;
}

function identityName(user: Express.User): string {
  const name = [user.firstName, user.lastName].filter(Boolean).join(" ").trim();
  return name || user.email || user.id;
}

function isUniqueViolation(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const databaseError = error as { code?: unknown; cause?: { code?: unknown } };
  return databaseError.code === "23505" || databaseError.cause?.code === "23505";
}

class DuplicateMonthlyAuditError extends Error {
  constructor() {
    super("An audit for this client and month already exists.");
  }
}

function duplicateIdentityFilter(
  clientName: string,
  clientIdentifier: string | null,
  month: string,
  excludeId?: number,
) {
  const identity =
    clientIdentifier === null
      ? and(
          or(
            isNull(monthlyAuditsTable.clientIdentifier),
            eq(sql`btrim(${monthlyAuditsTable.clientIdentifier})`, ""),
          ),
          eq(sql`lower(${monthlyAuditsTable.clientName})`, clientName.toLowerCase()),
        )
      : eq(
          sql`lower(${monthlyAuditsTable.clientIdentifier})`,
          clientIdentifier.toLowerCase(),
        );
  return and(
    eq(monthlyAuditsTable.month, month),
    identity,
    excludeId === undefined ? undefined : ne(monthlyAuditsTable.id, excludeId),
  );
}

function toCheckResponse(check: typeof monthlyAuditChecksTable.$inferSelect) {
  return {
    ...check,
    createdAt: check.createdAt.toISOString(),
    updatedAt: check.updatedAt.toISOString(),
  };
}

function toActionResponse(action: typeof monthlyAuditActionsTable.$inferSelect) {
  return {
    ...action,
    completed: action.completed === "true",
    createdAt: action.createdAt.toISOString(),
    updatedAt: action.updatedAt.toISOString(),
  };
}

function toAuditResponse(
  audit: typeof monthlyAuditsTable.$inferSelect,
  checks: Array<typeof monthlyAuditChecksTable.$inferSelect>,
  actions: Array<typeof monthlyAuditActionsTable.$inferSelect>,
) {
  return {
    ...audit,
    signedOffAt: dateTime(audit.signedOffAt),
    createdAt: audit.createdAt.toISOString(),
    updatedAt: audit.updatedAt.toISOString(),
    checks: checks.map(toCheckResponse),
    actions: actions.map(toActionResponse),
  };
}

async function getAuditDetail(id: number) {
  const [audit] = await db
    .select()
    .from(monthlyAuditsTable)
    .where(eq(monthlyAuditsTable.id, id));
  if (!audit) return null;

  const checks = await db
    .select()
    .from(monthlyAuditChecksTable)
    .where(eq(monthlyAuditChecksTable.auditId, id))
    .orderBy(asc(monthlyAuditChecksTable.id));
  const actions = await db
    .select()
    .from(monthlyAuditActionsTable)
    .where(eq(monthlyAuditActionsTable.auditId, id))
    .orderBy(asc(monthlyAuditActionsTable.id));

  return toAuditResponse(audit, checks, actions);
}

async function summaryForAudit(audit: typeof monthlyAuditsTable.$inferSelect) {
  const checks = await db
    .select()
    .from(monthlyAuditChecksTable)
    .where(eq(monthlyAuditChecksTable.auditId, audit.id));
  const actions = await db
    .select()
    .from(monthlyAuditActionsTable)
    .where(eq(monthlyAuditActionsTable.auditId, audit.id));
  const currentDay = today();

  return {
    id: audit.id,
    clientName: audit.clientName,
    clientIdentifier: audit.clientIdentifier,
    month: audit.month,
    status: audit.status,
    notes: audit.notes,
    checkCount: checks.length,
    answeredCount: checks.filter((check) => check.status !== "pending").length,
    concernCount: checks.filter((check) => check.status === "concern").length,
    actionCount: actions.length,
    outstandingActionCount: actions.filter((action) => action.completed !== "true").length,
    overdueActionCount: actions.filter(
      (action) => action.completed !== "true" && action.deadline < currentDay,
    ).length,
    signedOffAt: dateTime(audit.signedOffAt),
    signedOffByName: audit.signedOffByName,
    updatedAt: audit.updatedAt.toISOString(),
  };
}

async function findFilteredAudits(
  month: string | undefined,
  status: string | undefined,
  search: string | undefined,
) {
  const filters = [];
  if (month) filters.push(eq(monthlyAuditsTable.month, month));
  if (status) filters.push(eq(monthlyAuditsTable.status, status));
  if (search?.trim()) {
    const value = `%${search.trim()}%`;
    filters.push(
      or(
        ilike(monthlyAuditsTable.clientName, value),
        ilike(monthlyAuditsTable.clientIdentifier, value),
      ),
    );
  }
  const audits = await db
    .select()
    .from(monthlyAuditsTable)
    .where(filters.length > 0 ? and(...filters) : undefined)
    .orderBy(asc(monthlyAuditsTable.clientName));
  return Promise.all(audits.map(summaryForAudit));
}

router.get("/monthly-audits", async (req, res): Promise<void> => {
  const query = ListMonthlyAuditsQueryParams.safeParse(req.query);
  if (!query.success) {
    res.status(400).json({ error: query.error.message });
    return;
  }

  const summaries = await findFilteredAudits(
    query.data.month,
    query.data.status,
    query.data.search,
  );
  res.json(ListMonthlyAuditsResponse.parse(summaries));
});

router.get("/monthly-audits/overview", async (req, res): Promise<void> => {
  const query = GetMonthlyAuditOverviewQueryParams.safeParse(req.query);
  if (!query.success) {
    res.status(400).json({ error: query.error.message });
    return;
  }

  const audits = await findFilteredAudits(
    query.data.month,
    query.data.status,
    query.data.search,
  );
  const overview = {
    month: query.data.month,
    audits,
    totalAudits: audits.length,
    draftCount: audits.filter((audit) => audit.status === "draft").length,
    inProgressCount: audits.filter((audit) => audit.status === "in_progress").length,
    completedCount: audits.filter((audit) => audit.status === "completed").length,
    outstandingActionCount: audits.reduce(
      (count, audit) => count + audit.outstandingActionCount,
      0,
    ),
    overdueActionCount: audits.reduce(
      (count, audit) => count + audit.overdueActionCount,
      0,
    ),
  };
  res.json(GetMonthlyAuditOverviewResponse.parse(overview));
});

router.post("/monthly-audits", async (req, res): Promise<void> => {
  const parsed = CreateMonthlyAuditBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }

  const data = {
    clientName: parsed.data.clientName.trim(),
    clientIdentifier: parsed.data.clientIdentifier?.trim() || null,
    month: parsed.data.month,
    status: "draft",
  } as const;

  try {
    const audit = await db.transaction(async (tx) => {
      const [duplicate] = await tx
        .select({ id: monthlyAuditsTable.id })
        .from(monthlyAuditsTable)
        .where(
          duplicateIdentityFilter(
            data.clientName,
            data.clientIdentifier,
            data.month,
          ),
        )
        .limit(1);
      if (duplicate) throw new DuplicateMonthlyAuditError();

      const [created] = await tx
        .insert(monthlyAuditsTable)
        .values(data)
        .returning();
      await tx
        .select({ id: monthlyAuditsTable.id })
        .from(monthlyAuditsTable)
        .where(eq(monthlyAuditsTable.id, created.id))
        .for("update");
      await tx.insert(monthlyAuditChecksTable).values(
        CHECKLIST.map((check) => ({
          auditId: created.id,
          key: check.key,
          section: check.section,
          label: check.label,
          status: "pending",
        })),
      );
      return created;
    });
    const detail = await getAuditDetail(audit.id);
    if (!detail) {
      res.status(500).json({ error: "The audit was created but could not be loaded." });
      return;
    }
    res.status(201).json(GetMonthlyAuditResponse.parse(detail));
  } catch (error) {
    if (error instanceof DuplicateMonthlyAuditError || isUniqueViolation(error)) {
      res.status(400).json({ error: "An audit for this client and month already exists." });
      return;
    }
    throw error;
  }
});

router.get("/monthly-audits/:id", async (req, res): Promise<void> => {
  const raw = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
  const params = GetMonthlyAuditParams.safeParse({ id: raw });
  if (!params.success) {
    res.status(400).json({ error: params.error.message });
    return;
  }

  const detail = await getAuditDetail(params.data.id);
  if (!detail) {
    res.status(404).json({ error: "Monthly audit not found." });
    return;
  }
  res.json(GetMonthlyAuditResponse.parse(detail));
});

router.patch("/monthly-audits/:id", async (req, res): Promise<void> => {
  const raw = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
  const params = UpdateMonthlyAuditBody.safeParse(req.body);
  const id = Number(raw);
  if (!Number.isInteger(id) || id < 1) {
    res.status(400).json({ error: "Audit id must be a positive integer." });
    return;
  }
  if (!params.success) {
    res.status(400).json({ error: params.error.message });
    return;
  }

  const updateData: Record<string, unknown> = {};
  if (params.data.clientName !== undefined) updateData.clientName = params.data.clientName.trim();
  if (params.data.clientIdentifier !== undefined) {
    updateData.clientIdentifier = params.data.clientIdentifier?.trim() || null;
  }
  if (params.data.month !== undefined) updateData.month = params.data.month;
  if (params.data.notes !== undefined) updateData.notes = params.data.notes;
  updateData.status = "in_progress";
  updateData.signedOffAt = null;
  updateData.signedOffById = null;
  updateData.signedOffByName = null;

  try {
    const updated = await db.transaction(async (tx) => {
      const [existing] = await tx
        .select()
        .from(monthlyAuditsTable)
        .where(eq(monthlyAuditsTable.id, id))
        .for("update");
      if (!existing) return null;

      const clientName = params.data.clientName?.trim() ?? existing.clientName;
      const clientIdentifier =
        params.data.clientIdentifier === undefined
          ? existing.clientIdentifier
          : params.data.clientIdentifier?.trim() || null;
      const month = params.data.month ?? existing.month;
      const [duplicate] = await tx
        .select({ id: monthlyAuditsTable.id })
        .from(monthlyAuditsTable)
        .where(duplicateIdentityFilter(clientName, clientIdentifier, month, id))
        .limit(1);
      if (duplicate) throw new DuplicateMonthlyAuditError();

      const [updatedAudit] = await tx
        .update(monthlyAuditsTable)
        .set(updateData)
        .where(eq(monthlyAuditsTable.id, id))
        .returning();
      return updatedAudit;
    });
    if (!updated) {
      res.status(404).json({ error: "Monthly audit not found." });
      return;
    }
    const detail = await getAuditDetail(updated.id);
    if (!detail) {
      res.status(500).json({ error: "The audit was updated but could not be loaded." });
      return;
    }
    await afterAuditWrite(updated.id, req);
    res.json(UpdateMonthlyAuditResponse.parse(detail));
  } catch (error) {
    if (error instanceof DuplicateMonthlyAuditError || isUniqueViolation(error)) {
      res.status(400).json({ error: "An audit for this client and month already exists." });
      return;
    }
    throw error;
  }
});

router.delete("/monthly-audits/:id", async (req, res): Promise<void> => {
  const raw = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
  const params = DeleteMonthlyAuditParams.safeParse({ id: raw });
  if (!params.success) {
    res.status(400).json({ error: params.error.message });
    return;
  }
  const deleted = await db.transaction(async (tx) => {
    const [existing] = await tx
      .select()
      .from(monthlyAuditsTable)
      .where(eq(monthlyAuditsTable.id, params.data.id))
      .for("update");
    if (!existing) return null;
    const [deletedAudit] = await tx
      .delete(monthlyAuditsTable)
      .where(eq(monthlyAuditsTable.id, params.data.id))
      .returning();
    return deletedAudit;
  });
  if (!deleted) {
    res.status(404).json({ error: "Monthly audit not found." });
    return;
  }
  await afterAuditWrite(deleted.id, req);
  res.sendStatus(204);
});

router.patch("/monthly-audits/:id/checks/:checkId", async (req, res): Promise<void> => {
  const rawId = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
  const rawCheckId = Array.isArray(req.params.checkId) ? req.params.checkId[0] : req.params.checkId;
  const params = UpdateMonthlyAuditCheckParams.safeParse({ id: rawId, checkId: rawCheckId });
  const body = UpdateMonthlyAuditCheckBody.safeParse(req.body);
  if (!params.success) {
    res.status(400).json({ error: params.error.message });
    return;
  }
  if (!body.success) {
    res.status(400).json({ error: body.error.message });
    return;
  }

  const result = await db.transaction(async (tx) => {
    const [audit] = await tx
      .select({ id: monthlyAuditsTable.id })
      .from(monthlyAuditsTable)
      .where(eq(monthlyAuditsTable.id, params.data.id))
      .for("update");
    if (!audit) return { kind: "audit-not-found" as const };

    const [check] = await tx
      .select()
      .from(monthlyAuditChecksTable)
      .where(
        and(
          eq(monthlyAuditChecksTable.id, params.data.checkId),
          eq(monthlyAuditChecksTable.auditId, params.data.id),
        ),
      );
    if (!check) return { kind: "check-not-found" as const };

    const [updated] = await tx
      .update(monthlyAuditChecksTable)
      .set({
        status: body.data.status,
        notes: body.data.notes?.trim() || null,
      })
      .where(eq(monthlyAuditChecksTable.id, check.id))
      .returning();
    await tx
      .update(monthlyAuditsTable)
      .set({
        status: "in_progress",
        signedOffAt: null,
        signedOffById: null,
        signedOffByName: null,
      })
      .where(eq(monthlyAuditsTable.id, params.data.id));
    return { kind: "updated" as const, check: updated };
  });
  if (result.kind === "audit-not-found") {
    res.status(404).json({ error: "Monthly audit not found." });
    return;
  }
  if (result.kind === "check-not-found") {
    res.status(404).json({ error: "Monthly audit check not found." });
    return;
  }
  await afterAuditWrite(params.data.id, req);
  res.json(UpdateMonthlyAuditCheckResponse.parse(toCheckResponse(result.check)));
});

router.post("/monthly-audits/:id/actions", async (req, res): Promise<void> => {
  const raw = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
  const params = CreateMonthlyAuditActionParams.safeParse({ id: raw });
  const body = CreateMonthlyAuditActionBody.safeParse(req.body);
  if (!params.success) {
    res.status(400).json({ error: params.error.message });
    return;
  }
  if (!body.success) {
    res.status(400).json({ error: body.error.message });
    return;
  }

  const result = await db.transaction(async (tx) => {
    const [audit] = await tx
      .select({ id: monthlyAuditsTable.id })
      .from(monthlyAuditsTable)
      .where(eq(monthlyAuditsTable.id, params.data.id))
      .for("update");
    if (!audit) return { kind: "audit-not-found" as const };

    const [check] = await tx
      .select({ id: monthlyAuditChecksTable.id })
      .from(monthlyAuditChecksTable)
      .where(
        and(
          eq(monthlyAuditChecksTable.id, body.data.checkId),
          eq(monthlyAuditChecksTable.auditId, params.data.id),
        ),
      );
    if (!check) return { kind: "check-not-found" as const };

    const [created] = await tx
      .insert(monthlyAuditActionsTable)
      .values({
        auditId: params.data.id,
        checkId: body.data.checkId,
        title: body.data.title.trim(),
        owner: body.data.owner.trim(),
        deadline: body.data.deadline,
        notes: body.data.notes?.trim() || null,
        completed: "false",
      })
      .returning();
    await tx
      .update(monthlyAuditsTable)
      .set({
        status: "in_progress",
        signedOffAt: null,
        signedOffById: null,
        signedOffByName: null,
      })
      .where(eq(monthlyAuditsTable.id, params.data.id));
    return { kind: "created" as const, action: created };
  });
  if (result.kind === "audit-not-found") {
    res.status(404).json({ error: "Monthly audit not found." });
    return;
  }
  if (result.kind === "check-not-found") {
    res.status(404).json({ error: "Monthly audit check not found." });
    return;
  }
  await afterAuditWrite(params.data.id, req);
  res.status(201).json(
    UpdateMonthlyAuditActionResponse.parse(toActionResponse(result.action)),
  );
});

router.patch("/monthly-audits/:id/actions/:actionId", async (req, res): Promise<void> => {
  const rawId = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
  const rawActionId = Array.isArray(req.params.actionId) ? req.params.actionId[0] : req.params.actionId;
  const params = UpdateMonthlyAuditActionParams.safeParse({ id: rawId, actionId: rawActionId });
  const body = UpdateMonthlyAuditActionBody.safeParse(req.body);
  if (!params.success) {
    res.status(400).json({ error: params.error.message });
    return;
  }
  if (!body.success) {
    res.status(400).json({ error: body.error.message });
    return;
  }

  const updateData: Record<string, unknown> = {};
  if (body.data.title !== undefined) updateData.title = body.data.title.trim();
  if (body.data.owner !== undefined) updateData.owner = body.data.owner.trim();
  if (body.data.deadline !== undefined) updateData.deadline = body.data.deadline;
  if (body.data.completed !== undefined) updateData.completed = body.data.completed ? "true" : "false";
  if (body.data.notes !== undefined) updateData.notes = body.data.notes?.trim() || null;
  if (Object.keys(updateData).length === 0) {
    res.status(400).json({ error: "At least one action field is required." });
    return;
  }
  const result = await db.transaction(async (tx) => {
    const [audit] = await tx
      .select({ id: monthlyAuditsTable.id })
      .from(monthlyAuditsTable)
      .where(eq(monthlyAuditsTable.id, params.data.id))
      .for("update");
    if (!audit) return { kind: "audit-not-found" as const };

    const [action] = await tx
      .select()
      .from(monthlyAuditActionsTable)
      .where(
        and(
          eq(monthlyAuditActionsTable.id, params.data.actionId),
          eq(monthlyAuditActionsTable.auditId, params.data.id),
        ),
      );
    if (!action) return { kind: "action-not-found" as const };

    const [updated] = await tx
      .update(monthlyAuditActionsTable)
      .set(updateData)
      .where(eq(monthlyAuditActionsTable.id, action.id))
      .returning();
    await tx
      .update(monthlyAuditsTable)
      .set({
        status: "in_progress",
        signedOffAt: null,
        signedOffById: null,
        signedOffByName: null,
      })
      .where(eq(monthlyAuditsTable.id, params.data.id));
    return { kind: "updated" as const, action: updated };
  });
  if (result.kind === "audit-not-found") {
    res.status(404).json({ error: "Monthly audit not found." });
    return;
  }
  if (result.kind === "action-not-found") {
    res.status(404).json({ error: "Monthly audit action not found." });
    return;
  }
  await afterAuditWrite(params.data.id, req);
  res.json(UpdateMonthlyAuditActionResponse.parse(toActionResponse(result.action)));
});

router.delete("/monthly-audits/:id/actions/:actionId", async (req, res): Promise<void> => {
  const rawId = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
  const rawActionId = Array.isArray(req.params.actionId) ? req.params.actionId[0] : req.params.actionId;
  const params = DeleteMonthlyAuditActionParams.safeParse({ id: rawId, actionId: rawActionId });
  if (!params.success) {
    res.status(400).json({ error: params.error.message });
    return;
  }
  const result = await db.transaction(async (tx) => {
    const [audit] = await tx
      .select({ id: monthlyAuditsTable.id })
      .from(monthlyAuditsTable)
      .where(eq(monthlyAuditsTable.id, params.data.id))
      .for("update");
    if (!audit) return { kind: "audit-not-found" as const };

    const [deleted] = await tx
      .delete(monthlyAuditActionsTable)
      .where(
        and(
          eq(monthlyAuditActionsTable.id, params.data.actionId),
          eq(monthlyAuditActionsTable.auditId, params.data.id),
        ),
      )
      .returning();
    if (!deleted) return { kind: "action-not-found" as const };

    await tx
      .update(monthlyAuditsTable)
      .set({
        status: "in_progress",
        signedOffAt: null,
        signedOffById: null,
        signedOffByName: null,
      })
      .where(eq(monthlyAuditsTable.id, params.data.id));
    return { kind: "deleted" as const };
  });
  if (result.kind === "audit-not-found") {
    res.status(404).json({ error: "Monthly audit not found." });
    return;
  }
  if (result.kind === "action-not-found") {
    res.status(404).json({ error: "Monthly audit action not found." });
    return;
  }
  await afterAuditWrite(params.data.id, req);
  res.sendStatus(204);
});

router.post("/monthly-audits/:id/signoff", async (req, res): Promise<void> => {
  const raw = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
  const params = SignOffMonthlyAuditParams.safeParse({ id: raw });
  const body = SignOffMonthlyAuditBody.safeParse(req.body);
  if (!params.success) {
    res.status(400).json({ error: params.error.message });
    return;
  }
  if (!body.success) {
    res.status(400).json({ error: body.error.message });
    return;
  }
  if (!req.user) {
    res.status(401).json({ error: "Not authenticated." });
    return;
  }
  const user = req.user;

  const result = await db.transaction(async (tx) => {
    const [audit] = await tx
      .select()
      .from(monthlyAuditsTable)
      .where(eq(monthlyAuditsTable.id, params.data.id))
      .for("update");
    if (!audit) return { kind: "audit-not-found" as const };

    const checks = await tx
      .select()
      .from(monthlyAuditChecksTable)
      .where(eq(monthlyAuditChecksTable.auditId, audit.id));
    const actions = await tx
      .select()
      .from(monthlyAuditActionsTable)
      .where(eq(monthlyAuditActionsTable.auditId, audit.id));
    const pending = checks.filter((check) => check.status === "pending");
    const undocumented = checks.filter(
      (check) => check.status === "concern" && !check.notes?.trim(),
    );
    const unactioned = checks.filter(
      (check) =>
        check.status === "concern" &&
        !actions.some((action) => action.checkId === check.id),
    );
    if (pending.length > 0 || undocumented.length > 0 || unactioned.length > 0) {
      const reasons = [];
      if (pending.length > 0) reasons.push("answer every checklist item");
      if (undocumented.length > 0) reasons.push("add notes to every concern");
      if (unactioned.length > 0) reasons.push("add an action for every concern");
      return {
        kind: "invalid" as const,
        error: `This audit cannot be signed off yet: ${reasons.join(", ")}.`,
      };
    }

    const [signedOff] = await tx
      .update(monthlyAuditsTable)
      .set({
        status: "completed",
        signedOffAt: new Date(),
        signedOffById: user.id,
        signedOffByName: identityName(user),
      })
      .where(eq(monthlyAuditsTable.id, audit.id))
      .returning();
    return { kind: "signed-off" as const, audit: signedOff };
  });
  if (result.kind === "audit-not-found") {
    res.status(404).json({ error: "Monthly audit not found." });
    return;
  }
  if (result.kind === "invalid") {
    res.status(400).json({ error: result.error });
    return;
  }
  const signedOff = result.audit;
  const detail = await getAuditDetail(signedOff.id);
  if (!detail) {
    res.status(500).json({ error: "The audit was signed off but could not be loaded." });
    return;
  }
  await afterAuditWrite(signedOff.id, req);
  res.json(SignOffMonthlyAuditResponse.parse(detail));
});


// KLO70_BULK_RM_SIGNOFF: manager-only bulk RM sign-off for monthly audits.
// Uses the same router-wide managerOnly guard and the same readiness rules and
// sign-off fields as POST /monthly-audits/:id/signoff. Already signed-off audits
// and audits that are not ready are skipped (never modified). Nothing is deleted.
router.post("/monthly-audits/bulk-signoff", async (req, res): Promise<void> => {
  if (!req.user) {
    res.status(401).json({ error: "Not authenticated." });
    return;
  }
  const user = req.user;
  const body = (req.body ?? {}) as { auditIds?: unknown; notes?: unknown };
  if (!Array.isArray(body.auditIds) || body.auditIds.length === 0) {
    res.status(400).json({ error: "Select at least one monthly audit to sign off." });
    return;
  }
  const auditIds: number[] = [];
  for (const value of body.auditIds) {
    const id = typeof value === "number" ? value : Number(value);
    if (!Number.isInteger(id) || id < 1) {
      res.status(400).json({ error: "Every audit id must be a positive integer." });
      return;
    }
    if (!auditIds.includes(id)) auditIds.push(id);
  }
  if (auditIds.length > 200) {
    res.status(400).json({ error: "You can sign off at most 200 audits at once." });
    return;
  }
  if (body.notes !== undefined && body.notes !== null && typeof body.notes !== "string") {
    res.status(400).json({ error: "Sign-off note must be text." });
    return;
  }
  // Single sign-off has no note field (MonthlyAuditSignoffInput is an empty payload),
  // so an optional bulk note is accepted but not stored, to avoid overwriting
  // the audit's "Overall findings" (notes) field.
  const signedOffByName = identityName(user);
  const signedOffAt = new Date();

  type BulkResult = {
    id: number;
    clientName: string | null;
    month: string | null;
    outcome: "signed" | "skipped";
    reason: string | null;
    outstandingActionCount: number;
    signedOffByName: string | null;
    signedOffAt: string | null;
  };

  const results = await db.transaction(async (tx) => {
    const out: BulkResult[] = [];
    // Lock in ascending id order to avoid deadlocks with concurrent edits.
    for (const id of [...auditIds].sort((a, b) => a - b)) {
      const [audit] = await tx
        .select()
        .from(monthlyAuditsTable)
        .where(eq(monthlyAuditsTable.id, id))
        .for("update");
      if (!audit) {
        out.push({ id, clientName: null, month: null, outcome: "skipped", reason: "Monthly audit not found.", outstandingActionCount: 0, signedOffByName: null, signedOffAt: null });
        continue;
      }
      const checks = await tx
        .select()
        .from(monthlyAuditChecksTable)
        .where(eq(monthlyAuditChecksTable.auditId, audit.id));
      const actions = await tx
        .select()
        .from(monthlyAuditActionsTable)
        .where(eq(monthlyAuditActionsTable.auditId, audit.id));
      const outstandingActionCount = actions.filter((action) => action.completed !== "true").length;
      const base = { id: audit.id, clientName: audit.clientName, month: audit.month, outstandingActionCount };

      if (audit.status === "completed" || audit.signedOffAt) {
        out.push({ ...base, outcome: "skipped", reason: "Already signed off.", signedOffByName: audit.signedOffByName, signedOffAt: dateTime(audit.signedOffAt) });
        continue;
      }
      // Same readiness rules as the single-audit sign-off endpoint.
      const pending = checks.filter((check) => check.status === "pending");
      const undocumented = checks.filter(
        (check) => check.status === "concern" && !check.notes?.trim(),
      );
      const unactioned = checks.filter(
        (check) =>
          check.status === "concern" &&
          !actions.some((action) => action.checkId === check.id),
      );
      if (pending.length > 0 || undocumented.length > 0 || unactioned.length > 0) {
        const reasons = [];
        if (pending.length > 0) reasons.push("answer every checklist item");
        if (undocumented.length > 0) reasons.push("add notes to every concern");
        if (unactioned.length > 0) reasons.push("add an action for every concern");
        out.push({ ...base, outcome: "skipped", reason: "Not ready: " + reasons.join(", ") + ".", signedOffByName: null, signedOffAt: null });
        continue;
      }

      const [signedOff] = await tx
        .update(monthlyAuditsTable)
        .set({
          status: "completed",
          signedOffAt,
          signedOffById: user.id,
          signedOffByName,
        })
        .where(eq(monthlyAuditsTable.id, audit.id))
        .returning();
      out.push({ ...base, outcome: "signed", reason: null, signedOffByName: signedOff.signedOffByName, signedOffAt: dateTime(signedOff.signedOffAt) });
    }
    return out;
  });

  for (const result of results) {
    if (result.outcome === "signed") await afterAuditWrite(result.id, req);
  }
  const signedCount = results.filter((result) => result.outcome === "signed").length;
  res.json({
    signedCount,
    skippedCount: results.length - signedCount,
    signedOffByName,
    results,
  });
});

export default router;