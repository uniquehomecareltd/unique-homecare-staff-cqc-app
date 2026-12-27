import { Router, type IRouter, type Request, type Response, type NextFunction } from "express";
import { and, asc, desc, eq, lt, sql } from "drizzle-orm";
import { z } from "zod/v4";
import multer from "multer";
import { clientProfilesTable, clientProfileRevisionsTable, clientSourceDocumentsTable, clientSourceCleanupTable, clientDocumentDraftsTable, clientProfileSharesTable, clientPlansTable, clientsTable, db, emptyClientSections, clientSectionKeys, careDetailKeys, usersTable } from "@workspace/db";
import {
  CreateClientProfileBody, DeleteClientProfileParams, DeleteClientProfileQueryParams,
  GetClientProfileParams, GetClientProfileResponse, ListClientProfilesResponse,
  UpdateClientProfileBody, UpdateClientProfileParams, UpdateClientProfileResponse,
  ListClientProfileRevisionsParams, ListClientProfileRevisionsQueryParams, ListClientProfileRevisionsResponse,
  GetClientProfileRevisionParams, GetClientProfileRevisionResponse,
  RestoreClientProfileRevisionParams, RestoreClientProfileRevisionBody, RestoreClientProfileRevisionResponse,
} from "@workspace/api-zod";
import { managerOnly, managerTransaction } from "../middlewares/managerOnly";
import { MAX_SOURCE_BYTES, newSourceKey, removeSource, retrySourceCleanup, saveSource, sourceFile, validateSourcePdf } from "../lib/clientSourceDocuments";
import { reconcileSourceScans, SOURCE_SCAN_LEASE_MINUTES, sourceScanState, startSourceScan } from "../lib/clientSourceScanning";
import { reconcile, reconcileProfile } from "../lib/clientCrossCheck";
import { documentDraftView, documentFingerprint, documentSnapshot, draftState, reconcileDocumentDraft, DOCUMENT_DRAFT_CONSENT_VERSION } from "../lib/clientDocumentDraft";

const router: IRouter = Router();
router.use("/client-profiles", managerOnly);
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_SOURCE_BYTES, files: 1, fields: 0 } });
const uuid = (value: unknown): value is string =>
  typeof value === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
function sourceMetadata(row: typeof clientSourceDocumentsTable.$inferSelect) {
  return {
    id: row.id, clientId: row.clientId, fileName: row.fileName, fileSize: row.fileSize,
    contentType: row.contentType, uploadedAt: row.uploadedAt.toISOString(),
    scanStatus: row.scanStatus, scannedAt: row.scannedAt?.toISOString() ?? null,
    extractionError: row.extractionError,
    ...sourceScanState(row),
  };
}
async function cleanupAfterCommit(keys: string[], req: Request) {
  try { await retrySourceCleanup(keys); }
  catch { req.log.error("Committed source deletion; cleanup queue remains available for retry"); }
}

const fields = ["name", "preferredName", "dateOfBirth", "status", "sourceFilename", "sections", "reviewNotes"];
function onlyKeys(input: unknown, keys: readonly string[]): input is Record<string, unknown> {
  return input !== null && typeof input === "object" && !Array.isArray(input) &&
    Object.keys(input).every((key) => keys.includes(key));
}
function validInput(input: unknown, update = false): boolean {
  if (!onlyKeys(input, update ? [...fields, "version"] : fields)) return false;
  if ("sections" in input && !onlyKeys(input.sections, clientSectionKeys)) return false;
  return true;
}
function serialize(row: typeof clientProfilesTable.$inferSelect) {
  return { ...row, createdAt: row.createdAt.toISOString(), updatedAt: row.updatedAt.toISOString() };
}
type Transaction = Parameters<Parameters<typeof db.transaction>[0]>[0];
async function preserveBaseline(tx: Transaction, row: typeof clientProfilesTable.$inferSelect) {
  await tx.insert(clientProfileRevisionsTable).values({
    clientId: row.id, version: row.version, action: "baseline",
    actorId: null, actorName: null, createdAt: row.updatedAt,
    restoredFromVersion: null, snapshot: serialize(row),
  }).onConflictDoNothing();
}
async function saveRevision(
  tx: Transaction, row: typeof clientProfilesTable.$inferSelect,
  req: Request, action: "create" | "update" | "restore", restoredFromVersion: number | null = null,
) {
  const [actor] = await tx.select({ firstName: usersTable.firstName, lastName: usersTable.lastName, email: usersTable.email })
    .from(usersTable).where(eq(usersTable.id, req.user!.id));
  const name = [actor?.firstName, actor?.lastName].filter(Boolean).join(" ").trim() || actor?.email || null;
  await tx.insert(clientProfileRevisionsTable).values({
    clientId: row.id, version: row.version, actorId: req.user!.id,
    actorName: name, action, restoredFromVersion, snapshot: serialize(row),
  });
}
function revisionMetadata(row: Omit<typeof clientProfileRevisionsTable.$inferSelect, "id" | "clientId" | "snapshot">) {
  return {
    version: row.version, actorId: row.actorId, actorName: row.actorName,
    createdAt: row.createdAt.toISOString(), action: row.action, restoredFromVersion: row.restoredFromVersion,
  };
}
const revisionVersion = (value: unknown): value is number =>
  typeof value === "string" && /^[1-9]\d*$/.test(value) && Number.isSafeInteger(Number(value));
