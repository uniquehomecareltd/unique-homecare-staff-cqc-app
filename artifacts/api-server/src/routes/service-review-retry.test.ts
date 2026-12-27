import assert from "node:assert/strict";
import test, { mock } from "node:test";
import { eq } from "drizzle-orm";
import { evidenceTable, serviceReviewsTable, usersTable } from "@workspace/db";
import { openai } from "@workspace/integrations-openai-ai-server";
import { serviceFixture } from "../test/service-review-fixture";
import { SERVICE_CONSENT_VERSION } from "../lib/serviceReview";
import { SERVICE_MAX_ATTEMPTS, SERVICE_RETRY_COOLDOWN_MS } from "../lib/serviceReviewModel";

const enabled = { enabled: true, acknowledged: true, version: 0 };
const complete = { choices: [{ finish_reason: "stop", message: { content: '{"findings":[]}' } }] };
type ReviewRow = typeof serviceReviewsTable.$inferSelect;
const checkpoint = (row: ReviewRow) => ({
  fingerprint: row.fingerprint, cursor: row.cursor, intermediate: row.intermediate,
  synthesisNodes: row.synthesisNodes, synthesisPasses: row.synthesisPasses,
  findings: row.findings, included: row.included, completedAt: row.completedAt,
});
const pause = () => {
  let resolve!: () => void;
  const promise = new Promise<void>(r => { resolve = r; });
  return { promise, resolve };
};

test("evidence and final synthesis survive two outage windows apiece without replaying completed work", async () => {
  assert.equal(SERVICE_RETRY_COOLDOWN_MS, 10 * 60_000);
  assert.equal(SERVICE_MAX_ATTEMPTS, 3);
  await serviceFixture(async ({ tx, call, rawCall }) => {
    await tx.insert(evidenceTable).values({ id: 1, kloeId: 1, title: "Synthetic checkpoint",
      evidenceType: "Document", description: "x".repeat(40_000) });
    let fail = false;
    const prompts: string[] = [];
    const ai = mock.method(openai.chat.completions, "create", (async (args: any, options: any) => {
      assert.equal(options.maxRetries, 0);
      const text = args.messages[1].content as string;
      prompts.push(text);
      if (fail) throw new Error("Synthetic repeated provider outage");
      const payload = JSON.parse(text);
      const result = { findings: [{ type: "supported", summary: "Saved synthetic observation.",
        sourceRefs: payload.records ? [payload.records[0].ref] : ["evidence:1"], kloeQuestionId: null }] };
      return { choices: [{ finish_reason: "stop", message: { content: JSON.stringify(result) } }] };
    }) as unknown as typeof openai.chat.completions.create);
    try {
      let review = await call("PUT", "", enabled);
      assert.equal(review.evidenceCompleted, 1);
      assert.equal(review.retryAvailableAt, null);
      const firstPrompt = prompts[0];

      async function outageWindows() {
        const [saved] = await tx.select().from(serviceReviewsTable);
        const savedWork = checkpoint(saved);
        fail = true;
        const firstAttempt = prompts.length;
        review = await call();
        for (let window = 0; window < 2; window++) {
          for (let attempt = 1; attempt <= SERVICE_MAX_ATTEMPTS; attempt++) {
            if (window !== 0 || attempt !== 1) review = await call("POST", "/retry", { version: review.version });
            assert.equal(review.status, "failed");
            const [row] = await tx.select().from(serviceReviewsTable);
            assert.equal(row.stepAttempts, attempt);
            assert.deepEqual(checkpoint(row), savedWork, "a failing attempt never alters saved work");
            assert.equal(row.leaseToken, null);
            if (attempt < SERVICE_MAX_ATTEMPTS) {
              assert.equal(row.retryAvailableAt, null);
              assert.equal(review.retryAvailableAt, null);
            } else {
              assert.ok(row.retryAvailableAt instanceof Date);
              assert.equal(review.retryAvailableAt, row.retryAvailableAt.toISOString());
              assert.ok(row.retryAvailableAt.getTime() > Date.now());
              const before = prompts.length;
              assert.equal((await rawCall("POST", "/retry", { version: review.version })).status, 409);
              await call();
              assert.equal(prompts.length, before);
              await tx.update(serviceReviewsTable).set({ retryAvailableAt: new Date(0) })
                .where(eq(serviceReviewsTable.id, 1));
              review = await call();
              assert.equal(review.status, "failed");
              assert.equal(review.retryAvailableAt, new Date(0).toISOString());
              assert.equal(prompts.length, before, "GET does not replay failed work after cooldown");
              assert.equal((await tx.select().from(serviceReviewsTable))[0].stepAttempts, 3,
                "only an explicit retry resets the attempt window");
              assert.deepEqual(checkpoint((await tx.select().from(serviceReviewsTable))[0]), savedWork);
            }
          }
        }
        assert.equal(prompts.length - firstAttempt, 6, "two independent three-attempt windows");
        assert.equal(new Set(prompts.slice(firstAttempt)).size, 1, "only the unfinished step is retried");
        fail = false;
        review = await call("POST", "/retry", { version: review.version });
        const [recovered] = await tx.select().from(serviceReviewsTable);
        assert.equal(recovered.stepAttempts, 0);
        assert.equal(recovered.retryAvailableAt, null);
        assert.equal(review.retryAvailableAt, null);
      }

      await outageWindows();
      assert.equal(review.evidenceCompleted, 2);
      assert.equal(prompts.filter(text => text === firstPrompt).length, 1, "the saved first evidence pass is never replayed");
      const evidenceCalls = prompts.filter(text => JSON.parse(text).records).length;
      await outageWindows();
      assert.equal(review.status, "ready");
      assert.equal(review.current, true);
      assert.equal(review.findings[0].sourceRefs[0], "evidence:1");
      assert.equal(prompts.filter(text => JSON.parse(text).records).length, evidenceCalls,
        "synthesis recovery does not restart evidence extraction");
    } finally { ai.mock.restore(); }
  });
});

