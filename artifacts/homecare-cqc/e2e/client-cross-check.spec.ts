import { test, expect, candidates, documentId, endpoint, hash, heading, profileId } from "./client-cross-check-fixture";

test("successful manifest includes every compared source, even uncited evidence, and five theme counts", async ({ page, comparison }) => {
  const evidence = page.locator("details").filter({ hasText: "Evidence included in this successful comparison" });
  await expect(evidence.locator("li")).toHaveCount(comparison.review.comparedSources.length);
  for (const source of comparison.review.comparedSources) {
    await expect(evidence.locator("li").filter({ hasText: source.ref })).toContainText(`SHA-256 ${hash.slice(0, 12)}`);
  }
  for (const label of ["Reviewed client profile", "Linked care-client care fields",
    ...Object.values(candidates).filter(Array.isArray).flat().filter(item => "label" in item && !("kloeId" in item) && item.id !== 12).map(item => item.label)]) {
    await expect(evidence.getByText(label, { exact: true })).toBeVisible();
  }
  expect(comparison.review.findings.flatMap(f => f.sourceRefs)).not.toContain("audit:31");
  await expect(evidence).toContainText("Included uncited monthly audit");
  await expect(page.getByText("Compared 10 current evidence sources", { exact: false })).toContainText("6 cited suggestions");
  for (const [theme, text] of [
    ["Safe", "2 cited suggestions"], ["Effective", "1 cited suggestion"],
    ["Caring", "No cited suggestions — not assessed as compliant"],
    ["Responsive", "1 cited suggestion"], ["Well-led", "No cited suggestions — not assessed as compliant"],
    ["General / uncategorised", "2 suggestions without a KLOE question reference."],
  ]) {
    await expect(page.locator("p").filter({ has: page.locator("strong", { hasText: `${theme}:` }) })).toHaveText(`${theme}: ${text}`);
  }
  await expect(page.getByText("A theme without findings is not a pass.", { exact: false })).toBeVisible();
});

test("cited sources and KLOE questions link to their original routes", async ({ page, comparison }) => {
  void comparison;
  for (const [name, href] of [
    ["feedback:11", "/feedback"], ["spot:21", "/visit-spot-checks/21"],
    ["family:41", "/family-surveys"], ["responsive:51", "/responsive-care"],
    [`document:${documentId} (clean original)`, `/api/client-profiles/${profileId}/source-documents/${documentId}/download`],
  ]) {
    await expect(page.getByRole("link", { name, exact: true })).toHaveAttribute("href", href);
  }
  const original = page.getByRole("link", { name: `document:${documentId} (clean original)`, exact: true });
  await expect(original).toHaveAttribute("target", "_blank");
  await expect(original).toHaveAttribute("rel", "noreferrer");
  for (const question of candidates.questions.filter(q => [1, 2, 4].includes(q.id))) {
    for (const link of await page.getByRole("link", { name: question.label, exact: true }).all()) {
      await expect(link).toHaveAttribute("href", `/kloes/${question.kloeId}`);
    }
    await expect(page.getByRole("link", { name: question.label, exact: true })).toHaveCount(question.id === 1 ? 2 : 1);
  }
  await expect(page.getByText("KLOE question #999", { exact: false })).toBeVisible();
});

test("unsaved selections are not compared, survive refresh, and only appear in the manifest after save", async ({ page, comparison }) => {
  const row = page.locator("div").filter({ has: page.getByLabel("Additional feedback", { exact: true }) })
    .filter({ hasText: "Additional feedback" }).last();
  await page.getByLabel("Additional feedback", { exact: true }).check();
  await expect(row).toContainText("Not saved");
  await expect(row).not.toContainText("Compared");
  await expect(page.getByRole("heading", { name: heading })).toHaveCount(0);
  await expect(page.getByText("Selection changes are not saved or compared yet.", { exact: false })).toBeVisible();
  expect(comparison.writes).toEqual([]);
  const refreshed = page.waitForResponse(r => new URL(r.url()).pathname === endpoint);
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await refreshed;
  await expect(page.getByLabel("Additional feedback", { exact: true })).toBeChecked();
  await expect(row).toContainText("Not saved");
  await page.getByRole("button", { name: "Save and compare", exact: true }).click();
  await expect(page.getByRole("heading", { name: heading })).toBeVisible();
  expect(comparison.writes).toEqual([{
    enabled: true, acknowledged: true, version: 1,
    feedbackIds: [11, 12], spotCheckIds: [21], auditIds: [31], familySurveyIds: [41],
    responsiveCareIds: [51], carePlanIds: [61], sourceDocumentIds: [],
  }]);
  await expect(row).toContainText(`Compared · SHA-256 ${hash.slice(0, 12)}`);
  await expect(page.locator("details li").filter({ hasText: "feedback:12" })).toContainText("Additional feedback");
  await page.getByLabel("Saved feedback", { exact: true }).uncheck();
  await expect(page.getByRole("heading", { name: heading })).toHaveCount(0);
  await page.getByRole("button", { name: "Save and compare", exact: true }).click();
  await expect(page.getByRole("heading", { name: heading })).toBeVisible();
  await expect(page.locator("details li").filter({ hasText: "feedback:11" })).toHaveCount(0);
  await expect(page.locator("details li").filter({ hasText: "feedback:12" })).toHaveCount(1);
});

