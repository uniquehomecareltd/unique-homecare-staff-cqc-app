import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test, { mock } from "node:test";
import express from "express";
import { sql } from "drizzle-orm";
import { db, usersTable, healthRoundsTable, healthFormsTable } from "@workspace/db";
import router from "./index";

// Synthetic recipients only; the provider is mocked so no real email is sent.
test("manager-approved portal emails: preview, privacy, dev recipient guard, idempotent retries and real outcomes", async () => {
  delete process.env.REPLIT_DEPLOYMENT;
  await db.transaction(async tx => {
    for (const name of ["users", "staff_invites", "staff_health_rounds", "staff_health_forms", "personnel", "personnel_references",
      "personnel_items", "personnel_documents", "personnel_commands", "personnel_form_versions", "portal_email_deliveries"])
      await tx.execute(sql.raw(`CREATE TEMP TABLE "${name}" (LIKE public."${name}" INCLUDING ALL) ON COMMIT DROP`));
    await tx.execute(sql`SET LOCAL search_path TO pg_temp`);
    for (const name of ["staff_health_rounds", "staff_health_forms", "personnel", "personnel_references", "personnel_items"]) {
      await tx.execute(sql.raw(`CREATE TEMP SEQUENCE "${name}_mail_seq" START 2000`));
      await tx.execute(sql.raw(`ALTER TABLE "${name}" ALTER COLUMN id SET DEFAULT nextval('${name}_mail_seq')`));
    }
    await tx.insert(usersTable).values([
      { id: "mail-manager", role: "admin", staffCode: "MAIL-M", firstName: "Synthetic", lastName: "Manager", forcePasswordChange: "false" },
      { id: "mail-staff", role: "staff", staffCode: "MAIL-S", firstName: "Synthetic", lastName: "Carer", email: "delivered@resend.dev", forcePasswordChange: "false" },
      { id: "mail-real", role: "staff", staffCode: "MAIL-R", firstName: "Real", lastName: "Looking", email: "someone@portal-test.example", forcePasswordChange: "false" },
    ]);
    const [round] = await tx.insert(healthRoundsTable).values({ requestId: randomUUID(), createdBy: "mail-manager", title: "Synthetic support check", dueDate: "2026-12-31" }).returning();
    const [form, realForm] = await tx.insert(healthFormsTable).values([
      { roundId: round.id, userId: "mail-staff", answers: [{ questionKey: "support", response: "yes", notes: "HEALTH-CANARY" }] },
      { roundId: round.id, userId: "mail-real" }]).returning();

    const transactionMock = mock.method(db, "transaction", async (work: (c: typeof tx) => Promise<unknown>) => tx.transaction(work));
    const calls: { headers: Record<string, string>; body: any }[] = [];
    let nextStatus: number[] = [];
    process.env.RESEND_API_KEY = "test-resend-key";
    process.env.SESSION_SECRET = process.env.SESSION_SECRET || "test-session-secret";
    const provider = mock.method(globalThis, "fetch", async (...args: unknown[]) => {
      const init = args[1] as { headers: Record<string, string>; body: string };
      calls.push({ headers: init.headers, body: JSON.parse(init.body) });
      const status = nextStatus.shift() ?? 200;
      return new Response(JSON.stringify(status === 200 ? { id: `msg_${calls.length}` } : { name: "validation_error", message: "Synthetic refusal" }), { status });
    });
    const app = express();
    app.use(express.json());
    app.use((req, _res, next) => {
      const id = req.get("x-test-user");
      req.user = id ? { id, role: id === "mail-manager" ? "admin" : "staff" } as Express.User : undefined;
      req.isAuthenticated = (() => !!req.user) as typeof req.isAuthenticated;
      next();
    });
    app.use(router);
    const server = app.listen(0, "127.0.0.1");
    await new Promise<void>(resolve => server.once("listening", resolve));
    const url = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
    async function call(method: string, path: string, body?: unknown, user: string | null = "mail-manager", token?: string) {
      const response = await fetch(url + path, { method, headers: { ...(user ? { "x-test-user": user } : {}),
        ...(token ? { "X-Portal-Token": token } : {}), ...(body === undefined ? {} : { "Content-Type": "application/json" }) },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
      const text = await response.text();
      return { status: response.status, body: (text.startsWith("{") ? JSON.parse(text) : text) as any };
    }
    const preview = (kind: string, targetId: number, user = "mail-manager") => call("POST", "/staff-portal/email/preview", { kind, targetId }, user);
    const send = (kind: string, targetId: number, previewDigest: string, requestId = randomUUID()) =>
      call("POST", "/staff-portal/email/send", { requestId, kind, targetId, previewDigest });
    try {
      assert.equal((await preview("health_reminder", form.id, "mail-staff")).status, 403);
      const hp = await preview("health_reminder", form.id);
      assert.equal(hp.status, 200);
      assert.equal(hp.body.canSend, true);
      assert.equal(hp.body.deliveryMode, "test_recipients_only");
      assert.ok(!JSON.stringify(hp.body).includes("HEALTH-CANARY"));
      assert.equal(calls.length, 0, "preview never sends");
      const blocked = await preview("health_reminder", realForm.id);
      assert.equal(blocked.body.canSend, false);
      assert.match(blocked.body.blockedReason, /@resend\.dev/);
      assert.equal((await send("health_reminder", realForm.id, blocked.body.previewDigest)).status, 409);
      assert.equal(calls.length, 0, "real-looking recipients are never contacted in development");
      assert.equal((await send("health_reminder", form.id, "0".repeat(64))).status, 409, "stale preview cannot be sent");

      const rid = randomUUID();
      const sent = await send("health_reminder", form.id, hp.body.previewDigest, rid);
      assert.equal(sent.status, 200); assert.equal(sent.body.status, "sent"); assert.equal(sent.body.providerMessageId, "msg_1");
      assert.ok(!JSON.stringify(calls[0].body).includes("HEALTH-CANARY"));
      assert.deepEqual(calls[0].body.to, ["delivered@resend.dev"]);
      assert.equal(calls[0].headers["Idempotency-Key"], `portal-email/${rid}`);
      assert.equal((await send("health_reminder", form.id, hp.body.previewDigest, rid)).body.status, "sent");
      assert.equal(calls.length, 1, "retrying the same request does not send twice");
      const reopened = await preview("health_reminder", form.id);
      assert.equal(reopened.status, 200, "preview reopens after a successful send");
      assert.equal(reopened.body.canSend, false); assert.equal(reopened.body.deliveries[0].status, "sent");
      const again = await send("health_reminder", form.id, hp.body.previewDigest);
      assert.equal(again.status, 409); assert.match(again.body.error, /24 hours/);
      assert.equal(calls.length, 1);

      // Applicant invitation: provider failure, then safe retry with the identical message.
      const invite = await call("POST", "/staff-portal/hr", { requestId: randomUUID(), action: "invite", name: "Synthetic Applicant", email: "delivered+applicant@resend.dev", roleApplied: "Care worker" });
      const oldToken = new URL(invite.body.shareUrl).hash.slice(1);
      const applicant = invite.body.workspace.people.find((p: any) => p.email === "delivered+applicant@resend.dev");
      const ip = await preview("applicant_invite", applicant.id);
      assert.equal(ip.body.replacesLink, true);
      assert.match(ip.body.text, /Private link created when you send/);
      nextStatus = [500];
      const inviteId = randomUUID();
      const failed = await send("applicant_invite", applicant.id, ip.body.previewDigest, inviteId);
      assert.equal(failed.body.status, "retry_needed"); assert.equal(failed.body.canRetry, true);
      const uncertain = await preview("applicant_invite", applicant.id);
      assert.equal(uncertain.status, 200, "preview reopens after an uncertain send");
      assert.equal(uncertain.body.deliveries[0].id, inviteId); assert.equal(uncertain.body.deliveries[0].canRetry, true);
      const retried = await send("applicant_invite", applicant.id, uncertain.body.deliveries[0].previewDigest, inviteId);
      assert.equal(retried.body.status, "sent"); assert.equal(retried.body.attempts, 2);
      assert.equal(calls.length, 3);
      assert.deepEqual(calls[2].body, calls[1].body, "retry resends the identical message");
      assert.equal(calls[2].headers["Idempotency-Key"], calls[1].headers["Idempotency-Key"]);
      const emailedToken = calls[2].body.text.match(/#([a-f0-9]{64})/)[1];
      assert.equal((await call("GET", "/recruitment-access/application", undefined, null, emailedToken)).status, 200);
      assert.equal((await call("GET", "/recruitment-access/application", undefined, null, oldToken)).status, 401, "previous link replaced");
      const stored = await tx.execute(sql`SELECT message_text FROM portal_email_deliveries`);
      assert.ok(!JSON.stringify(stored.rows).includes(emailedToken), "link tokens are never stored");

      // Referee request: definitive refusal is reported and never retried with the same request.
      const refCreated = await call("POST", "/staff-portal/hr", { requestId: randomUUID(), action: "create_reference", personId: applicant.id, name: "Synthetic Referee", email: "bounced@resend.dev", relationship: "Line manager" });
      const ref = refCreated.body.workspace.references[0];
      const rp = await preview("referee_request", ref.id);
      nextStatus = [422];
      const refId = randomUUID();
      const refused = await send("referee_request", ref.id, rp.body.previewDigest, refId);
      assert.equal(refused.body.status, "rejected"); assert.match(refused.body.detail, /Synthetic refusal/);
      assert.equal((await send("referee_request", ref.id, rp.body.previewDigest, refId)).body.status, "rejected");
      assert.equal(calls.length, 4);
      const afterRefusal = await preview("referee_request", ref.id);
      assert.equal(afterRefusal.status, 200, "preview reopens after a refusal");
      assert.equal(afterRefusal.body.canSend, true); assert.equal(afterRefusal.body.deliveries[0].status, "rejected");

      // Interrupted send (left in sending state) becomes retryable and recovers with the same id.
      const pp0 = await preview("health_reminder", realForm.id);
      await tx.update(usersTable).set({ email: "delivered+real@resend.dev" }).where(sql`id = 'mail-real'`);
      const fresh = await preview("health_reminder", realForm.id);
      assert.notEqual(fresh.body.previewDigest, pp0.body.previewDigest);
      const stuckId = randomUUID();
      await tx.execute(sql`INSERT INTO portal_email_deliveries (id, actor_id, kind, target_id, recipient_name, recipient_email, subject, message_text, preview_digest, status, created_at, updated_at)
        VALUES (${stuckId}, 'mail-manager', 'health_reminder', ${realForm.id}, 'Real Looking', 'delivered+real@resend.dev', 'Synthetic', 'Synthetic body', ${fresh.body.previewDigest}, 'sending', now() - interval '10 minutes', now() - interval '10 minutes')`);
      const interrupted = await preview("health_reminder", realForm.id);
      assert.equal(interrupted.status, 200);
      assert.equal(interrupted.body.canSend, false);
      assert.equal(interrupted.body.deliveries[0].status, "retry_needed"); assert.equal(interrupted.body.deliveries[0].canRetry, true);
      const recovered = await send("health_reminder", realForm.id, interrupted.body.deliveries[0].previewDigest, stuckId);
      assert.equal(recovered.body.status, "sent"); assert.equal(recovered.body.attempts, 2);
      assert.equal(calls.at(-1)!.headers["Idempotency-Key"], `portal-email/${stuckId}`);
      assert.equal((await preview("health_reminder", realForm.id)).body.deliveries[0].status, "sent");

      // Paperwork reminders list outstanding titles only.
      await call("GET", "/staff-portal/hr");
      const people = (await call("GET", "/staff-portal/hr")).body.people;
      const carer = people.find((p: any) => p.userId === "mail-staff");
      const pp = await preview("paperwork_reminder", carer.id);
      assert.equal(pp.body.canSend, true);
      assert.match(pp.body.text, /staff-portal\/hr/);
      assert.equal((await preview("paperwork_reminder", applicant.id)).body.canSend, false);
    } finally {
      provider.mock.restore();
      transactionMock.mock.restore();
      await new Promise<void>(resolve => server.close(() => resolve()));
    }
    throw new RollbackSignal();
  }).catch(e => { if (!(e instanceof RollbackSignal)) throw e; });
});
class RollbackSignal extends Error {}