for (const slowFailure of [false, true]) {
  test(`same-version concurrent retries admit one provider call, including ${slowFailure ? "in-flight" : "immediate"} failure`, async () => {
    await serviceFixture(async ({ tx, call, rawCall }) => {
      let gate: ReturnType<typeof pause> | null = null;
      const entered = pause();
      let calls = 0;
      const ai = mock.method(openai.chat.completions, "create", (async () => {
        calls++;
        if (calls > 1) {
          entered.resolve();
          if (gate) await gate.promise;
        }
        throw new Error("Synthetic fast outage");
      }) as unknown as typeof openai.chat.completions.create);
      try {
        const failed = await call("PUT", "", enabled);
        assert.equal(failed.status, "failed");
        const version = failed.version;
        if (slowFailure) gate = pause();
        const first = rawCall("POST", "/retry", { version });
        if (slowFailure) await entered.promise;
        const second = rawCall("POST", "/retry", { version });
        if (slowFailure) {
          assert.equal((await second).status, 409);
          gate!.resolve();
        }
        const responses = await Promise.all([first, second]);
        assert.deepEqual(responses.map(r => r.status).sort(), [200, 409]);
        assert.equal(calls, 2, "duplicate retries cannot consume another attempt after fast failure");
        const [row] = await tx.select().from(serviceReviewsTable);
        assert.equal(row.stepAttempts, 2);
        assert.equal(row.status, "failed");
        assert.equal((await rawCall("POST", "/retry", { version })).status, 409, "old versions stay stale");
        assert.equal(calls, 2);
      } finally { gate?.resolve(); ai.mock.restore(); }
    });
  });
}

test("retry rejects missing, malformed and stale versions without touching checkpoints or admitting AI", async () => {
  await serviceFixture(async ({ tx, call, rawCall }) => {
    const ai = mock.method(openai.chat.completions, "create", (async () => {
      throw new Error("Synthetic outage");
    }) as unknown as typeof openai.chat.completions.create);
    try {
      const review = await call("PUT", "", enabled);
      const [saved] = await tx.select().from(serviceReviewsTable);
      for (const body of [undefined, {}, { version: -1 }, { version: 1.5 }, { version: String(review.version) },
        { version: review.version, unexpected: true }]) {
        assert.equal((await rawCall("POST", "/retry", body)).status, 400);
        assert.deepEqual((await tx.select().from(serviceReviewsTable))[0], saved);
      }
      assert.equal((await rawCall("POST", "/retry", { version: review.version - 1 })).status, 409);
      assert.deepEqual((await tx.select().from(serviceReviewsTable))[0], saved);
      assert.equal(ai.mock.callCount(), 1);
    } finally { ai.mock.restore(); }
  });
});

