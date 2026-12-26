import { test, expect } from "./client-care-details-fixture";
import type { CarePlanPreview } from "@workspace/api-client-react";

const question = "what should we be focusing on for the next 6 months";
const finalText = "Synthetic six-month focus: review documented falls risks. FINAL TAIL evidence retained.";
const saved = (change: Partial<CarePlanPreview> = {}): CarePlanPreview => ({
  id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", planId: 1, question,
  status: "pending", completedSteps: 0, totalSteps: 3, diagnostic: null,
  retryAfterMs: 0, text: null, sourceFile: "synthetic-plan.pdf", sourceDate: "2026-01-01", ...change,
});
const plan = { id: 1, fileName: "synthetic-plan.pdf", fileSize: 30, contentType: "application/pdf",
  planDate: "2026-01-01", uploadedAt: "2026-01-01T00:00:00Z", latest: true,
  malwareStatus: "clean" as const, malwareMessage: null, malwareScannedAt: "2026-01-01T00:00:00Z", scanRetryAvailable: false };
const ack = "I understand confidential text from the selected plan and my notes will be sent to the AI provider for this draft.";

test("real ClientDetail exact six-month brief advances bounded steps, keeps unsaved fields, exposes only editable final preview", async ({ page, care }) => {
  care.linked = false; care.client.plans = [plan];
  let state: CarePlanPreview | null = null;
  const writes: { path: string; body: Record<string, unknown> }[] = [];
  let release = () => {};
  const held = new Promise<void>(resolve => { release = resolve; });
  await page.route("**/api/clients/1/draft**", async route => {
    const path = new URL(route.request().url()).pathname;
    if (route.request().method() === "GET") { await route.fulfill({ json: { preview: state } }); return; }
    const body = route.request().postDataJSON(); writes.push({ path, body });
    if (path.endsWith("/draft")) {
      expect(body).toMatchObject({ planId: 1, question, acknowledged: true });
      expect(body.requestId).toMatch(/^[a-f0-9-]{36}$/);
      state = saved();
    } else {
      expect(body.acknowledged).toBe(true);
      expect(body.completedSteps).toBe(state!.completedSteps);
      if (state!.completedSteps === 1) await held;
      const completedSteps = state!.completedSteps + 1;
      state = saved({ completedSteps, status: completedSteps === 3 ? "ready" : "pending", text: completedSteps === 3 ? finalText : "PRIVATE intermediate must never render" });
    }
    await route.fulfill({ json: state });
  });
  try {
    await care.open();
    await page.getByLabel("Care needs", { exact: true }).fill("UNSAVED manager notes");
    await page.getByLabel("Question or brief notes").fill(question);
    await expect(page.getByRole("button", { name: "Generate preview", exact: true })).toBeDisabled();
    await page.getByRole("checkbox", { name: ack }).check();
    await page.getByRole("button", { name: "Generate preview", exact: true }).click();
    await expect(page.getByRole("status").filter({ hasText: "Preview progress:" })).toContainText("1 of 3");
    await expect(page.getByLabel("Working draft", { exact: true })).toHaveCount(0);
    await expect(page.getByText("PRIVATE intermediate must never render", { exact: true })).toHaveCount(0);
    await expect(page.getByLabel("Care needs", { exact: true })).toHaveValue("UNSAVED manager notes");
    release();
    await expect(page.getByLabel("Working draft", { exact: true })).toHaveValue(finalText);
    await page.getByLabel("Working draft", { exact: true }).fill(`${finalText}\nHuman edit`);
    await page.getByRole("button", { name: "Use reviewed draft in selected section (not saved)", exact: true }).click();
    await expect(page.getByLabel("Care needs", { exact: true })).toHaveValue(`${finalText}\nHuman edit`);
    expect(care.writes).toEqual([]);
    expect(writes).toHaveLength(4);
    await page.screenshot({ path: "test-results/care-plan-preview-complete.png", fullPage: true });
  } finally { release(); }
});

