import assert from "node:assert/strict";
import test, { mock } from "node:test";
import express from "express";
import { sql } from "drizzle-orm";
import { db, usersTable, sessionsTable, clientsTable, clientAssignmentsTable, clientFormLinksTable } from "@workspace/db";
import formsRouter from "./client-forms";
import publicRouter from "./client-form-public";
import { authMiddleware } from "../middlewares/authMiddleware";

test("one shared link covers chosen forms; each is sent back once for manager review; links can be cancelled", async () => {
  await db.transaction(async tx => {
    for (const table of ["users", "sessions", "care_clients", "care_client_assignments", "care_client_forms", "care_client_form_links"]) {
      await tx.execute(sql.raw(`CREATE TEMP TABLE "${table}" (LIKE public."${table}" INCLUDING ALL) ON COMMIT DROP`));
    }
    await tx.execute(sql`SET LOCAL search_path TO pg_temp`);
    await tx.insert(usersTable).values([
      { id: "fl-manager", role: "admin", staffCode: "FL-M", firstName: "Synthetic", lastName: "Manager", forcePasswordChange: "false" },
      { id: "fl-carer", role: "staff", staffCode: "FL-C", forcePasswordChange: "false" },
    ]);
    const future = new Date(Date.now() + 600_000);
    await tx.insert(sessionsTable).values(["manager", "carer"].map(r => ({ sid: r, expire: future,
      sess: { user: { id: `fl-${r}`, role: r === "manager" ? "admin" : "staff" } } })));
    const [client] = await tx.insert(clientsTable).values({ reference: "SYN-L", name: "Synthetic Linked Client" }).returning();
    const [other] = await tx.insert(clientsTable).values({ reference: "SYN-O", name: "Synthetic Other Client" }).returning();
    await tx.insert(clientAssignmentsTable).values({ clientId: client.id, staffId: "fl-carer" });
    const mocks = [
      mock.method(db, "select", tx.select.bind(tx)), mock.method(db, "insert", tx.insert.bind(tx)),
      mock.method(db, "update", tx.update.bind(tx)),
      mock.method(db, "transaction", async (work: (c: typeof tx) => Promise<unknown>) => tx.transaction(work)),
    ];
    const app = express();
    app.use(express.json(), authMiddleware, publicRouter, formsRouter);
    const server = app.listen(0, "127.0.0.1");
    await new Promise<void>(resolve => server.once("listening", resolve));
    const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
    async function call(method: string, path: string, sid: string | null, body?: unknown) {
      const r = await fetch(base + path, { method, headers: { ...(sid ? { Authorization: `Bearer ${sid}` } : {}), "Content-Type": "application/json" },
        ...(body ? { body: JSON.stringify(body) } : {}) });
      return { status: r.status, body: await r.json() as any };
    }
    const L = `/clients/${client.id}/form-links`;
    const make = (body: any, sid = "manager") => call("POST", L, sid, { recipientName: "Synthetic Relative", expiresInDays: 14, formKeys: ["consent", "about_me"], ...body });
    try {
      assert.equal((await make({}, "carer")).status, 403);
      assert.equal((await make({ recipientName: " " })).status, 400);
      assert.equal((await make({ expiresInDays: 90 })).status, 400);
      assert.equal((await make({ formKeys: [] })).status, 400);
      assert.equal((await make({ formKeys: ["nope"] })).status, 404);
      const created = await make({});
      assert.equal(created.status, 201); assert.equal(created.body.state, "active");
      assert.deepEqual(created.body.forms.map((f: any) => f.key), ["consent", "about_me"]);
      const token = created.body.token as string;
      const listed = await call("GET", L, "manager");
      assert.equal(listed.body.length, 1); assert.equal(listed.body[0].token, undefined);
      const [stored] = await tx.select().from(clientFormLinksTable);
      assert.notEqual(stored.tokenHash, token);

      assert.equal((await call("GET", `/shared-client-forms/${"x".repeat(43)}`, null)).status, 404);
      const pack = await call("GET", `/shared-client-forms/${token}`, null);
      assert.equal(pack.status, 200); assert.equal(pack.body.clientName, "Synthetic Linked Client");
      assert.deepEqual(pack.body.forms.map((f: any) => f.key), ["consent", "about_me"]);
      // Forms outside the link stay closed.
      assert.equal((await call("GET", `/shared-client-forms/${token}/service_agreement`, null)).status, 404);
      const opened = await call("GET", `/shared-client-forms/${token}/consent`, null);
      assert.equal(opened.status, 200); assert.equal(opened.body.template.key, "consent"); assert.equal(opened.body.submitted, false);

      const submit = (key: string, body: any) => call("POST", `/shared-client-forms/${token}/${key}`, null, { revision: 0, templateVersion: 1, submittedByName: "Synthetic Relative", ...body });
      assert.equal((await submit("service_agreement", { answers: {} })).status, 404);
      assert.equal((await submit("consent", { answers: { bogus: "x" } })).status, 400);
      assert.equal((await submit("consent", { revision: 3, answers: {} })).status, 409);
      const sent = await submit("consent", { answers: { clientName: "Synthetic Linked Client", clientSignature: "Synthetic Relative" } });
      assert.equal(sent.status, 200); assert.equal(sent.body.submitted, true);
      assert.equal((await submit("consent", { revision: 1, answers: {} })).status, 409);
      const partial = (await call("GET", L, "manager")).body[0];
      assert.equal(partial.state, "active");
      assert.equal(partial.forms.find((f: any) => f.key === "consent").submittedByName, "Synthetic Relative");

      // The submission returns to managers as a draft; carers never see it.
      const form = await call("GET", `/clients/${client.id}/forms/consent`, "manager");
      assert.equal(form.body.status, "draft"); assert.equal(form.body.answers.clientSignature, "Synthetic Relative");
      assert.ok(form.body.history.some((h: any) => h.action === "submitted_via_link"));
      assert.equal((await call("GET", `/clients/${client.id}/forms/consent`, "carer")).status, 404);
      assert.equal((await submit("about_me", { answers: { name: "Synthetic" } })).status, 200);
      assert.equal((await call("GET", L, "manager")).body[0].state, "submitted");

      // Cancelled links stop working; links cannot be cancelled through another client.
      const second = await make({ expiresInDays: 1, formKeys: ["consent"] });
      assert.equal((await call("DELETE", `/clients/${other.id}/form-links/${second.body.id}`, "manager")).status, 404);
      const cancelled = await call("DELETE", `${L}/${second.body.id}`, "manager");
      assert.equal(cancelled.body.state, "cancelled");
      assert.equal((await call("GET", `/shared-client-forms/${second.body.token}`, null)).status, 404);
      assert.equal((await call("GET", `/shared-client-forms/${second.body.token}/consent`, null)).status, 404);

      // Expired links stop working.
      const third = await make({ expiresInDays: 1 });
      await tx.execute(sql`UPDATE care_client_form_links SET expires_at = now() - interval '1 minute' WHERE id = ${third.body.id}`);
      assert.equal((await call("GET", `/shared-client-forms/${third.body.token}`, null)).status, 404);
    } finally {
      await new Promise<void>((resolve, reject) => server.close(e => e ? reject(e) : resolve()));
      for (const m of mocks) m.mock.restore();
    }
  });
});