const documentDraftInput = z.strictObject({
  enabled: z.boolean(), acknowledgeConfidentialAI: z.boolean(), version: z.number().int().min(0),
});
const documentDraftApproval = z.strictObject({
  version: z.number().int().positive(), profileVersion: z.number().int().positive(),
  sections: z.array(z.enum([...clientSectionKeys, ...careDetailKeys])).min(1).max(clientSectionKeys.length + careDetailKeys.length)
    .refine((values) => new Set(values).size === values.length),
});
router.get("/client-profiles/:id/document-draft", async (req, res): Promise<void> => {
  if (!uuid(req.params.id)) { res.status(400).json({ error: "Invalid profile ID." }); return; }
  const [profile] = await db.select({ id: clientProfilesTable.id }).from(clientProfilesTable)
    .where(eq(clientProfilesTable.id, req.params.id));
  if (!profile) { res.status(404).json({ error: "Client profile not found." }); return; }
  try {
    await reconcileDocumentDraft(profile.id);
    res.setHeader("Cache-Control", "private, no-store");
    res.json(await draftState(profile.id));
  } catch {
    res.status(502).json({ error: "Document draft unavailable. Try again later." });
  }
});
router.put("/client-profiles/:id/document-draft", async (req, res): Promise<void> => {
  const parsed = documentDraftInput.safeParse(req.body);
  if (!uuid(req.params.id) || !parsed.success ||
      (parsed.data.enabled && !parsed.data.acknowledgeConfidentialAI)) {
    res.status(400).json({ error: "Explicit consent and the current draft version are required." }); return;
  }
  const { enabled, version } = parsed.data;
  const result = await managerTransaction(req, res, async (tx) => {
    const [profile] = await tx.select({ id: clientProfilesTable.id }).from(clientProfilesTable)
      .where(eq(clientProfilesTable.id, req.params.id as string)).for("update");
    if (!profile) return 404;
    const [existing] = await tx.select().from(clientDocumentDraftsTable)
      .where(eq(clientDocumentDraftsTable.profileId, profile.id)).for("update");
    if ((existing?.version ?? 0) !== version) return 409;
    if (!existing) await tx.insert(clientDocumentDraftsTable).values({
      profileId: profile.id, enabled: enabled ? 1 : 0,
      consentVersion: enabled ? DOCUMENT_DRAFT_CONSENT_VERSION : 0,
      acknowledgedAt: enabled ? new Date() : null, acknowledgedBy: enabled ? req.user!.id : null,
    });
    else await tx.update(clientDocumentDraftsTable).set({
      enabled: enabled ? 1 : 0, consentVersion: enabled ? DOCUMENT_DRAFT_CONSENT_VERSION : 0,
      acknowledgedAt: enabled ? new Date() : null, acknowledgedBy: enabled ? req.user!.id : null,
      version: existing.version + 1, status: "pending", error: null, fingerprint: null,
      sourceRefs: [], suggestions: [], flags: [], generatedAt: null,
      intermediate: [], completedPasses: 0, totalPasses: 0, passAttempts: 0,
      leaseToken: null, leaseUntil: null,
    }).where(eq(clientDocumentDraftsTable.profileId, profile.id));
    return 200;
  });
  if (!result) return;
  if (result.value !== 200) {
    res.status(result.value).json({ error: result.value === 404 ? "Client profile not found." : "Draft version conflict. Reload." }); return;
  }
  if (enabled) await reconcileDocumentDraft(req.params.id as string);
  res.setHeader("Cache-Control", "private, no-store");
  res.json(await draftState(req.params.id as string));
});
router.post("/client-profiles/:id/document-draft/approve", async (req, res): Promise<void> => {
  const parsed = documentDraftApproval.safeParse(req.body);
  if (!uuid(req.params.id) || !parsed.success) {
    res.status(400).json({ error: "Select at least one current suggestion and provide both versions." }); return;
  }
  const before = await documentSnapshot(req.params.id);
  if (!before || before.blocked) { res.status(409).json({ error: "Source missing, quarantined or unreadable. Refresh the draft." }); return; }
  const result = await managerTransaction(req, res, async (tx) => {
    const [profile] = await tx.select().from(clientProfilesTable)
      .where(eq(clientProfilesTable.id, req.params.id as string)).for("update");
    if (!profile) return { status: 404 as const };
    const [proposal] = await tx.select().from(clientDocumentDraftsTable)
      .where(eq(clientDocumentDraftsTable.profileId, profile.id)).for("update");
    if (!proposal?.enabled || proposal.consentVersion !== DOCUMENT_DRAFT_CONSENT_VERSION ||
      proposal.status !== "ready" || proposal.version !== parsed.data.version ||
      profile.version !== parsed.data.profileVersion ||
      proposal.profileVersion !== profile.version || proposal.fingerprint !== before.fingerprint)
      return { status: 409 as const };
    // Lock the same source rows whose text was hashed before accepting approval.
    await tx.select({ id: clientProfileSharesTable.profileId }).from(clientProfileSharesTable)
      .where(eq(clientProfileSharesTable.profileId, profile.id)).for("share");
    await tx.select({ id: clientSourceDocumentsTable.id }).from(clientSourceDocumentsTable)
      .where(eq(clientSourceDocumentsTable.clientId, profile.id)).for("share");
    const [share] = await tx.select({ careClientId: clientProfileSharesTable.careClientId })
      .from(clientProfileSharesTable).where(eq(clientProfileSharesTable.profileId, profile.id));
    const [careClient] = share ? await tx.select().from(clientsTable)
      .where(eq(clientsTable.id, share.careClientId)).for("update") : [];
    if (share) await tx.select({ id: clientPlansTable.id }).from(clientPlansTable)
      .where(eq(clientPlansTable.clientId, share.careClientId)).for("share");
    const now = await documentSnapshot(profile.id);
    if (!now || now.blocked || now.fingerprint !== before.fingerprint) return { status: 409 as const };
    const selected = parsed.data.sections.map((section) => proposal.suggestions.find((item) => item.section === section));
    if (selected.some((item) => !item)) return { status: 409 as const };
    if (selected.some((item) => (careDetailKeys as readonly string[]).includes(item!.section)) && !careClient)
      return { status: 409 as const };
    await preserveBaseline(tx, profile);
    const sections = { ...profile.sections };
    const careChanges: Partial<Record<(typeof careDetailKeys)[number], string>> = {};
    for (const suggestion of selected) {
      const section = suggestion!.section;
      // Existing reviewed instructions always remain intact. One manager approval
      // appends visibly sourced suggestions; no automatic replacement occurs.
      const addition = `Document review suggestion (${suggestion!.sourceRefs.join(", ")}):\n${suggestion!.text}`;
      if ((careDetailKeys as readonly string[]).includes(section)) {
        const key = section as (typeof careDetailKeys)[number];
        careChanges[key] = [careClient![key], addition].filter(Boolean).join("\n\n");
        if (careChanges[key]!.length > 10_000) return { status: 422 as const };
      } else {
        const key = section as (typeof clientSectionKeys)[number];
        sections[key] = [sections[key], addition].filter(Boolean).join("\n\n");
        if (sections[key].length > 20_000) return { status: 422 as const };
      }
    }
    if (careClient && Object.keys(careChanges).length) await tx.update(clientsTable)
      .set({ ...careChanges, updatedAt: new Date() }).where(eq(clientsTable.id, careClient.id));
    const [updated] = await tx.update(clientProfilesTable).set({
      // Approving selected additions is not a review of the whole profile.
      sections, version: profile.version + 1, updatedAt: new Date(),
    }).where(and(eq(clientProfilesTable.id, profile.id), eq(clientProfilesTable.version, profile.version))).returning();
    if (!updated) return { status: 409 as const };
    await saveRevision(tx, updated, req, "update");
    const remaining = proposal.suggestions.filter((item) => !parsed.data.sections.includes(item.section));
    await tx.update(clientDocumentDraftsTable).set({
      status: remaining.length ? "ready" : "rejected", version: proposal.version + 1,
      // Rebase the remaining proposals onto only this approved change. Preserve
      // the source hashes and new care-field fingerprint so GET neither drops
      // remaining suggestions nor regenerates already-approved additions.
       fingerprint: documentFingerprint(updated.version, proposal.sourceRefs, careClient ? {
         id: careClient.id,
         fields: Object.fromEntries(careDetailKeys.map((key) =>
           [key, careChanges[key] ?? careClient[key]])) as Record<(typeof careDetailKeys)[number], string>,
       } : null),
      profileVersion: updated.version, suggestions: remaining,
      flags: remaining.length ? proposal.flags : [],
      sourceRefs: remaining.length ? proposal.sourceRefs : [], leaseToken: null, leaseUntil: null,
    }).where(eq(clientDocumentDraftsTable.profileId, profile.id));
    return { status: 200 as const, profile: updated };
  });
  if (!result) return;
  if (result.value.status !== 200) {
    res.status(result.value.status).json({ error: result.value.status === 422 ?
       "The approved text would exceed a field length limit. Edit the existing text before approving." :
      "The profile, document selection or proposal changed. Reload before approval." }); return;
  }
  await reconcile(req.params.id as string, req.user!.id).catch((err) =>
    req.log.error({ err }, "Approved profile, but KLOE cross-check could not be reconciled"));
  res.setHeader("Cache-Control", "private, no-store");
  res.json({ profile: serialize(result.value.profile), draft: await draftState(req.params.id as string) });
});
router.post("/client-profiles/:id/document-draft/reject", async (req, res): Promise<void> => {
  const parsed = z.strictObject({ version: z.number().int().positive() }).safeParse(req.body);
  if (!uuid(req.params.id) || !parsed.success) { res.status(400).json({ error: "Invalid draft version." }); return; }
  const result = await managerTransaction(req, res, async (tx) => {
    const [profile] = await tx.select({ id: clientProfilesTable.id }).from(clientProfilesTable)
      .where(eq(clientProfilesTable.id, req.params.id as string)).for("update");
    if (!profile) return 404;
    const [draft] = await tx.select().from(clientDocumentDraftsTable)
      .where(eq(clientDocumentDraftsTable.profileId, profile.id)).for("update");
    if (!draft || draft.version !== parsed.data.version || draft.status !== "ready") return 409;
    await tx.update(clientDocumentDraftsTable).set({
      status: "rejected", version: draft.version + 1, suggestions: [], flags: [],
      sourceRefs: [], leaseToken: null, leaseUntil: null,
    }).where(eq(clientDocumentDraftsTable.profileId, profile.id));
    return 200;
  });
  if (!result) return;
  if (result.value !== 200) { res.status(result.value).json({ error: "Draft changed. Reload." }); return; }
  res.setHeader("Cache-Control", "private, no-store");
  res.json(await draftState(req.params.id as string));
});
router.post("/client-profiles/:id/document-draft/retry", async (req, res): Promise<void> => {
  const parsed = z.strictObject({ version: z.number().int().positive() }).safeParse(req.body);
  if (!uuid(req.params.id) || !parsed.success) { res.status(400).json({ error: "Invalid draft version." }); return; }
  const result = await managerTransaction(req, res, async (tx) => {
    const [profile] = await tx.select({ id: clientProfilesTable.id }).from(clientProfilesTable)
      .where(eq(clientProfilesTable.id, req.params.id as string)).for("update");
    if (!profile) return 404;
    const [draft] = await tx.select().from(clientDocumentDraftsTable)
      .where(eq(clientDocumentDraftsTable.profileId, profile.id)).for("update");
    if (!draft?.enabled || draft.consentVersion !== DOCUMENT_DRAFT_CONSENT_VERSION ||
        !draft.acknowledgedAt || !draft.acknowledgedBy ||
        draft.version !== parsed.data.version || !["failed", "rejected"].includes(draft.status)) return 409;
    const source = await documentSnapshot(profile.id);
    if (!source || source.blocked) return 409;
    await tx.update(clientDocumentDraftsTable).set({
      status: "pending", version: draft.version + 1, error: null,
      // Explicit regeneration of an approved/rejected draft starts from ALL
      // sources, not a completed synthesis cursor. Failed retries still resume
      // verified checkpoints and retain the interrupted-call replay boundary.
      ...(draft.status === "rejected" ? {
        fingerprint: null, profileVersion: null, intermediate: [], completedPasses: 0, totalPasses: 0,
      } : {}),
      passAttempts: 0, leaseToken: null, leaseUntil: null,
      sourceRefs: [], suggestions: [], flags: [], generatedAt: null,
    }).where(eq(clientDocumentDraftsTable.profileId, profile.id));
    return 200;
  });
  if (!result) return;
  if (result.value !== 200) { res.status(result.value).json({ error: "Only a current failed or completed draft with valid consent and readable, clean sources can be regenerated. Refresh and check consent and documents." }); return; }
  await reconcileDocumentDraft(req.params.id as string);
  res.setHeader("Cache-Control", "private, no-store");
  res.json(await draftState(req.params.id as string));
});
router.get("/client-profiles", async (_req, res): Promise<void> => {
  const rows = await db.select({
    id: clientProfilesTable.id, name: clientProfilesTable.name, preferredName: clientProfilesTable.preferredName,
    dateOfBirth: clientProfilesTable.dateOfBirth, status: clientProfilesTable.status,
    sourceFilename: clientProfilesTable.sourceFilename, version: clientProfilesTable.version,
    createdAt: clientProfilesTable.createdAt, updatedAt: clientProfilesTable.updatedAt,
  }).from(clientProfilesTable).orderBy(desc(clientProfilesTable.updatedAt), desc(clientProfilesTable.createdAt));
  res.json(ListClientProfilesResponse.parse(rows.map((row) => ({
    ...row, createdAt: row.createdAt.toISOString(), updatedAt: row.updatedAt.toISOString(),
  }))));
});