for (const state of ["stale", "failed"] as const) {
  test(`${state} refresh removes the successful summary, manifest, hashes and findings`, async ({ page, comparison }) => {
    if (state === "stale") comparison.review.stale = true;
    else {
      comparison.review.status = "failed";
      comparison.review.error = "Controlled comparison failure";
    }
    const refreshed = page.waitForResponse(r => new URL(r.url()).pathname === endpoint);
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await refreshed;
    await expect(page.getByText(state === "stale" ? "Sources changed; comparison will update on refresh." : "Comparison failed.", { exact: false })).toBeVisible();
    await expect(page.getByRole("heading", { name: heading })).toHaveCount(0);
    await expect(page.locator("details")).toHaveCount(0);
    await expect(page.locator("article")).toHaveCount(0);
    await expect(page.getByText("Compared · SHA-256", { exact: false })).toHaveCount(0);
    for (const theme of ["Safe:", "Effective:", "Caring:", "Responsive:", "Well-led:"]) {
      await expect(page.getByText(theme, { exact: true })).toHaveCount(0);
    }
    if (state === "failed") await expect(page.getByRole("alert")).toHaveText("Controlled comparison failure");
  });
}

test("active quarantine takes priority over an old comparison failure, with no duplicate scan or retry", async ({ page, comparison }) => {
  Object.assign(comparison.review, {
    status: "failed", stale: true,
    error: `Selected document ${documentId} is quarantined (pending). Wait for a clean scan before comparing.`,
    comparisonBlocker: `Selected document ${documentId} is quarantined (pending).`,
  });
  Object.assign(comparison.candidates.sourceDocuments[0], {
    scanStatus: "pending", scanInProgress: true, scanRetryAvailable: false,
  });
  const refreshed = page.waitForResponse(r => new URL(r.url()).pathname === `${endpoint}/candidates`);
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await refreshed;
  await expect(page.getByText("Scan in progress — wait for its result.", { exact: true })).toBeVisible();
  await expect(page.getByText("Comparison has not restarted.", { exact: false })).toBeVisible();
  await expect(page.getByText("Use Run comparison again to check them now", { exact: false })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Retry comparison", exact: true })).toBeDisabled();
  await expect(page.getByRole("button", { name: "Retry document scan", exact: true })).toBeDisabled();
  await expect(page.getByRole("heading", { name: heading })).toHaveCount(0);
  await expect(page.getByText("Last comparison error", { exact: false })).toContainText("previous attempt");
  await expect(page.getByRole("alert")).toHaveCount(0);
  await page.getByLabel("Additional feedback", { exact: true }).check();
  const updated = page.waitForResponse(r => new URL(r.url()).pathname === endpoint);
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await updated;
  await expect(page.getByLabel("Additional feedback", { exact: true })).toBeChecked();
  await expect(page.getByRole("button", { name: "Save selections", exact: true })).toBeEnabled();
  expect(comparison.scans).toEqual([]);
  expect(comparison.writes).toEqual([]);
  expect(comparison.retries).toBe(0);
});

for (const blocker of ["interrupted", "error", "rejected", "unreadable"] as const) {
  test(`${blocker} source is not eligible; only retryable sources allow explicit scan retry`, async ({ page, comparison }) => {
    Object.assign(comparison.candidates.sourceDocuments[0], {
      scanStatus: blocker === "interrupted" ? "pending" : blocker === "unreadable" ? "clean" : blocker,
      scanInProgress: false, scanRetryAvailable: blocker !== "rejected",
      extractionError: blocker === "unreadable" ? "No readable text. OCR required." : null,
    });
    const refreshed = page.waitForResponse(r => new URL(r.url()).pathname === `${endpoint}/candidates`);
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await refreshed;
    await expect(page.getByRole("button", { name: "Run comparison again", exact: true })).toBeDisabled();
    await expect(page.getByText("Use Run comparison again to check them now", { exact: false })).toHaveCount(0);
    if (blocker === "rejected") {
      await expect(page.getByRole("button", { name: "Retry document scan", exact: true })).toHaveCount(0);
    } else {
      await expect(page.getByRole("button", { name: "Retry document scan", exact: true })).toBeEnabled();
      await page.getByRole("button", { name: "Retry document scan", exact: true }).click();
      await expect(page.getByRole("button", { name: "Retry document scan", exact: true })).toBeDisabled();
      expect(comparison.scans).toEqual([documentId]);
    }
    expect(comparison.retries).toBe(0);
  });
}

test("a clean refresh enables comparison without changing saved selections or replaying the old error", async ({ page, comparison }) => {
  Object.assign(comparison.review, {
    status: "failed", stale: true,
    error: `Selected document ${documentId} is quarantined (pending). Wait for a clean scan before comparing.`,
    comparisonBlocker: "Current scan is pending.",
  });
  Object.assign(comparison.candidates.sourceDocuments[0], {
    scanStatus: "pending", scanInProgress: true, scanRetryAvailable: false,
  });
  const blocked = page.waitForResponse(r => new URL(r.url()).pathname === endpoint);
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await blocked;
  await expect(page.getByRole("button", { name: "Retry comparison", exact: true })).toBeDisabled();
  comparison.review.comparisonBlocker = null;
  Object.assign(comparison.candidates.sourceDocuments[0], { scanStatus: "clean", scanInProgress: false, scanRetryAvailable: false });
  const clean = page.waitForResponse(r => new URL(r.url()).pathname === endpoint);
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await clean;
  await expect(page.getByRole("button", { name: "Retry comparison", exact: true })).toBeEnabled();
  await expect(page.getByText("Selections are saved. Use Retry comparison", { exact: false })).toBeVisible();
  await expect(page.getByRole("alert")).toHaveCount(0);
  await page.getByRole("button", { name: "Retry comparison", exact: true }).click();
  await expect(page.getByRole("heading", { name: heading })).toBeVisible();
  expect(comparison.retries).toBe(1);
  expect(comparison.scans).toEqual([]);
  expect(comparison.writes).toEqual([]);
});

test("included pending current plans block comparison but unselected historical plans do not", async ({ page, comparison }) => {
  const plan = comparison.candidates.carePlans.find(p => p.id === 62)!;
  Object.assign(plan, { scanStatus: "pending", scanInProgress: true });
  const blocked = page.waitForResponse(r => new URL(r.url()).pathname === endpoint);
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await blocked;
  await expect(page.getByRole("button", { name: "Run comparison again", exact: true })).toBeDisabled();
  await expect(page.getByText("Included care plans must finish their scans", { exact: false })).toBeVisible();
  Object.assign(plan, { scanStatus: "clean", scanInProgress: false });
  comparison.candidates.carePlans.push({ id: 63, label: "Unselected rejected plan",
    scanStatus: "rejected", scanInProgress: false, scanRetryAvailable: false });
  const clean = page.waitForResponse(r => new URL(r.url()).pathname === endpoint);
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await clean;
  await expect(page.getByRole("button", { name: "Run comparison again", exact: true })).toBeEnabled();
  expect(comparison.retries).toBe(0);
});

test("automatic scan polling is finite and a manual refresh still preserves unsaved choices", async ({ page, comparison }) => {
  await page.clock.install();
  Object.assign(comparison.candidates.sourceDocuments[0], {
    scanStatus: "pending", scanInProgress: true, scanRetryAvailable: false,
  });
  await page.getByRole("button", { name: "Refresh source status", exact: true }).click();
  await expect(page.getByText("Scan in progress — wait for its result.", { exact: true })).toBeVisible();
  await page.getByLabel("Additional feedback", { exact: true }).check();
  let reads = 0;
  page.on("request", request => {
    if (new URL(request.url()).pathname === `${endpoint}/candidates`) reads++;
  });
  await page.clock.runFor(600_000);
  const atLimit = reads;
  expect(atLimit).toBeGreaterThan(0);
  await page.clock.runFor(60_000);
  expect(reads).toBe(atLimit);
  await page.getByRole("button", { name: "Refresh source status", exact: true }).click();
  await expect.poll(() => reads).toBe(atLimit + 1);
  await expect(page.getByLabel("Additional feedback", { exact: true })).toBeChecked();
  expect(comparison.scans).toEqual([]);
  expect(comparison.retries).toBe(0);
});

test("a failed eligibility refresh pauses comparison until status is verified again", async ({ page, comparison }) => {
  void comparison;
  await page.route(`**${endpoint}/candidates`, route => route.fulfill({
    status: 503, json: { error: "Status check unavailable" },
  }));
  await page.getByRole("button", { name: "Refresh source status", exact: true }).click();
  await expect(page.getByRole("alert")).toContainText("Current source status could not be refreshed");
  await expect(page.getByRole("button", { name: "Run comparison again", exact: true })).toBeDisabled();
  await expect(page.getByText("Use Run comparison again to check them now", { exact: false })).toHaveCount(0);
  await page.unroute(`**${endpoint}/candidates`);
  await page.getByRole("button", { name: "Refresh source status", exact: true }).click();
  await expect(page.getByRole("alert")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Run comparison again", exact: true })).toBeEnabled();
});