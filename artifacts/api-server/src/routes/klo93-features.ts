// KLO93: Incidents & Health Concerns Log, Staff Compliance Expiry Radar,
// Inspection-Day Evidence Binder and Audit Action Close-Out / Paper MAR tracker.
// Manager-only. Read-only against existing tables; writes only to the two new
// additive tables (incidents, paper_mar_checks). Nothing is deleted.
import { Router, type IRouter } from "express";
import { and, asc, desc, eq, sql } from "drizzle-orm";
import {
  db,
  incidentsLogTable,
  paperMarChecksTable,
  personnelTable,
  personnelItemsTable,
  usersTable,
  domainsTable,
  kloesTable,
  evidenceTable,
  actionsTable,
  monthlyAuditsTable,
  monthlyAuditActionsTable,
} from "@workspace/db";
import { managerOnly } from "../middlewares/managerOnly";

const router: IRouter = Router();
router.use(["/incidents", "/staff/expiry-radar", "/evidence-binder", "/action-tracker", "/paper-mar-checks"], managerOnly);

// Additive bootstrap: creates the two new tables only if they do not exist.
let ensured: Promise<void> | null = null;
function ensureTables(): Promise<void> {
  if (!ensured) {
    ensured = (async () => {
      await db.execute(sql`
        CREATE TABLE IF NOT EXISTS incidents (
          id serial PRIMARY KEY,
          client_name text NOT NULL,
          incident_date date NOT NULL,
          category text NOT NULL DEFAULT 'Health Concern',
          severity text NOT NULL DEFAULT 'Monitoring',
          summary text NOT NULL DEFAULT '',
          actions_taken text NOT NULL DEFAULT '',
          cqc_reg18_notifiable text NOT NULL DEFAULT 'pending',
          cqc_reg18_rationale text NOT NULL DEFAULT '',
          cqc_notified_date date,
          status text NOT NULL DEFAULT 'Open',
          created_by text NOT NULL DEFAULT '',
          created_at timestamptz NOT NULL DEFAULT now(),
          updated_at timestamptz NOT NULL DEFAULT now()
        )`);
      await db.execute(sql`
        CREATE TABLE IF NOT EXISTS paper_mar_checks (
          id serial PRIMARY KEY,
          client_name text NOT NULL,
          month text NOT NULL,
          paper_mar_received boolean NOT NULL DEFAULT false,
          reconciled_with_emar boolean NOT NULL DEFAULT false,
          discrepancies text NOT NULL DEFAULT '',
          checked_by text NOT NULL DEFAULT '',
          checked_at timestamptz,
          updated_at timestamptz NOT NULL DEFAULT now()
        )`);
      await db.execute(sql`CREATE UNIQUE INDEX IF NOT EXISTS paper_mar_checks_client_month_idx ON paper_mar_checks (client_name, month)`);
    })().catch((err) => { ensured = null; throw err; });
  }
  return ensured;
}

const CATEGORIES = ["Fall", "Health Concern", "Hospital Admission", "Medication / MAR", "Safeguarding", "Other"];
const SEVERITIES = ["Monitoring", "Low", "Moderate", "High"];
const REG18 = ["pending", "yes", "no"];
const STATUSES = ["Open", "Monitoring", "Closed"];
const isDate = (v: unknown): v is string => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v);
const str = (v: unknown, max = 5000) => (typeof v === "string" ? v.trim().slice(0, max) : "");
const actorName = (u: { firstName?: string | null; lastName?: string | null; email?: string | null; id: string } | undefined) =>
  u ? [u.firstName, u.lastName].filter(Boolean).join(" ") || u.email || u.id : "";
// Jean Bampton is excluded from every view.
const isExcluded = (name: string | null | undefined) => !!name && /jean\s+bampton/i.test(name);

function incidentOut(r: typeof incidentsLogTable.$inferSelect) {
  return { ...r, createdAt: r.createdAt.toISOString(), updatedAt: r.updatedAt.toISOString() };
}

router.get("/incidents", async (_req, res): Promise<void> => {
  await ensureTables();
  const rows = await db.select().from(incidentsLogTable).orderBy(desc(incidentsLogTable.incidentDate), desc(incidentsLogTable.id));
  res.setHeader("Cache-Control", "no-store");
  res.json({ incidents: rows.filter((r) => !isExcluded(r.clientName)).map(incidentOut) });
});