test("reload resumes completed checkpoints but interrupted step requires explicit acknowledged retry", async ({ page, care }) => {
  care.linked = false; care.client.plans = [plan];
  let state = saved({ status: "retry_required", completedSteps: 1, diagnostic: "INTERRUPTED" });
  const writes: unknown[] = [];
  await page.route("**/api/clients/1/draft**", async route => {
    if (route.request().method() === "GET") { await route.fulfill({ json: { preview: state } }); return; }
    const body = route.request().postDataJSON(); writes.push(body);
    if (state.completedSteps === 1) expect(body).toEqual({ acknowledged: true, completedSteps: 1, retry: true });
    state = saved({ completedSteps: state.completedSteps + 1, status: state.completedSteps === 2 ? "ready" : "pending", text: state.completedSteps === 2 ? finalText : null });
    await route.fulfill({ json: state });
  });
  await care.open();
  await expect(page.getByLabel("Question or brief notes")).toHaveValue(question);
  await page.reload();
  await expect(page.getByRole("status").filter({ hasText: "Preview progress:" })).toContainText("1 of 3");
  await expect(page.getByRole("button", { name: "Retry unfinished step", exact: true })).toBeDisabled();
  await page.getByRole("checkbox", { name: ack }).check();
  await page.waitForTimeout(600);
  expect(writes).toEqual([]);
  await expect(page.getByLabel("Working draft", { exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: "Retry unfinished step", exact: true }).click();
  await expect(page.getByLabel("Working draft", { exact: true })).toHaveValue(finalText);
  expect(writes).toHaveLength(2);
  await page.reload();
  await expect(page.getByLabel("Working draft", { exact: true })).toHaveValue(finalText);
  expect(writes).toHaveLength(2);
  expect(care.writes).toEqual([]);
});

test("late previous-source response cannot appear for a different selection; access errors hide saved preview", async ({ page, care }) => {
  care.linked = false; care.client.plans = [plan, { ...plan, id: 2, fileName: "other-synthetic.pdf" }];
  let release = () => {}, deny = false;
  const gate = new Promise<void>(resolve => { release = resolve; });
  await page.route("**/api/clients/1/draft**", async route => {
    const selected = new URL(route.request().url()).searchParams.get("planId");
    if (selected === "1") { await gate; await route.fulfill({ json: { preview: saved({ status: "ready", text: "WRONG SOURCE result" }) } }); }
    else if (deny) await route.fulfill({ status: 404, json: { error: "Client unavailable." } });
    else await route.fulfill({ json: { preview: saved({ planId: 2, status: "ready", text: finalText }) } });
  });
  try {
    await care.open();
    await page.getByLabel("Select source version").selectOption("2");
    await expect(page.getByLabel("Working draft", { exact: true })).toHaveValue(finalText);
    release();
    await expect(page.getByText("WRONG SOURCE result", { exact: true })).toHaveCount(0);
    await page.getByLabel("Preferences", { exact: true }).fill("UNSAVED preferences");
    deny = true;
    await page.getByRole("button", { name: "Check saved progress", exact: true }).click();
    await expect(page.getByLabel("Working draft", { exact: true })).toHaveCount(0);
    await expect(page.getByLabel("Preferences", { exact: true })).toHaveValue("UNSAVED preferences");
    expect(care.writes).toEqual([]);
  } finally { release(); }
});

test("a lost step response is recovered by reading checkpoints, never automatic replay of uncertain AI", async ({ page, care }) => {
  care.linked = false; care.client.plans = [plan];
  let state = saved({ completedSteps: 1 }), calls = 0;
  await page.route("**/api/clients/1/draft**", async route => {
    if (route.request().method() === "GET") { await route.fulfill({ json: { preview: state } }); return; }
    calls++;
    const body = route.request().postDataJSON();
    if (calls === 1) {
      state = saved({ status: "running", completedSteps: 1, retryAfterMs: 30000 });
      await route.abort("connectionreset"); return;
    }
    expect(body).toEqual({ acknowledged: true, completedSteps: 1, retry: true });
    state = saved({ status: "ready", completedSteps: 3, text: finalText });
    await route.fulfill({ json: state });
  });
  await care.open();
  await expect(page.getByRole("status").filter({ hasText: "Preview progress:" })).toContainText("1 of 3");
  expect(calls).toBe(0);
  await page.getByRole("checkbox", { name: ack }).check();
  await expect(page.getByRole("alert").filter({ hasText: "request may have been interrupted" })).toBeVisible();
  await page.getByRole("button", { name: "Check saved progress", exact: true }).click();
  await expect(page.getByRole("status").filter({ hasText: "Preview progress:" })).toContainText("Processing one bounded step");
  await expect(page.getByLabel("Working draft", { exact: true })).toHaveCount(0);
  await page.waitForTimeout(600); expect(calls).toBe(1);
  state = saved({ status: "retry_required", completedSteps: 1, diagnostic: "INTERRUPTED" });
  await page.getByRole("button", { name: "Check saved progress", exact: true }).click();
  await expect(page.getByRole("button", { name: "Retry unfinished step", exact: true })).toBeEnabled();
  expect(calls).toBe(1);
  await page.getByRole("button", { name: "Retry unfinished step", exact: true }).click();
  await expect(page.getByLabel("Working draft", { exact: true })).toHaveValue(finalText);
  expect(calls).toBe(2);
  expect(care.writes).toEqual([]);
});