router.post("/client-profiles", async (req, res): Promise<void> => {
  const body = CreateClientProfileBody.safeParse(req.body);
  if (!validInput(req.body) || !body.success || !body.data.name.trim()) {
    res.status(400).json({ error: "Invalid client data." });
    return;
  }
  if (body.data.status === "reviewed" && !body.data.dateOfBirth) {
    res.status(400).json({ error: "Date of birth is required before this profile can be marked Reviewed." });
    return;
  }
  try {
    const result = await managerTransaction(req, res, async (tx) => {
      const [row] = await tx.insert(clientProfilesTable).values({
        ...body.data, name: body.data.name.trim(),
        preferredName: body.data.preferredName ?? null,
        dateOfBirth: body.data.dateOfBirth ?? null,
        sourceFilename: body.data.sourceFilename ?? null,
        sections: { ...emptyClientSections(), ...body.data.sections },
        reviewNotes: body.data.reviewNotes ?? "",
      }).returning();
      await saveRevision(tx, row, req, "create");
      return row;
    });
    if (result) res.status(201).json(GetClientProfileResponse.parse(serialize(result.value)));
  } catch {
    res.status(500).json({ error: "Client could not be created." });
  }
});

router.get("/client-profiles/:id", async (req, res): Promise<void> => {
  const params = GetClientProfileParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: "Invalid client ID." });
    return;
  }
  const [row] = await db.select().from(clientProfilesTable).where(eq(clientProfilesTable.id, params.data.id));
  if (!row) {
    res.status(404).json({ error: "Client not found." });
    return;
  }
  res.json(GetClientProfileResponse.parse(serialize(row)));
});

