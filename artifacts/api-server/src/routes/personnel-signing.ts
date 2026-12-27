import { createHash, randomUUID } from "node:crypto";
import { Router, type Request } from "express";
import { and, eq, inArray } from "drizzle-orm";
import {
  db, personnelDocumentsTable as documents, personnelItemsTable as items,
  personnelSigningEventsTable as events, personnelSigningRequestsTable as requests,
  personnelTable as people, usersTable,
} from "@workspace/db";
import {
  AssignPersonnelSigningRequestBody, AssignPersonnelSigningRequestResponse,
  ListPersonnelSigningRequestsResponse, SignPersonnelDocumentBody, SignPersonnelDocumentResponse,
  CountersignPersonnelDocumentBody, CountersignPersonnelDocumentResponse,
  WithdrawPersonnelSigningRequestBody, WithdrawPersonnelSigningRequestResponse,
} from "@workspace/api-zod";
import { manager, personnelTransaction, type Principal } from "../lib/personnelAccess";
import { personnelFileStore, validatePersonnelBytes } from "../lib/personnelFiles";
import { portalHandler, portalId, PortalError, type PortalTx } from "../lib/portalAccess";

const router = Router();
const STAFF_TEXT = {
  acknowledgement: "Acknowledgement — v1. I confirm that I have received and read the document identified above. I understand I can ask my manager for clarification. My typed name records my acknowledgement of receipt and understanding; it does not certify any employment check.",
  agreement: "Agreement — v1. I have read the document identified above, had the opportunity to ask questions, and agree to follow its stated requirements. My typed name records my agreement; it does not certify any employment check.",
} as const;
const MANAGER_TEXT = "Manager countersignature — v1. I confirm that I have reviewed the staff member's recorded acknowledgement or agreement for the exact document version listed above. This countersignature does not certify an employment check.";
type SigningRequest = typeof requests.$inferSelect;
type SigningEvent = typeof events.$inferSelect;
type SigningAccess = { request: SigningRequest; person: typeof people.$inferSelect; item: typeof items.$inferSelect; document: typeof documents.$inferSelect; events: SigningEvent[] };

const digest = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");
const accountName = (p: Principal) => p.name.trim() || (p.manager ? "Manager" : "Staff member");

async function accessRequest(tx: PortalTx, p: Principal, id: number, lock = false): Promise<SigningAccess> {
  const q = tx.select().from(requests).where(eq(requests.id, id));
  const [request] = lock ? await q.for("update") : await q;
  if (!request) throw new PortalError(404, "Signing request not found.");
  const [person] = await tx.select().from(people).where(eq(people.id, request.personId));
  if (!person) throw new PortalError(404, "Signing request not found.");
  if (!p.manager) {
    if (!p.userId || person.userId !== p.userId || person.stage !== "employee") throw new PortalError(404, "Signing request not found.");
    const [account] = await tx.select({ archivedAt: usersTable.archivedAt }).from(usersTable).where(eq(usersTable.id, p.userId));
    if (!account || account.archivedAt) throw new PortalError(404, "Signing request not found.");
  }
  const [item] = await tx.select().from(items).where(eq(items.id, request.itemId));
  const [document] = await tx.select().from(documents).where(eq(documents.id, request.documentId));
  if (!item || !document || item.personId !== person.id || document.itemId !== item.id)
    throw new PortalError(404, "Signing request not found.");
  if (!p.manager && item.archived) throw new PortalError(404, "Signing request not found.");
  const history = await tx.select().from(events).where(eq(events.requestId, request.id)).orderBy(events.id);
  return { request, person, item, document, events: history };
}

function shape(row: SigningAccess) {
  const { request: r } = row;
  return {
    id: r.id, personId: r.personId, itemId: r.itemId, documentId: r.documentId,
    documentFileName: r.documentFileName, documentSize: r.documentSize,
    documentGeneration: r.documentGeneration, documentSha256: r.documentSha256,
    mode: r.mode, requireManagerCountersign: r.requireManagerCountersign,
    consentText: r.consentText, managerConsentText: r.managerConsentText,
    status: r.status, revision: r.revision, assignedByName: r.assignedByName,
    assignedAt: r.assignedAt.toISOString(), withdrawnByName: r.withdrawnByName ?? null,
    withdrawnAt: r.withdrawnAt?.toISOString() ?? null, withdrawalReason: r.withdrawalReason,
    events: row.events.map((e) => ({ action: e.action, signerUserId: e.signerUserId, signerName: e.signerName,
      signerRole: e.signerRole, typedName: e.typedName, consentText: e.consentText, signedAt: e.signedAt.toISOString() })),
  };
}