router.post("/incidents", async (req, res): Promise<void> => {
  await ensureTables();
  const b = req.body ?? {};
  const clientName = str(b.clientName, 200);
  if (!clientName || !isDate(b.incidentDate)) { res.status(400).json({ error: "Enter the client name and the date." }); return; }
  if (isExcluded(clientName)) { res.status(400).json({ error: "This client is excluded from this log." }); return; }
  const category = CATEGORIES.includes(b.category) ? b.category : "Health Concern";
  const severity = SEVERITIES.includes(b.severity) ? b.severity : "Monitoring";
  const status = STATUSES.includes(b.status) ? b.status : "Open";
  const reg18 = REG18.includes(b.cqcReg18Notifiable) ? b.cqcReg18Notifiable : "pending";
  const [row] = await db.insert(incidentsLogTable).values({
    clientName, incidentDate: b.incidentDate, category, severity, status,
    summary: str(b.summary), actionsTaken: str(b.actionsTaken),
    cqcReg18Notifiable: reg18, cqcReg18Rationale: str(b.cqcReg18Rationale, 2000),
    cqcNotifiedDate: isDate(b.cqcNotifiedDate) ? b.cqcNotifiedDate : null,
    createdBy: actorName(req.user),
  }).returning();
  res.status(201).json(incidentOut(row));
});

router.patch("/incidents/:id", async (req, res): Promise<void> => {
  await ensureTables();
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) { res.status(400).json({ error: "Invalid record." }); return; }
  const [existing] = await db.select().from(incidentsLogTable).where(eq(incidentsLogTable.id, id));
  if (!existing || isExcluded(existing.clientName)) { res.status(404).json({ error: "Record not found." }); return; }
  const b = req.body ?? {};
  const set: Partial<typeof incidentsLogTable.$inferInsert> = { updatedAt: new Date() };
  if (b.clientName !== undefined) { const n = str(b.clientName, 200); if (!n || isExcluded(n)) { res.status(400).json({ error: "Invalid client name." }); return; } set.clientName = n; }
  if (b.incidentDate !== undefined) { if (!isDate(b.incidentDate)) { res.status(400).json({ error: "Invalid date." }); return; } set.incidentDate = b.incidentDate; }
  if (b.category !== undefined) { if (!CATEGORIES.includes(b.category)) { res.status(400).json({ error: "Invalid category." }); return; } set.category = b.category; }
  if (b.severity !== undefined) { if (!SEVERITIES.includes(b.severity)) { res.status(400).json({ error: "Invalid severity." }); return; } set.severity = b.severity; }
  if (b.status !== undefined) { if (!STATUSES.includes(b.status)) { res.status(400).json({ error: "Invalid status." }); return; } set.status = b.status; }
  if (b.cqcReg18Notifiable !== undefined) { if (!REG18.includes(b.cqcReg18Notifiable)) { res.status(400).json({ error: "Invalid Regulation 18 value." }); return; } set.cqcReg18Notifiable = b.cqcReg18Notifiable; }
  if (b.summary !== undefined) set.summary = str(b.summary);
  if (b.actionsTaken !== undefined) set.actionsTaken = str(b.actionsTaken);
  if (b.cqcReg18Rationale !== undefined) set.cqcReg18Rationale = str(b.cqcReg18Rationale, 2000);
  if (b.cqcNotifiedDate !== undefined) set.cqcNotifiedDate = isDate(b.cqcNotifiedDate) ? b.cqcNotifiedDate : null;
  const [row] = await db.update(incidentsLogTable).set(set).where(eq(incidentsLogTable.id, id)).returning();
  res.json(incidentOut(row));
});

// ---------------- Expiry radar (read-only) ----------------
const RADAR_GROUPS: { key: string; label: string; categories: string[] }[] = [
  { key: "rtw", label: "Passport / Right to Work", categories: ["identity", "right_to_work"] },
  { key: "dbs", label: "DBS", categories: ["dbs"] },
  { key: "vehicle", label: "Driving licence / Insurance / MOT", categories: ["vehicle_details", "vehicle_insurance", "vehicle_mot"] },
  { key: "training", label: "Training / Competency", categories: ["training", "competency"] },
];
const CATEGORY_LABEL: Record<string, string> = {
  identity: "Passport / ID", right_to_work: "Right to Work", dbs: "DBS", vehicle_details: "Driving licence",
  vehicle_insurance: "Car insurance", vehicle_mot: "MOT", training: "Training", competency: "Competency",
};

function londonToday(): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/London", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
}
function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(to + "T00:00:00Z") - Date.parse(from + "T00:00:00Z")) / 86400000);
}