router.patch("/client-profiles/:id", async (req, res): Promise<void> => {
  const params = UpdateClientProfileParams.safeParse(req.params);
  const body = UpdateClientProfileBody.safeParse(req.body);
  if (!params.success || !validInput(req.body, true) || !body.success ||
      (body.success && body.data.name !== undefined && !body.data.name.trim())) {
    res.status(400).json({ error: "Invalid client update." });
    return;
  }
  try {
    const { version, sections, ...changes } = body.data;
    const result = await managerTransaction(req, res, async (tx) => {
      const [previous] = await tx.select().from(clientProfilesTable)
        .where(eq(clientProfilesTable.id, params.data.id)).for("update");
      if (!previous) return { status: 404 as const };
      if (previous.version !== version) return { status: 409 as const };
      const nextDob = changes.dateOfBirth !== undefined ? changes.dateOfBirth : previous.dateOfBirth;
      if ((changes.status === "reviewed" && !nextDob) || (previous.status === "reviewed" && changes.dateOfBirth === null)) {
        return { status: 400 as const, error: "Date of birth is required before this profile can be marked Reviewed." };
      }
      await preserveBaseline(tx, previous);
      const [row] = await tx.update(clientProfilesTable).set({
        ...changes,
        ...(changes.name === undefined ? {} : { name: changes.name.trim() }),
        ...(sections === undefined ? {} : {
          sections: sql`${clientProfilesTable.sections} || ${JSON.stringify(sections)}::jsonb`,
        }),
        version: previous.version + 1,
        updatedAt: new Date(),
      }).where(and(eq(clientProfilesTable.id, previous.id), eq(clientProfilesTable.version, version))).returning();
      if (!row) return { status: 409 as const };
      await saveRevision(tx, row, req, "update");
      return { status: 200 as const, row };
    });
    if (!result) return;
    if (result.value.status !== 200) {
      const msg =
        "error" in result.value && result.value.error
          ? result.value.error
          : result.value.status === 404
            ? "Client not found."
            : "Client version conflict. Reload before editing.";
      res.status(result.value.status).json({ error: msg });
      return;
    }
    // The committed profile version invalidates the comparison fingerprint.
    // The manager page refetches cross-check on profileVersion changes and
    // resumes bounded GET passes while pending/running. Do not hold a saved
    // profile response open for AI, or launch nondurable background work here.
    res.json(UpdateClientProfileResponse.parse(serialize(result.value.row)));
  } catch {
    res.status(500).json({ error: "Client could not be updated." });
  }
});