async function pinnedBytes(row: SigningAccess) {
  if (row.document.status !== "clean" || row.document.contentType !== "application/pdf" ||
      row.document.size !== row.request.documentSize || row.document.generation !== row.request.documentGeneration)
    throw new PortalError(423, "The exact PDF version assigned for signing is no longer available.");
  const read = await personnelFileStore.read(row.request.documentId, row.request.documentSize, row.request.documentGeneration);
  if (!validatePersonnelBytes(read.bytes, "application/pdf") || digest(read.bytes) !== row.request.documentSha256 ||
      !(await personnelFileStore.unchanged(row.request.documentId, row.request.documentGeneration)))
    throw new PortalError(423, "The PDF changed after it was assigned. Ask a manager to assign the current clean version.");
  return read.bytes;
}

function activeOwner(p: Principal, row: SigningAccess) {
  if (!p.userId || p.manager || row.person.userId !== p.userId || row.person.stage !== "employee" || row.item.archived)
    throw new PortalError(404, "Signing request not found.");
}

async function readAndRecheck(req: Request, id: number) {
  const before = await personnelTransaction(req, async (tx, p) => accessRequest(tx, p, id));
  const bytes = await pinnedBytes(before);
  const after = await personnelTransaction(req, async (tx, p) => {
    const current = await accessRequest(tx, p, id);
    if (current.request.documentGeneration !== before.request.documentGeneration ||
        current.request.documentSha256 !== before.request.documentSha256 ||
        current.request.status === "withdrawn" || current.document.status !== "clean")
      throw new PortalError(423, "This signing document is no longer available.");
    return current;
  });
  return { bytes, row: after };
}

router.get("/staff-portal/hr/signing-requests", portalHandler(async (req, res) => {
    res.setHeader("Cache-Control", "private, no-store");
    const personParam = req.query.personId;
    const result = await personnelTransaction(req, async (tx, p) => {
      let personId: number | undefined;
      if (p.manager) {
        if (personParam !== undefined) personId = portalId(personParam);
      } else {
        if (!p.userId || personParam !== undefined) throw new PortalError(403, "Manager access required.");
        const [person] = await tx.select().from(people).where(and(eq(people.userId, p.userId), eq(people.stage, "employee")));
        if (!person) return [];
        const [account] = await tx.select({ archivedAt: usersTable.archivedAt }).from(usersTable).where(eq(usersTable.id, p.userId));
        if (!account || account.archivedAt) return [];
        personId = person.id;
      }
      const rows = await tx.select().from(requests).where(personId === undefined ? undefined : eq(requests.personId, personId));
      const all: ReturnType<typeof shape>[] = [];
      for (const r of rows.sort((a, b) => b.assignedAt.getTime() - a.assignedAt.getTime())) {
        const [person] = await tx.select().from(people).where(eq(people.id, r.personId));
        const [item] = await tx.select().from(items).where(eq(items.id, r.itemId));
        const [document] = await tx.select().from(documents).where(eq(documents.id, r.documentId));
        if (!person || !item || !document || document.itemId !== item.id) continue;
        if (!p.manager && (person.userId !== p.userId || person.stage !== "employee" || item.archived)) continue;
        const signingEvents = await tx.select().from(events).where(eq(events.requestId, r.id)).orderBy(events.id);
        all.push(shape({ request: r, person, item, document, events: signingEvents }));
      }
      return all;
    });
    res.json(ListPersonnelSigningRequestsResponse.parse(result));
}));