async function buildRadar() {
  const today = londonToday();
  const people = await db.select({ id: personnelTable.id, name: personnelTable.name, stage: personnelTable.stage, userId: personnelTable.userId })
    .from(personnelTable).orderBy(asc(personnelTable.name));
  const items = await db.select({
    id: personnelItemsTable.id, personId: personnelItemsTable.personId, title: personnelItemsTable.title,
    category: personnelItemsTable.category, status: personnelItemsTable.status, expiryDate: personnelItemsTable.expiryDate,
  }).from(personnelItemsTable).where(eq(personnelItemsTable.archived, false));
  const users = await db.select({ id: usersTable.id, archivedAt: usersTable.archivedAt, staffCode: usersTable.staffCode }).from(usersTable);
  const userById = new Map(users.map((u) => [u.id, u]));
  const rows: {
    itemId: number; personId: number; staffName: string; staffCode: string | null; group: string; groupLabel: string;
    category: string; categoryLabel: string; title: string; expiryDate: string | null; daysLeft: number | null; band: string;
  }[] = [];
  for (const p of people) {
    const u = p.userId ? userById.get(p.userId) : undefined;
    if (u?.archivedAt) continue;
    if (/left|withdrawn|rejected|declined/i.test(p.stage)) continue;
    for (const it of items.filter((i) => i.personId === p.id)) {
      const g = RADAR_GROUPS.find((g) => g.categories.includes(it.category));
      if (!g) continue;
      let band = "missing";
      let daysLeft: number | null = null;
      if (it.expiryDate) {
        daysLeft = daysBetween(today, it.expiryDate);
        band = daysLeft < 0 ? "expired" : daysLeft <= 30 ? "d30" : daysLeft <= 60 ? "d60" : "ok";
      }
      rows.push({
        itemId: it.id, personId: p.id, staffName: p.name, staffCode: u?.staffCode ?? null, group: g.key, groupLabel: g.label,
        category: it.category, categoryLabel: CATEGORY_LABEL[it.category] ?? it.category, title: it.title,
        expiryDate: it.expiryDate, daysLeft, band,
      });
    }
  }
  const counts = { expired: 0, d30: 0, d60: 0, missing: 0, ok: 0 } as Record<string, number>;
  for (const r of rows) counts[r.band]++;
  return { today, counts, rows };
}

router.get("/staff/expiry-radar", async (_req, res): Promise<void> => {
  res.setHeader("Cache-Control", "no-store");
  res.json(await buildRadar());
});

// ---------------- Evidence binder (read-only) ----------------
async function incidentsSummary() {
  await ensureTables();
  const rows = (await db.select().from(incidentsLogTable)).filter((r) => !isExcluded(r.clientName));
  return {
    total: rows.length,
    open: rows.filter((r) => r.status === "Open").length,
    monitoring: rows.filter((r) => r.status === "Monitoring").length,
    closed: rows.filter((r) => r.status === "Closed").length,
    reg18Pending: rows.filter((r) => r.cqcReg18Notifiable === "pending").length,
    reg18Yes: rows.filter((r) => r.cqcReg18Notifiable === "yes").length,
    reg18No: rows.filter((r) => r.cqcReg18Notifiable === "no").length,
  };
}

router.get("/evidence-binder", async (_req, res): Promise<void> => {
  const [domains, kloes, evidence, actions, audits, auditActions] = await Promise.all([
    db.select().from(domainsTable).orderBy(asc(domainsTable.id)),
    db.select().from(kloesTable).orderBy(asc(kloesTable.id)),
    db.select({ id: evidenceTable.id, kloeId: evidenceTable.kloeId, title: evidenceTable.title, evidenceType: evidenceTable.evidenceType, createdAt: evidenceTable.createdAt }).from(evidenceTable),
    db.select().from(actionsTable),
    db.select().from(monthlyAuditsTable),
    db.select().from(monthlyAuditActionsTable),
  ]);
  const evidenceByKloe = new Map<number, typeof evidence>();
  for (const e of evidence) evidenceByKloe.set(e.kloeId, [...(evidenceByKloe.get(e.kloeId) ?? []), e]);
  const domainOut = domains.map((d) => {
    const ks = kloes.filter((k) => k.domainId === d.id);
    return {
      id: d.id, name: d.name, rating: d.rating,
      kloeCount: ks.length,
      evidenceCount: ks.reduce((n, k) => n + (evidenceByKloe.get(k.id)?.length ?? 0), 0),
      openActions: actions.filter((a) => ks.some((k) => k.id === a.kloeId) && a.status !== "Completed").length,
      kloes: ks.map((k) => ({
        id: k.id, code: k.code, question: k.question, rating: k.rating,
        evidence: (evidenceByKloe.get(k.id) ?? []).slice(0, 12).map((e) => ({ id: e.id, title: e.title, evidenceType: e.evidenceType })),
        evidenceCount: (evidenceByKloe.get(k.id) ?? []).length,
      })),
    };
  });
  const visibleAudits = audits.filter((a) => !isExcluded(a.clientName));
  const radar = await buildRadar();
  res.setHeader("Cache-Control", "no-store");
  res.json({
    generatedAt: new Date().toISOString(),
    domains: domainOut,
    monthlyAudits: {
      total: visibleAudits.length,
      signedOff: visibleAudits.filter((a) => a.status === "completed" || a.signedOffAt).length,
      openAuditActions: auditActions.filter((a) => a.completed !== "true").length,
    },
    incidents: await incidentsSummary(),
    staffCompliance: radar.counts,
  });
});