router.get("/client-profiles/:id/revisions", async (req, res): Promise<void> => {
  const params = ListClientProfileRevisionsParams.safeParse(req.params);
  const query = ListClientProfileRevisionsQueryParams.safeParse(req.query);
  if (!params.success || !query.success ||
      Object.values(req.query).some((value) => typeof value !== "string" || !/^[1-9]\d*$/.test(value))) {
    res.status(400).json({ error: "Invalid client ID or pagination parameters." }); return;
  }
  const { limit = 25, beforeVersion } = query.data;
  try {
    const result = await managerTransaction(req, res, async (tx) => {
      const [client] = await tx.select({ id: clientProfilesTable.id }).from(clientProfilesTable).where(eq(clientProfilesTable.id, params.data.id)).for("update");
      if (!client) return null;
      // Capture legacy baselines entirely inside PostgreSQL: no clinical text is
      // fetched into the application just to open the metadata list.
      await tx.execute(sql`
        INSERT INTO client_profile_revisions (client_id, version, action, actor_id, actor_name, created_at, restored_from_version, snapshot)
        SELECT id, version, 'baseline', NULL, NULL, updated_at, NULL,
          jsonb_build_object('id', id, 'name', name, 'preferredName', preferred_name,
            'dateOfBirth', date_of_birth, 'status', status, 'sourceFilename', source_filename,
            'sections', sections, 'reviewNotes', review_notes, 'version', version,
            'createdAt', created_at, 'updatedAt', updated_at)
        FROM clients WHERE id = ${client.id}
          AND NOT EXISTS (SELECT 1 FROM client_profile_revisions WHERE client_id = ${client.id} AND version = clients.version)
        ON CONFLICT DO NOTHING
      `);
      return tx.select({
        version: clientProfileRevisionsTable.version, actorId: clientProfileRevisionsTable.actorId,
        actorName: clientProfileRevisionsTable.actorName, createdAt: clientProfileRevisionsTable.createdAt,
        action: clientProfileRevisionsTable.action, restoredFromVersion: clientProfileRevisionsTable.restoredFromVersion,
      }).from(clientProfileRevisionsTable)
        .where(and(eq(clientProfileRevisionsTable.clientId, client.id),
          beforeVersion === undefined ? undefined : lt(clientProfileRevisionsTable.version, beforeVersion)))
        .orderBy(desc(clientProfileRevisionsTable.version)).limit(limit + 1);
    });
    if (!result) return;
    if (!result.value) { res.status(404).json({ error: "Client not found." }); return; }
    res.setHeader("Cache-Control", "private, no-store");
    const items = result.value.slice(0, limit).map(revisionMetadata);
    res.json(ListClientProfileRevisionsResponse.parse({
      items, nextBeforeVersion: result.value.length > limit ? items[items.length - 1].version : null,
    }));
  } catch {
    res.status(500).json({ error: "Client history unavailable." });
  }
});