router.post("/staff-portal/hr/signing-requests", portalHandler(async (req, res) => {
    const parsed = AssignPersonnelSigningRequestBody.strict().safeParse(req.body);
    if (!parsed.success) throw new PortalError(400, "Choose a staff member, clean PDF and signing option.");
    const input = parsed.data;
    const snapshot = await personnelTransaction(req, async (tx, p) => {
      manager(p);
      const [person] = await tx.select().from(people).where(eq(people.id, input.personId));
      if (!person || !person.userId || person.stage !== "employee") throw new PortalError(404, "Active staff member not found.");
      const [account] = await tx.select({ archivedAt: usersTable.archivedAt }).from(usersTable).where(eq(usersTable.id, person.userId));
      if (!account || account.archivedAt) throw new PortalError(404, "Active staff member not found.");
      const [document] = await tx.select().from(documents).where(eq(documents.id, input.documentId));
      if (!document || document.status !== "clean" || document.contentType !== "application/pdf" || !document.generation)
        throw new PortalError(409, "Only a clean, scanned PDF can be assigned for signing.");
      const [item] = await tx.select().from(items).where(eq(items.id, document.itemId));
      if (!item || item.personId !== person.id || item.archived) throw new PortalError(404, "PDF not found in this staff member's active file.");
      const [active] = await tx.select({ id: requests.id }).from(requests).where(and(
        eq(requests.personId, person.id), eq(requests.documentId, document.id),
        inArray(requests.status, ["awaiting_staff", "awaiting_manager"]),
      ));
      if (active) throw new PortalError(409, "This exact PDF already has an open signing request.");
      return { person, item, document, p };
    });
    const read = await personnelFileStore.read(snapshot.document.id, snapshot.document.size, snapshot.document.generation!);
    if (!validatePersonnelBytes(read.bytes, "application/pdf") || !(await personnelFileStore.unchanged(snapshot.document.id, read.generation)))
      throw new PortalError(423, "The clean PDF changed. Scan and assign the current version again.");
    const sha256 = digest(read.bytes);
    const created = await personnelTransaction(req, async (tx, p) => {
      manager(p);
      const [person] = await tx.select().from(people).where(eq(people.id, snapshot.person.id));
      const [document] = await tx.select().from(documents).where(eq(documents.id, snapshot.document.id));
      const [item] = await tx.select().from(items).where(eq(items.id, snapshot.item.id));
      if (!person || person.userId !== snapshot.person.userId || person.stage !== "employee" ||
          !document || document.status !== "clean" || document.generation !== read.generation || !item || item.archived)
        throw new PortalError(409, "The staff file or PDF changed. Reload before assigning.");
      const [active] = await tx.select({ id: requests.id }).from(requests).where(and(
        eq(requests.personId, person.id), eq(requests.documentId, document.id),
        inArray(requests.status, ["awaiting_staff", "awaiting_manager"]),
      ));
      if (active) throw new PortalError(409, "This exact PDF already has an open signing request.");
      const consentText = STAFF_TEXT[input.mode];
      const [request] = await tx.insert(requests).values({
        requestId: randomUUID(), personId: person.id, itemId: item.id, documentId: document.id,
        documentFileName: document.fileName, documentSize: document.size,
        documentGeneration: read.generation, documentSha256: sha256, mode: input.mode,
        requireManagerCountersign: input.requireManagerCountersign, consentText,
        managerConsentText: MANAGER_TEXT, status: "awaiting_staff", revision: 0,
        assignedBy: p.userId!, assignedByName: accountName(p),
      }).returning();
      return { request, person, item, document, events: [] as SigningEvent[] };
    });
    res.status(201).json(AssignPersonnelSigningRequestResponse.parse(shape(created)));
}));