// ---------------- Action tracker (read-only aggregation + Paper MAR checklist) ----------------
router.get("/action-tracker", async (_req, res): Promise<void> => {
  await ensureTables();
  const [audits, auditActions, planActions, mar] = await Promise.all([
    db.select().from(monthlyAuditsTable),
    db.select().from(monthlyAuditActionsTable),
    db.select().from(actionsTable),
    db.select().from(paperMarChecksTable).orderBy(desc(paperMarChecksTable.month), asc(paperMarChecksTable.clientName)),
  ]);
  const today = londonToday();
  const auditById = new Map(audits.map((a) => [a.id, a]));
  const open = auditActions
    .filter((a) => a.completed !== "true")
    .map((a) => {
      const au = auditById.get(a.auditId);
      return {
        id: a.id, auditId: a.auditId, title: a.title, owner: a.owner, deadline: a.deadline, notes: a.notes,
        clientName: au?.clientName ?? "", month: au?.month ?? "",
        auditSignedOff: !!au && (au.status === "completed" || !!au.signedOffAt),
        overdue: !!a.deadline && a.deadline < today,
      };
    })
    .filter((a) => !isExcluded(a.clientName))
    .sort((a, b) => (a.deadline ?? "").localeCompare(b.deadline ?? ""));
  const blocking = audits
    .filter((a) => !isExcluded(a.clientName) && !(a.status === "completed" || a.signedOffAt))
    .map((a) => ({
      id: a.id, clientName: a.clientName, month: a.month, status: a.status,
      openActions: auditActions.filter((x) => x.auditId === a.id && x.completed !== "true").length,
    }))
    .filter((a) => a.openActions > 0)
    .sort((a, b) => b.openActions - a.openActions);
  res.setHeader("Cache-Control", "no-store");
  res.json({
    today,
    openAuditActions: open,
    unsignedAuditsWithOpenActions: blocking,
    unsignedAudits: audits.filter((a) => !isExcluded(a.clientName) && !(a.status === "completed" || a.signedOffAt)).length,
    actionPlan: planActions.filter((a) => a.status !== "Completed").map((a) => ({
      id: a.id, title: a.title, priority: a.priority, status: a.status, assignee: a.assignee, dueDate: a.dueDate,
      overdue: !!a.dueDate && a.dueDate < today,
    })),
    paperMarChecks: mar.filter((m) => !isExcluded(m.clientName)).map((m) => ({ ...m, checkedAt: m.checkedAt?.toISOString() ?? null, updatedAt: m.updatedAt.toISOString() })),
  });
});

router.post("/paper-mar-checks", async (req, res): Promise<void> => {
  await ensureTables();
  const b = req.body ?? {};
  const clientName = str(b.clientName, 200);
  const month = str(b.month, 7);
  if (!clientName || !/^\d{4}-\d{2}$/.test(month)) { res.status(400).json({ error: "Enter the client name and month." }); return; }
  if (isExcluded(clientName)) { res.status(400).json({ error: "This client is excluded." }); return; }
  const values = {
    clientName, month,
    paperMarReceived: b.paperMarReceived === true,
    reconciledWithEmar: b.reconciledWithEmar === true,
    discrepancies: str(b.discrepancies, 2000),
  };
  const done = values.paperMarReceived && values.reconciledWithEmar;
  const [row] = await db.insert(paperMarChecksTable)
    .values({ ...values, checkedBy: done ? actorName(req.user) : "", checkedAt: done ? new Date() : null })
    .onConflictDoUpdate({
      target: [paperMarChecksTable.clientName, paperMarChecksTable.month],
      set: { ...values, checkedBy: done ? actorName(req.user) : "", checkedAt: done ? new Date() : null, updatedAt: new Date() },
    }).returning();
  res.json({ ...row, checkedAt: row.checkedAt?.toISOString() ?? null, updatedAt: row.updatedAt.toISOString() });
});

export default router;