router.get("/client-profiles/:id/revisions/:version", async (req, res): Promise<void> => {
  const params = GetClientProfileRevisionParams.safeParse(req.params);
  if (!params.success || !revisionVersion(req.params.version)) {
    res.status(400).json({ error: "Invalid client ID or version." }); return;
  }
  try {
    const result = await managerTransaction(req, res, async (tx) => {
      const [client] = await tx.select().from(clientProfilesTable).where(eq(clientProfilesTable.id, params.data.id)).for("update");
      if (!client) return null;
      await preserveBaseline(tx, client);
      const [revision] = await tx.select().from(clientProfileRevisionsTable)
        .where(and(eq(clientProfileRevisionsTable.clientId, client.id), eq(clientProfileRevisionsTable.version, Number(req.params.version))));
      return revision ?? null;
    });
    if (!result) return;
    if (!result.value) { res.status(404).json({ error: "Client or revision not found." }); return; }
    res.setHeader("Cache-Control", "private, no-store");
    res.json(GetClientProfileRevisionResponse.parse({ ...revisionMetadata(result.value), snapshot: result.value.snapshot }));
  } catch {
    res.status(500).json({ error: "Client history unavailable." });
  }
});

router.post("/client-profiles/:id/revisions/:revisionVersion/restore", async (req, res): Promise<void> => {
  const params = RestoreClientProfileRevisionParams.safeParse(req.params);
  const body = RestoreClientProfileRevisionBody.safeParse(req.body);
  if (!params.success || !revisionVersion(req.params.revisionVersion) || !body.success || !onlyKeys(req.body, ["version"])) {
    res.status(400).json({ error: "Invalid restore request." }); return;
  }
  try {
    const result = await managerTransaction(req, res, async (tx) => {
      const [previous] = await tx.select().from(clientProfilesTable).where(eq(clientProfilesTable.id, params.data.id)).for("update");
      if (!previous) return { status: 404 as const };
      if (previous.version !== body.data.version) return { status: 409 as const };
      await preserveBaseline(tx, previous);
      const [revision] = await tx.select().from(clientProfileRevisionsTable)
        .where(and(eq(clientProfileRevisionsTable.clientId, previous.id), eq(clientProfileRevisionsTable.version, Number(req.params.revisionVersion))));
      if (!revision) return { status: 404 as const };
      const snapshot = revision.snapshot;
      const [row] = await tx.update(clientProfilesTable).set({
        name: snapshot.name, preferredName: snapshot.preferredName,
        dateOfBirth: snapshot.dateOfBirth, sourceFilename: snapshot.sourceFilename,
        sections: snapshot.sections, reviewNotes: snapshot.reviewNotes,
        status: "draft", version: previous.version + 1, updatedAt: new Date(),
      }).where(and(eq(clientProfilesTable.id, previous.id), eq(clientProfilesTable.version, body.data.version))).returning();
      if (!row) return { status: 409 as const };
      await saveRevision(tx, row, req, "restore", revision.version);
      return { status: 200 as const, row };
    });
    if (!result) return;
    if (result.value.status !== 200) {
      res.status(result.value.status).json({ error: result.value.status === 404 ? "Client or revision not found." : "Client version conflict. Reload before restoring." });
      return;
    }
    res.setHeader("Cache-Control", "private, no-store");
    await reconcile(params.data.id, req.user!.id).catch((err) =>
      req.log.error({ err }, "Restored profile, but automatic AI review could not be reconciled"));
    res.json(RestoreClientProfileRevisionResponse.parse(serialize(result.value.row)));
  } catch {
    res.status(500).json({ error: "Client could not be restored." });
  }
});