async function sign(req: Request, id: number, input: { revision: number; typedName: string; affirmConsent: true }, kind: "staff_signed" | "manager_countersigned") {
  const before = await personnelTransaction(req, async (tx, p) => {
    const row = await accessRequest(tx, p, id, true);
    if (kind === "staff_signed") {
      activeOwner(p, row);
      if (row.request.status !== "awaiting_staff") throw new PortalError(409, "This request is no longer awaiting your signature.");
    } else {
      manager(p);
      if (!row.request.requireManagerCountersign || row.request.status !== "awaiting_manager")
        throw new PortalError(409, "This request is not awaiting a manager countersignature.");
      const staffEvent = row.events.find((e) => e.action === "staff_signed");
      if (!staffEvent || staffEvent.signerUserId === p.userId) throw new PortalError(403, "A different authorised manager must countersign.");
    }
    if (row.request.revision !== input.revision) throw new PortalError(409, "This request changed. Reload it before signing.");
    return row;
  });
  await pinnedBytes(before);
  return personnelTransaction(req, async (tx, p) => {
    const row = await accessRequest(tx, p, id, true);
    if (kind === "staff_signed") {
      activeOwner(p, row);
      if (row.request.status !== "awaiting_staff") throw new PortalError(409, "This request has already been signed or is no longer open.");
    } else {
      manager(p);
      if (!row.request.requireManagerCountersign || row.request.status !== "awaiting_manager")
        throw new PortalError(409, "This request is no longer awaiting a countersignature.");
      const staffEvent = row.events.find((e) => e.action === "staff_signed");
      if (!staffEvent || staffEvent.signerUserId === p.userId) throw new PortalError(403, "A different authorised manager must countersign.");
    }
    if (row.request.revision !== input.revision) throw new PortalError(409, "This request changed. Reload it before signing.");
    const now = new Date();
    const consentText = kind === "staff_signed" ? row.request.consentText : row.request.managerConsentText;
    await tx.insert(events).values({ requestId: row.request.id, action: kind, signerUserId: p.userId!,
      signerName: accountName(p), signerRole: p.manager ? "authorised_manager" : "staff",
      typedName: input.typedName.trim(), consentText, signedAt: now });
    const nextStatus = kind === "staff_signed" && row.request.requireManagerCountersign ? "awaiting_manager" : "completed";
    const [request] = await tx.update(requests).set({ status: nextStatus, revision: row.request.revision + 1 })
      .where(eq(requests.id, row.request.id)).returning();
    return shape({ ...row, request, events: [...row.events, {
      id: 0, requestId: request.id, action: kind, signerUserId: p.userId!, signerName: accountName(p),
      signerRole: p.manager ? "authorised_manager" : "staff", typedName: input.typedName.trim(),
      consentText, signedAt: now,
    }] });
  });
}

router.post("/staff-portal/hr/signing-requests/:id/sign", portalHandler(async (req, res) => {
    const id = portalId(req.params.id);
    const parsed = SignPersonnelDocumentBody.strict().safeParse(req.body);
    if (!parsed.success || !parsed.data.typedName.trim() || parsed.data.affirmConsent !== true)
      throw new PortalError(400, "Type your name and affirm the exact consent wording before signing.");
    res.setHeader("Cache-Control", "private, no-store");
    res.json(SignPersonnelDocumentResponse.parse(await sign(req, id, parsed.data, "staff_signed")));
}));

router.post("/staff-portal/hr/signing-requests/:id/countersign", portalHandler(async (req, res) => {
    const id = portalId(req.params.id);
    const parsed = CountersignPersonnelDocumentBody.strict().safeParse(req.body);
    if (!parsed.success || !parsed.data.typedName.trim() || parsed.data.affirmConsent !== true)
      throw new PortalError(400, "Type your name and affirm the countersignature wording.");
    res.setHeader("Cache-Control", "private, no-store");
    res.json(CountersignPersonnelDocumentResponse.parse(await sign(req, id, parsed.data, "manager_countersigned")));
}));

router.post("/staff-portal/hr/signing-requests/:id/withdraw", portalHandler(async (req, res) => {
    const id = portalId(req.params.id);
    const parsed = WithdrawPersonnelSigningRequestBody.strict().safeParse(req.body);
    if (!parsed.success || !parsed.data.reason.trim()) throw new PortalError(400, "Record why the signing request is being withdrawn.");
    res.setHeader("Cache-Control", "private, no-store");
    res.json(WithdrawPersonnelSigningRequestResponse.parse(await personnelTransaction(req, async (tx, p) => {
      manager(p);
      const row = await accessRequest(tx, p, id, true);
      if (!["awaiting_staff", "awaiting_manager"].includes(row.request.status))
        throw new PortalError(409, "Only an unsigned or partially signed request can be withdrawn.");
      if (row.request.revision !== parsed.data.revision) throw new PortalError(409, "This request changed. Reload before withdrawing.");
      const [updated] = await tx.update(requests).set({ status: "withdrawn", revision: row.request.revision + 1,
        withdrawnBy: p.userId, withdrawnByName: accountName(p), withdrawnAt: new Date(),
        withdrawalReason: parsed.data.reason.trim() }).where(eq(requests.id, id)).returning();
      return shape({ ...row, request: updated });
    })));
}));