test("third admission reserves lease-plus-cooldown and confirmed failure moves cooldown to failure time", async () => {
  await serviceFixture(async ({ tx, call, rawCall }) => {
    let gate: ReturnType<typeof pause> | null = null;
    const entered = pause();
    let calls = 0;
    const ai = mock.method(openai.chat.completions, "create", (async () => {
      calls++;
      if (calls === 3) { entered.resolve(); await gate!.promise; }
      throw new Error("Synthetic provider outage");
    }) as unknown as typeof openai.chat.completions.create);
    try {
      let review = await call("PUT", "", enabled);
      review = await call("POST", "/retry", { version: review.version });
      gate = pause();
      const third = call("POST", "/retry", { version: review.version });
      await entered.promise;
      const [running] = await tx.select().from(serviceReviewsTable);
      assert.equal(running.status, "running");
      assert.equal(running.stepAttempts, 3);
      assert.ok(running.leaseUntil);
      assert.ok(running.retryAvailableAt);
      assert.equal(running.retryAvailableAt.getTime(), running.leaseUntil.getTime() + SERVICE_RETRY_COOLDOWN_MS);
      const polled = await call();
      assert.equal(polled.retryAvailableAt, running.retryAvailableAt.toISOString());
      assert.equal((await rawCall("POST", "/retry", { version: running.version })).status, 409);
      const releasedAt = Date.now();
      gate.resolve();
      review = await third;
      const finishedAt = Date.now();
      const [failed] = await tx.select().from(serviceReviewsTable);
      assert.equal(review.status, "failed");
      assert.ok(failed.retryAvailableAt);
      assert.ok(failed.retryAvailableAt.getTime() >= releasedAt + SERVICE_RETRY_COOLDOWN_MS);
      assert.ok(failed.retryAvailableAt.getTime() <= finishedAt + SERVICE_RETRY_COOLDOWN_MS);
      assert.equal(review.retryAvailableAt, failed.retryAvailableAt.toISOString());
      assert.equal(failed.leaseToken, null);
      assert.equal(failed.leaseUntil, null);
      assert.equal(calls, 3);
    } finally { gate?.resolve(); ai.mock.restore(); }
  });
});

test("expired third-attempt lease remains uncertain and GET never replays it, even when cooldown elapses", async () => {
  await serviceFixture(async ({ tx, call, rawCall }) => {
    await tx.insert(evidenceTable).values({ id: 1, kloeId: 1, title: "Synthetic saved pass",
      evidenceType: "Document", description: "x".repeat(40_000) });
    const ai = mock.method(openai.chat.completions, "create", (async () => complete) as unknown as typeof openai.chat.completions.create);
    try {
      await call("PUT", "", enabled);
      const [saved] = await tx.select().from(serviceReviewsTable);
      const expiredLease = new Date(Date.now() - 1_000);
      const reservedRetry = new Date(expiredLease.getTime() + SERVICE_RETRY_COOLDOWN_MS);
      await tx.update(serviceReviewsTable).set({ status: "running", stepAttempts: 3,
        leaseToken: "synthetic-expired-third-attempt", leaseUntil: expiredLease,
        retryAvailableAt: reservedRetry }).where(eq(serviceReviewsTable.id, 1));
      let review = await call();
      assert.equal(review.status, "failed");
      assert.match(review.error!, /unknown/i);
      assert.equal(review.retryAvailableAt, reservedRetry.toISOString());
      assert.deepEqual(checkpoint((await tx.select().from(serviceReviewsTable))[0]), checkpoint(saved));
      assert.equal((await rawCall("POST", "/retry", { version: review.version })).status, 409);
      assert.equal(ai.mock.callCount(), 1);
      await tx.update(serviceReviewsTable).set({ leaseUntil: new Date(0),
        retryAvailableAt: new Date(SERVICE_RETRY_COOLDOWN_MS) }).where(eq(serviceReviewsTable.id, 1));
      review = await call();
      assert.equal(review.status, "failed");
      assert.equal(ai.mock.callCount(), 1, "elapsed cooldown does not turn GET into retry");
      assert.equal((await tx.select().from(serviceReviewsTable))[0].stepAttempts, 3);
      review = await call("POST", "/retry", { version: review.version });
      assert.equal(review.evidenceCompleted, 2);
      assert.equal(ai.mock.callCount(), 2);
      const [resumed] = await tx.select().from(serviceReviewsTable);
      assert.equal(resumed.stepAttempts, 0);
      assert.equal(resumed.retryAvailableAt, null);
      assert.equal(resumed.leaseToken, null);
    } finally { ai.mock.restore(); }
  });
});

