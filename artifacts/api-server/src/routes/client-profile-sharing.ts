import { Router, type IRouter, type Request } from "express";
import { and, eq } from "drizzle-orm";
import {
  db, clientsTable, clientAssignmentsTable, clientProfilesTable, clientProfileSharesTable,
  clientSourceDocumentsTable, clientProfileRevisionsTable, clientSectionKeys, usersTable,
} from "@workspace/db";
import {
  GetClientProfileShareParams, GetClientProfileShareResponse, UpdateClientProfileShareParams,
  UpdateClientProfileShareBody, UpdateClientProfileShareResponse, GetSharedReviewedProfileParams,
  GetSharedReviewedProfileResponse, DownloadSharedSourceDocumentParams,
} from "@workspace/api-zod";
import { managerOnly, managerTransaction } from "../middlewares/managerOnly";
import { sourceFile } from "../lib/clientSourceDocuments";
import { reconcileProfile } from "../lib/clientCrossCheck";
import { reconcileDocumentDraft } from "../lib/clientDocumentDraft";

const router: IRouter = Router();

router.get("/client-profiles/:id/share", managerOnly, async (req, res): Promise<void> => {
  const params = GetClientProfileShareParams.safeParse(req.params);
  if (!params.success) { res.status(400).json({ error: "Invalid profile ID." }); return; }
  const [profile] = await db.select({ version: clientProfilesTable.version }).from(clientProfilesTable)
    .where(eq(clientProfilesTable.id, params.data.id));
  if (!profile) { res.status(404).json({ error: "Profile not found." }); return; }
  const [share] = await db.select().from(clientProfileSharesTable).where(eq(clientProfileSharesTable.profileId, params.data.id));
  res.setHeader("Cache-Control", "private, no-store");
  res.json(GetClientProfileShareResponse.parse({ careClientId: share?.careClientId ?? null, version: profile.version }));
});

router.put("/client-profiles/:id/share", managerOnly, async (req, res): Promise<void> => {
  const params = UpdateClientProfileShareParams.safeParse(req.params);
  const body = UpdateClientProfileShareBody.safeParse(req.body);
  if (!params.success || !body.success || !req.body || Object.keys(req.body).some((k) => !["version", "careClientId"].includes(k)) ||
    (body.success && body.data.careClientId !== null && (!Number.isSafeInteger(body.data.careClientId) || body.data.careClientId < 1))) {
    res.status(400).json({ error: "Invalid sharing selection." }); return;
  }
  try {
    const result = await managerTransaction(req, res, async (tx) => {
      const [profile] = await tx.select().from(clientProfilesTable).where(eq(clientProfilesTable.id, params.data.id)).for("update");
      if (!profile) return { status: 404 as const };
      if (profile.version !== body.data.version) return { status: 409 as const };
      const [current] = await tx.select().from(clientProfileSharesTable)
        .where(eq(clientProfileSharesTable.profileId, profile.id));
      if (current?.careClientId === body.data.careClientId || (!current && body.data.careClientId === null))
        return { status: 200 as const, version: profile.version, careClientId: current?.careClientId ?? null };
      if (body.data.careClientId !== null) {
        const [careClient] = await tx.select({ id: clientsTable.id }).from(clientsTable)
          .where(eq(clientsTable.id, body.data.careClientId)).for("update");
        if (!careClient) return { status: 404 as const };
      }
      // Linkage changes participate in the profile version timeline so stale
      // profile forms cannot overwrite the manager's sharing decision.
      const snapshot = {
        id: profile.id, name: profile.name, preferredName: profile.preferredName,
        dateOfBirth: profile.dateOfBirth, status: profile.status, sourceFilename: profile.sourceFilename,
        sections: profile.sections, reviewNotes: profile.reviewNotes, version: profile.version,
        createdAt: profile.createdAt.toISOString(), updatedAt: profile.updatedAt.toISOString(),
      };
      await tx.insert(clientProfileRevisionsTable).values({
        clientId: profile.id, version: profile.version, action: "baseline",
        createdAt: profile.updatedAt, snapshot,
      }).onConflictDoNothing();
      if (current) await tx.delete(clientProfileSharesTable).where(eq(clientProfileSharesTable.profileId, profile.id));
      if (body.data.careClientId !== null) await tx.insert(clientProfileSharesTable).values({
        profileId: profile.id, careClientId: body.data.careClientId,
      });
      const [updated] = await tx.update(clientProfilesTable)
        .set({ version: profile.version + 1, updatedAt: new Date() })
        .where(and(eq(clientProfilesTable.id, profile.id), eq(clientProfilesTable.version, profile.version))).returning();
      if (!updated) return { status: 409 as const };
      const [actor] = await tx.select({ firstName: usersTable.firstName, lastName: usersTable.lastName, email: usersTable.email })
        .from(usersTable).where(eq(usersTable.id, req.user!.id));
      await tx.insert(clientProfileRevisionsTable).values({
        clientId: updated.id, version: updated.version, action: "update",
        actorId: req.user!.id, actorName: [actor?.firstName, actor?.lastName].filter(Boolean).join(" ").trim() || actor?.email || null,
        snapshot: {
          ...snapshot, version: updated.version, updatedAt: updated.updatedAt.toISOString(),
        },
      });
      return { status: 200 as const, version: updated.version, careClientId: body.data.careClientId };
    });
    if (!result) return;
    if (result.value.status !== 200) {
      res.status(result.value.status).json({ error: result.value.status === 409 ? "Profile changed. Reload before changing sharing." : "Profile or care client not found." }); return;
    }
    res.setHeader("Cache-Control", "private, no-store");
    await reconcileProfile(params.data.id).catch((err) =>
      req.log.error({ err }, "Care client link changed; AI review awaits manager request"));
    await reconcileDocumentDraft(params.data.id).catch((err) =>
      req.log.error({ err }, "Care client link changed; document draft awaits manager request"));
    res.json(UpdateClientProfileShareResponse.parse({ careClientId: result.value.careClientId, version: result.value.version }));
  } catch (error) {
    if ((error as { code?: string; cause?: { code?: string } }).code === "23505" ||
        (error as { cause?: { code?: string } }).cause?.code === "23505") {
      res.status(409).json({ error: "This care client is already linked to another profile." }); return;
    }
    req.log.error({ err: error }, "Profile sharing update failed");
    res.status(500).json({ error: "Sharing could not be updated." });
  }
});

