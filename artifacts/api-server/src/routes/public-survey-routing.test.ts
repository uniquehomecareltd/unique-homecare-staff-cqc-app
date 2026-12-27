import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import test from "node:test";
import express from "express";
import { GetStaffSurveyByTokenResponse } from "@workspace/api-zod";
import { eq } from "drizzle-orm";
import { db, staffSurveysTable, staffSurveyAnswersTable, familySurveysTable } from "@workspace/db";
import router from "./index";

test("public survey links bypass unrelated manager guards without exposing private endpoints", async () => {
  const token = randomBytes(24).toString("hex");
  const [staff] = await db.insert(staffSurveysTable).values({
    token, staffName: "Synthetic routing fixture", surveyType: "supervision",
  }).returning();
  const [family] = await db.insert(familySurveysTable).values({
    token, serviceUserName: "Synthetic routing fixture",
  }).returning();
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    req.isAuthenticated = (() => false) as typeof req.isAuthenticated;
    next();
  });
  app.use("/api", router);
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>(resolve => server.once("listening", resolve));
  const address = server.address() as { port: number };
  const url = `http://127.0.0.1:${address.port}/api`;
  try {
    for (const path of ["staff-surveys", "family-surveys"]) {
      assert.equal((await fetch(`${url}/${path}/respond/${token}`)).status, 200);
      assert.equal((await fetch(`${url}/${path}/respond/missing-synthetic-token`)).status, 404);
      assert.equal((await fetch(`${url}/${path}/respond/missing-synthetic-token`, {
        method: "POST", headers: { "Content-Type": "application/json" }, body: "{}",
      })).status, 404);
      assert.equal((await fetch(`${url}/${path}`)).status, 401);
      assert.equal((await fetch(`${url}/${path}/respond/${token}`, { method: "DELETE" })).status, 401);
    }
    const saved = await fetch(`${url}/staff-surveys/respond/${token}`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ answers: [{ section: "test", questionKey: "test", notes: "Synthetic response" }] }),
    });
    assert.equal(saved.status, 200);
    assert.equal(GetStaffSurveyByTokenResponse.parse(await saved.json()).answers?.[0].notes, "Synthetic response");
    const response = await fetch(`${url}/staff-surveys/respond/${token}`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ answers: [], complete: true }),
    });
    assert.equal(response.status, 200);
    assert.equal(GetStaffSurveyByTokenResponse.parse(await response.json()).status, "complete");
    const reload = await fetch(`${url}/staff-surveys/respond/${token}`);
    const result = GetStaffSurveyByTokenResponse.parse(await reload.json());
    assert.equal(result.status, "complete");
    assert.equal(result.answers?.[0].notes, "Synthetic response");
    assert.equal((await fetch(`${url}/client-profiles`)).status, 401);
  } finally {
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
    await db.delete(staffSurveyAnswersTable).where(eq(staffSurveyAnswersTable.surveyId, staff.id));
    await db.delete(staffSurveysTable).where(eq(staffSurveysTable.id, staff.id));
    await db.delete(familySurveysTable).where(eq(familySurveysTable.id, family.id));
  }
});