test("source change restarts evidence checkpoints rather than reusing old observations or old cooldown", async () => {
  await serviceFixture(async ({ tx, call }) => {
    await tx.insert(evidenceTable).values({ id: 1, kloeId: 1, title: "Synthetic source",
      evidenceType: "Document", description: "old " + "x".repeat(40_000) });
    let fail = false, summary = "Old observation.";
    const ai = mock.method(openai.chat.completions, "create", (async () => {
      if (fail) throw new Error("Synthetic outage");
      return { choices: [{ finish_reason: "stop", message: { content: JSON.stringify({ findings: [{
        type: "supported", summary, sourceRefs: ["evidence:1"], kloeQuestionId: null,
      }] }) } }] };
    }) as unknown as typeof openai.chat.completions.create);
    try {
      await call("PUT", "", enabled);
      const [saved] = await tx.select().from(serviceReviewsTable);
      fail = true;
      let review = await call();
      review = await call("POST", "/retry", { version: review.version });
      review = await call("POST", "/retry", { version: review.version });
      assert.ok(review.retryAvailableAt);
      await tx.update(evidenceTable).set({ description: "changed " + "z".repeat(40_000) })
        .where(eq(evidenceTable.id, 1));
      fail = false; summary = "New observation.";
      review = await call("POST", "/retry", { version: review.version });
      const [restarted] = await tx.select().from(serviceReviewsTable);
      assert.equal(review.evidenceCompleted, 1);
      assert.equal(restarted.cursor, 1);
      assert.notEqual(restarted.fingerprint, saved.fingerprint);
      assert.deepEqual(restarted.intermediate.map(f => f.summary), ["New observation."]);
      assert.equal(restarted.synthesisNodes, null);
      assert.equal(restarted.synthesisPasses, 0);
      assert.equal(restarted.stepAttempts, 0);
      assert.equal(restarted.retryAvailableAt, null);
      assert.equal(ai.mock.callCount(), 5);
    } finally { ai.mock.restore(); }
  });
});