router.get("/client-profiles/:id/source-documents", async (req, res): Promise<void> => {
  if (!uuid(req.params.id)) { res.status(400).json({ error: "Invalid client ID." }); return; }
  const [client] = await db.select({ id: clientProfilesTable.id }).from(clientProfilesTable).where(eq(clientProfilesTable.id, req.params.id));
  if (!client) { res.status(404).json({ error: "Client not found." }); return; }
  await reconcileSourceScans(client.id);
  const rows = await db.select().from(clientSourceDocumentsTable)
    .where(eq(clientSourceDocumentsTable.clientId, client.id))
    .orderBy(desc(clientSourceDocumentsTable.uploadedAt), desc(clientSourceDocumentsTable.id));
  res.json(rows.map(sourceMetadata));
});

router.post("/client-profiles/:id/source-documents", (req: Request, res: Response, next: NextFunction) => {
  if (!uuid(req.params.id)) { res.status(400).json({ error: "Invalid client ID." }); return; }
  upload.single("file")(req, res, (error) => {
    if (error) { res.status(400).json({ error: "Invalid upload or file exceeds 10 MB." }); return; }
    next();
  });
}, async (req, res): Promise<void> => {
  if (!req.file) { res.status(400).json({ error: "A PDF file is required." }); return; }
  try { validateSourcePdf(req.file.originalname, req.file.mimetype, req.file.buffer); }
  catch (error) { res.status(400).json({ error: (error as Error).message }); return; }
  const key = newSourceKey();
  let cleanupNeeded = false;
  try {
    const row = await db.transaction(async (tx) => {
      const [client] = await tx.select({ id: clientProfilesTable.id }).from(clientProfilesTable)
        .where(eq(clientProfilesTable.id, req.params.id as string)).for("update");
      if (!client) return null;
      cleanupNeeded = true;
      await saveSource(key, req.file!.buffer);
      try {
        const [inserted] = await tx.insert(clientSourceDocumentsTable).values({
          clientId: client.id, objectKey: key, fileName: req.file!.originalname,
          fileSize: req.file!.size, contentType: "application/pdf",
        }).returning();
        return inserted;
      } catch (error) {
        try { await removeSource(key); }
        catch {
          req.log.error("Source upload database failure and object cleanup failure");
          throw new Error("Source metadata write and object cleanup failed; administrator intervention required.", { cause: error });
        }
        cleanupNeeded = false;
        throw error;
      }
    });
    if (!row) { res.status(404).json({ error: "Client not found." }); return; }
    cleanupNeeded = false;
    res.status(201).json(sourceMetadata(row));
    void startSourceScan(row.clientId, row.id).catch(() => {
      req.log.error("Source scan could not start; original remains quarantined for retry");
    });
  } catch (error) {
    req.log.error("Source document upload failed");
    if (cleanupNeeded) {
      try { await removeSource(key); }
      catch {
        req.log.error("Source upload cleanup failed; administrator intervention required");
        res.status(502).json({ error: "Source upload cleanup failed. Contact an administrator." });
        return;
      }
    }
    res.status(502).json({ error: error instanceof Error && error.message.includes("administrator intervention")
      ? "Source upload cleanup failed. Contact an administrator." : "Source document could not be stored." });
  }
});

router.post("/client-profiles/:id/source-documents/:documentId/scan", async (req, res): Promise<void> => {
  if (!uuid(req.params.id) || !uuid(req.params.documentId)) { res.status(400).json({ error: "Invalid ID." }); return; }
  const [existing] = await db.select().from(clientSourceDocumentsTable).where(and(
    eq(clientSourceDocumentsTable.id, req.params.documentId), eq(clientSourceDocumentsTable.clientId, req.params.id),
  ));
  if (!existing) { res.status(404).json({ error: "Source document not found." }); return; }
  const row = await startSourceScan(req.params.id, req.params.documentId);
  if (!row) {
    res.status(409).json({ error: `Scan is already running or this document has a final result. Interrupted scans can be retried after ${SOURCE_SCAN_LEASE_MINUTES} minutes.` });
    return;
  }
  res.json(sourceMetadata(row));
});