async function reviewedFor(req: Request, id: number) {
  // Each read checks the current role, current assignment, link and review
  // status; no cached profile document can survive a revocation on the server.
  if (!req.user) return null;
  const userId = req.user.id;
  const [user] = await db.select({ role: usersTable.role }).from(usersTable).where(eq(usersTable.id, userId));
  if (!user) return null;
  const [row] = await db.select({ profile: clientProfilesTable }).from(clientProfilesTable)
    .innerJoin(clientProfileSharesTable, eq(clientProfilesTable.id, clientProfileSharesTable.profileId))
    .innerJoin(clientsTable, eq(clientsTable.id, clientProfileSharesTable.careClientId))
    .where(and(eq(clientProfileSharesTable.careClientId, id), eq(clientProfilesTable.status, "reviewed")));
  if (!row) return null;
  if (user.role !== "admin") {
    if (user.role !== "staff") return null;
    const [assignment] = await db.select({ staffId: clientAssignmentsTable.staffId }).from(clientAssignmentsTable)
      .where(and(eq(clientAssignmentsTable.clientId, id), eq(clientAssignmentsTable.staffId, userId)));
    if (!assignment) return null;
  }
  return row.profile;
}
const careId = (input: unknown) => typeof input === "string" && /^[1-9]\d*$/.test(input) &&
  Number.isSafeInteger(Number(input)) ? Number(input) : null;

router.get("/clients/:id/reviewed-profile", async (req, res): Promise<void> => {
  const params = GetSharedReviewedProfileParams.safeParse(req.params);
  const id = careId(req.params.id);
  if (!params.success || !id) { res.status(400).json({ error: "Invalid care client ID." }); return; }
  const profile = await reviewedFor(req, id);
  if (!profile) { res.status(404).json({ error: "Reviewed profile unavailable." }); return; }
  const docs = await db.select({
    id: clientSourceDocumentsTable.id, fileName: clientSourceDocumentsTable.fileName,
    fileSize: clientSourceDocumentsTable.fileSize, uploadedAt: clientSourceDocumentsTable.uploadedAt,
  }).from(clientSourceDocumentsTable).where(and(
    eq(clientSourceDocumentsTable.clientId, profile.id), eq(clientSourceDocumentsTable.scanStatus, "clean"),
  ));
  const sections = Object.fromEntries(clientSectionKeys.map((key) => [key, profile.sections[key] ?? ""]));
  res.setHeader("Cache-Control", "private, no-store");
  res.json(GetSharedReviewedProfileResponse.parse({
    id: profile.id, name: profile.name, preferredName: profile.preferredName,
    sections, version: profile.version, updatedAt: profile.updatedAt.toISOString(),
    documents: docs.map((doc) => ({ ...doc, uploadedAt: doc.uploadedAt.toISOString() })),
  }));
});

router.get("/clients/:id/reviewed-profile/source-documents/:documentId/download", async (req, res): Promise<void> => {
  const params = DownloadSharedSourceDocumentParams.safeParse(req.params);
  const id = careId(req.params.id);
  if (!params.success || !id) { res.status(400).json({ error: "Invalid ID." }); return; }
  const profile = await reviewedFor(req, id);
  if (!profile) { res.status(404).json({ error: "Source document unavailable." }); return; }
  const [doc] = await db.select().from(clientSourceDocumentsTable).where(and(
    eq(clientSourceDocumentsTable.clientId, profile.id),
    eq(clientSourceDocumentsTable.id, params.data.documentId),
  ));
  if (!doc) { res.status(404).json({ error: "Source document unavailable." }); return; }
  res.setHeader("Cache-Control", "private, no-store");
  if (doc.scanStatus !== "clean") {
    res.status(423).json({ error: "This PDF is quarantined pending a clean malware scan." }); return;
  }
  res.setHeader("Content-Type", "application/pdf");
  res.setHeader("Content-Disposition", `attachment; filename*=UTF-8''${encodeURIComponent(doc.fileName)}`);
  sourceFile(doc.objectKey).createReadStream().on("error", (error) => {
    req.log.error({ err: error }, "Shared source PDF download failed");
    if (!res.headersSent) res.status(502).json({ error: "Source document file unavailable." });
    else res.destroy(error);
  }).pipe(res);
});

export default router;