router.get("/staff-portal/hr/signing-requests/:id/source", portalHandler(async (req, res) => {
    const id = portalId(req.params.id);
    const { bytes, row } = await readAndRecheck(req, id);
    res.setHeader("Cache-Control", "private, no-store");
    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Content-Disposition", `inline; filename*=UTF-8''${encodeURIComponent(row.request.documentFileName)}`);
    res.send(bytes);
}));

function ascii(text: string) {
  return text.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/[^\x20-\x7e]/g, "?");
}
function pdfEscape(text: string) { return ascii(text).replace(/([\\()])/g, "\\$1"); }
function makeReceiptPdf(lines: string[]) {
  const wrapped = lines.flatMap((line) => {
    const clean = ascii(line);
    const out: string[] = [];
    for (let i = 0; i < clean.length; i += 88) out.push(clean.slice(i, i + 88));
    return out.length ? out : [""];
  }).slice(0, 48);
  const commands = ["BT", "/F1 10 Tf", "50 790 Td", "14 TL", ...wrapped.flatMap((line, i) => [
    `${i ? "T* " : ""}(${pdfEscape(line)}) Tj`,
  ]), "ET"].join("\n");
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    `<< /Length ${Buffer.byteLength(commands, "latin1")} >>\nstream\n${commands}\nendstream`,
  ];
  let output = "%PDF-1.4\n";
  const offsets = [0];
  objects.forEach((object, i) => { offsets.push(Buffer.byteLength(output, "latin1")); output += `${i + 1} 0 obj\n${object}\nendobj\n`; });
  const xref = Buffer.byteLength(output, "latin1");
  output += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets.slice(1)) output += `${String(offset).padStart(10, "0")} 00000 n \n`;
  output += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
  return Buffer.from(output, "latin1");
}

router.get("/staff-portal/hr/signing-requests/:id/receipt", portalHandler(async (req, res) => {
    const id = portalId(req.params.id);
    const row = await personnelTransaction(req, async (tx, p) => {
      const access = await accessRequest(tx, p, id);
      if (access.request.status !== "completed") throw new PortalError(409, "The receipt is available after all required signatures are complete.");
      if (!p.manager) activeOwner(p, access);
      if (!access.events.some((e) => e.action === "staff_signed") ||
          (access.request.requireManagerCountersign && !access.events.some((e) => e.action === "manager_countersigned")))
        throw new PortalError(409, "The required signature events are not complete.");
      return access;
    });
    const r = row.request;
    const lines = [
      "PRIVATE STAFF DOCUMENT SIGNING RECEIPT",
      `Staff member: ${row.person.name}`,
      `Document: ${r.documentFileName}`,
      `HR record: ${row.item.title}`,
      `Signing type: ${r.mode}`,
      `Source SHA-256: ${r.documentSha256}`,
      `Storage generation: ${r.documentGeneration}`,
      `Source size: ${r.documentSize} bytes`,
      `Assigned by: ${r.assignedByName} at ${r.assignedAt.toISOString()}`,
      "",
      "STAFF CONSENT TEXT (exact text shown at signing)",
      r.consentText,
      "",
      ...row.events.map((e) => [
        e.action === "staff_signed" ? "STAFF SIGNATURE" : "MANAGER COUNTERSIGNATURE",
        `Authenticated signer: ${e.signerName} (${e.signerRole})`,
        `Typed name: ${e.typedName}`,
        `UTC timestamp: ${e.signedAt.toISOString()}`,
        `Exact consent text: ${e.consentText}`,
        "",
      ]).flat(),
      "This receipt records acknowledgement/agreement only. It does not verify an employment check.",
      "The original PDF was not altered or embedded in this receipt.",
    ];
    const pdf = makeReceiptPdf(lines);
    res.setHeader("Cache-Control", "private, no-store");
    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Content-Disposition", `attachment; filename="signing-receipt-${r.id}.pdf"`);
    res.send(pdf);
}));

export default router;
