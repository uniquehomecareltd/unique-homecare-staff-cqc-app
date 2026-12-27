import { mock } from "node:test";
import { eq, sql } from "drizzle-orm";
import { db, serviceReviewsTable, usersTable } from "@workspace/db";
import { migrateServiceReviews } from "../lib/serviceReviewMigration";
import { close, listen, request } from "./authenticated-request";
import type { GeneratedTypes } from "@workspace/api-zod";

type Transaction = Parameters<Parameters<typeof db.transaction>[0]>[0];
const tables = ["users", "service_reviews", "kloes", "kloe_questions", "questionnaires",
  "questionnaire_answers", "questionnaire_evidence_files", "evidence", "actions", "improvements",
  "documents", "client_source_documents", "feedback_records", "monthly_audits", "monthly_audit_checks",
  "visit_spot_checks", "family_surveys", "responsive_care", "care_client_plans", "domains", "audits",
  "audit_findings", "feedback_actions", "monthly_audit_actions", "visit_spot_check_actions",
  "staff_surveys", "staff_survey_answers", "care_clients", "clients", "client_profile_shares",
  "manager_data_reviews"];

// Routes run against connection-local copies, never the singleton real review
// or customer evidence. Existing rows, sequences and live consent are untouched.
export async function serviceFixture(work: (ctx: {
  tx: Transaction;
  call: (method?: string, path?: string, body?: unknown) => Promise<GeneratedTypes.ServiceReview>;
  rawCall: (method?: string, path?: string, body?: unknown, userId?: string) => ReturnType<typeof request>;
}) => Promise<void>) {
  await db.transaction(async tx => {
    for (const table of tables) {
      if (table === "service_reviews") continue;
      await tx.execute(sql.raw(`CREATE TEMP TABLE "${table}" (LIKE public."${table}" INCLUDING DEFAULTS) ON COMMIT DROP`));
    }
    await tx.execute(sql`SET LOCAL search_path TO pg_temp`);
    await migrateServiceReviews(tx);
    await tx.insert(usersTable).values({ id: "synthetic-service-manager", role: "admin" });
    // All requests share the connection-local tables. PostgreSQL row locks do
    // not block their own transaction, so serialize nested route transactions
    // to retain the real row-lock admission semantics in concurrent tests.
    let transactionQueue = Promise.resolve();
    const mocks = [
      mock.method(db, "select", tx.select.bind(tx)),
      mock.method(db, "update", tx.update.bind(tx)),
      mock.method(db, "insert", tx.insert.bind(tx)),
      mock.method(db, "delete", tx.delete.bind(tx)),
      mock.method(db, "transaction", (async (fn: (t: Transaction) => Promise<unknown>) => {
        const result = transactionQueue.then(() => fn(tx));
        transactionQueue = result.then(() => undefined, () => undefined);
        return result;
      }) as typeof db.transaction),
    ];
    const server = await listen();
    const rawCall = (method = "GET", path = "", body?: unknown, userId = "synthetic-service-manager") =>
      request(server, method, `/service-review${path}`, "admin", body, userId);
    try {
      await work({ tx, rawCall, call: async (method = "GET", path = "", body) => {
        if (method === "POST" && path === "/retry" && body === undefined) {
          const [review] = await tx.select().from(serviceReviewsTable).where(eq(serviceReviewsTable.id, 1));
          body = { version: review?.version ?? 0 };
        }
        const response = await rawCall(method, path, body);
        if (response.status !== 200) throw new Error(`HTTP ${response.status}: ${JSON.stringify(response.body)}`);
        return response.body as GeneratedTypes.ServiceReview;
      } });
    } finally {
      await close(server);
      mocks.reverse().forEach(m => m.mock.restore());
      await tx.execute(sql`DROP TABLE service_reviews`);
    }
  });
}