router.get("/client-profiles/:id/source-documents/:documentId/download", async (req, res): Promise<void> => {
  if (!uuid(req.params.id) || !uuid(req.params.documentId)) { res.status(400).json({ error: "Invalid ID." }); return; }
  const [row] = await db.select({ doc: clientSourceDocumentsTable }).from(clientSourceDocumentsTable)
    .innerJoin(clientProfilesTable, eq(clientProfilesTable.id, clientSourceDocumentsTable.clientId))
    .where(and(eq(clientSourceDocumentsTable.id, req.params.documentId), eq(clientSourceDocumentsTable.clientId, req.params.id)));
  if (!row) { res.status(404).json({ error: "Source document not found." }); return; }
  res.setHeader("Cache-Control", "private, no-store");
  const managerView = req.user?.role === "admin" && ["unscanned", "pending"].includes(row.doc.scanStatus);
  if (row.doc.scanStatus !== "clean" && !managerView) {
    res.status(423).json({ error: "This PDF is quarantined. Download is only available after a clean malware scan.", scanStatus: row.doc.scanStatus });
    return;
  }
  res.setHeader("Content-Type", "application/pdf");
  res.setHeader("Content-Disposition", `attachment; filename*=UTF-8''${encodeURIComponent(row.doc.fileName)}`);
  res.setHeader("Cache-Control", "private, no-store");
  sourceFile(row.doc.objectKey).createReadStream().on("error", (error) => {
    req.log.error("Private source document download failed");
    if (!res.headersSent) res.status(502).json({ error: "Source document file unavailable." });
    else res.destroy(error);
  }).pipe(res);
});

router.delete("/client-profiles/:id/source-documents/:documentId", async (req, res): Promise<void> => {
  if (!uuid(req.params.id) || !uuid(req.params.documentId)) { res.status(400).json({ error: "Invalid ID." }); return; }
  try {
    const key = await db.transaction(async (tx) => {
      const [client] = await tx.select({ id: clientProfilesTable.id }).from(clientProfilesTable)
        .where(eq(clientProfilesTable.id, req.params.id as string)).for("update");
      if (!client) return null;
      const [row] = await tx.select().from(clientSourceDocumentsTable)
        .where(and(eq(clientSourceDocumentsTable.id, req.params.documentId as string), eq(clientSourceDocumentsTable.clientId, client.id))).for("update");
      if (!row) return null;
      await tx.insert(clientSourceCleanupTable).values({ objectKey: row.objectKey }).onConflictDoNothing();
      await tx.delete(clientSourceDocumentsTable).where(eq(clientSourceDocumentsTable.id, row.id));
      return row.objectKey;
    });
    if (!key) { res.status(404).json({ error: "Source document not found." }); return; }
    await reconcileProfile(req.params.id as string).catch((err) =>
      req.log.error({ err }, "Profile document deleted; AI review awaits manager request"));
    await cleanupAfterCommit([key], req);
    res.sendStatus(204);
  } catch {
    req.log.error("Source document deletion transaction failed; metadata retained");
    res.status(500).json({ error: "Source document could not be deleted." });
  }
});

router.delete("/client-profiles/:id", async (req, res): Promise<void> => {
  const params = DeleteClientProfileParams.safeParse(req.params);
  const query = DeleteClientProfileQueryParams.safeParse(req.query);
  if (!params.success || !query.success || !onlyKeys(req.query, ["version"]) ||
      !/^[1-9]\d*$/.test(String(req.query.version))) {
    res.status(400).json({ error: "Invalid client ID or version." });
    return;
  }
  try {
    const result = await db.transaction(async (tx) => {
      const [client] = await tx.select({ version: clientProfilesTable.version }).from(clientProfilesTable)
        .where(eq(clientProfilesTable.id, params.data.id)).for("update");
      if (!client) return { status: 404 as const };
      if (client.version !== query.data.version) return { status: 409 as const };
      const originals = await tx.select({ objectKey: clientSourceDocumentsTable.objectKey }).from(clientSourceDocumentsTable)
        .where(eq(clientSourceDocumentsTable.clientId, params.data.id))
        .orderBy(asc(clientSourceDocumentsTable.uploadedAt), asc(clientSourceDocumentsTable.id));
      // Atomically queue *all* keys and remove the association. Storage must not
      // be touched until commit; partial failures remain durable and inaccessible.
      if (originals.length) await tx.insert(clientSourceCleanupTable).values(originals.map(({ objectKey }) => ({ objectKey }))).onConflictDoNothing();
      await tx.delete(clientProfilesTable).where(eq(clientProfilesTable.id, params.data.id));
      return { status: 204 as const, keys: originals.map(({ objectKey }) => objectKey) };
    });
    if (result.status === 204) {
      await cleanupAfterCommit(result.keys, req);
      res.sendStatus(204);
      return;
    }
    res.status(result.status).json({ error: result.status === 404 ? "Client not found." : "Client version conflict. Reload before deleting." });
  } catch {
    req.log.error("Client deletion transaction failed; private originals retained");
    res.status(500).json({ error: "Client could not be deleted." });
  }
});

export default router;