test("elapsed cooldown cannot bypass current consent, requester authority or independent consent-owner authority", async () => {
  await serviceFixture(async ({ tx, call, rawCall }) => {
    await tx.insert(usersTable).values({ id: "synthetic-other-manager", role: "admin" });
    await tx.insert(evidenceTable).values({ id: 1, kloeId: 1, title: "Synthetic checkpoint",
      evidenceType: "Document", description: "x".repeat(40_000) });
    let fail = false;
    const ai = mock.method(openai.chat.completions, "create", (async () => {
      if (fail) throw new Error("Synthetic outage");
      return complete;
    }) as unknown as typeof openai.chat.completions.create);
    try {
      await call("PUT", "", enabled);
      fail = true;
      let review = await call();
      review = await call("POST", "/retry", { version: review.version });
      review = await call("POST", "/retry", { version: review.version });
      await tx.update(serviceReviewsTable).set({ retryAvailableAt: new Date(0) })
        .where(eq(serviceReviewsTable.id, 1));
      const [saved] = await tx.select().from(serviceReviewsTable);
      const retry = () => rawCall("POST", "/retry", { version: saved.version }, "synthetic-other-manager");
      await tx.update(usersTable).set({ role: "staff" }).where(eq(usersTable.id, "synthetic-other-manager"));
      assert.equal((await retry()).status, 403);
      await tx.update(usersTable).set({ role: "admin" }).where(eq(usersTable.id, "synthetic-other-manager"));
      await tx.update(usersTable).set({ role: "staff" }).where(eq(usersTable.id, "synthetic-service-manager"));
      assert.equal((await retry()).status, 409);
      await tx.update(usersTable).set({ role: "admin" }).where(eq(usersTable.id, "synthetic-service-manager"));
      for (const invalid of [
        { enabled: 0 }, { consentVersion: SERVICE_CONSENT_VERSION - 1 }, { acknowledgedBy: "synthetic-missing-owner" },
      ]) {
        await tx.update(serviceReviewsTable).set(invalid).where(eq(serviceReviewsTable.id, 1));
        assert.equal((await retry()).status, 409);
        const [denied] = await tx.select().from(serviceReviewsTable);
        assert.deepEqual(checkpoint(denied), checkpoint(saved));
        assert.equal(denied.version, saved.version);
        assert.equal(denied.stepAttempts, 3);
        assert.equal(denied.retryAvailableAt?.getTime(), 0);
        await tx.update(serviceReviewsTable).set({ enabled: saved.enabled, consentVersion: saved.consentVersion,
          acknowledgedBy: saved.acknowledgedBy }).where(eq(serviceReviewsTable.id, 1));
      }
      assert.deepEqual((await tx.select().from(serviceReviewsTable))[0], saved);
      assert.equal(ai.mock.callCount(), 4, "denied retry never invokes the provider");
      fail = false;
      assert.equal((await retry()).status, 200, "restored current authority can explicitly resume saved work");
      assert.equal((await tx.select().from(serviceReviewsTable))[0].cursor, 2);
      assert.equal(ai.mock.callCount(), 5);
    } finally { ai.mock.restore(); }
  });
});

for (const revokedActor of ["requester", "consent owner"] as const) {
  test(`revoking the independent ${revokedActor} during cooldown retry discards provider output`, async () => {
    await serviceFixture(async ({ tx, call, rawCall }) => {
      await tx.insert(usersTable).values({ id: "synthetic-other-manager", role: "admin" });
      await tx.insert(evidenceTable).values({ id: 1, kloeId: 1, title: "Synthetic checkpoint",
        evidenceType: "Document", description: "x".repeat(40_000) });
      let mode: "success" | "outage" | "revoke" = "success";
      const ai = mock.method(openai.chat.completions, "create", (async () => {
        if (mode === "outage") throw new Error("Synthetic outage");
        if (mode === "revoke") {
          await tx.update(usersTable).set({ role: "staff" }).where(eq(usersTable.id,
            revokedActor === "requester" ? "synthetic-other-manager" : "synthetic-service-manager"));
        }
        return complete;
      }) as unknown as typeof openai.chat.completions.create);
      try {
        await call("PUT", "", enabled);
        mode = "outage";
        let review = await call();
        review = await call("POST", "/retry", { version: review.version });
        review = await call("POST", "/retry", { version: review.version });
        await tx.update(serviceReviewsTable).set({ retryAvailableAt: new Date(0) })
          .where(eq(serviceReviewsTable.id, 1));
        const [saved] = await tx.select().from(serviceReviewsTable);
        mode = "revoke";
        const response = await rawCall("POST", "/retry", { version: saved.version }, "synthetic-other-manager");
        assert.equal(response.status, 200);
        const [failed] = await tx.select().from(serviceReviewsTable);
        assert.equal(failed.status, "failed");
        assert.match(failed.error!, /authority.*revoked/i);
        assert.deepEqual(checkpoint(failed), checkpoint(saved), "a successful provider response is not authorization to save it");
        assert.equal(failed.stepAttempts, 1, "elapsed cooldown starts a new attempt window");
        assert.equal(failed.retryAvailableAt, null);
        assert.equal((await rawCall("POST", "/retry", { version: failed.version }, "synthetic-other-manager")).status,
          revokedActor === "requester" ? 403 : 409);
        assert.equal(ai.mock.callCount(), 5, "revoked authority cannot retry again");
      } finally { ai.mock.restore(); }
    });
  });
}