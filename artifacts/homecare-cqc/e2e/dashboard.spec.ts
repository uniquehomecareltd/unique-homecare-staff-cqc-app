import { test, expect, managerEndpoints } from "./dashboard-fixture";

const emptyMessage = "No clients are assigned to you yet. Contact your manager if you need access to a care plan.";
const clientsEndpoint = (url: URL) => url.pathname === "/api/clients";

test("staff see loading then an empty assignment state, including after reload", async ({ page }) => {
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  await page.route(clientsEndpoint, async route => {
    await gate;
    await route.continue();
  });
  try {
    await page.goto("/");
    await expect(page.getByRole("heading", { name: "Carer dashboard" })).toBeVisible();
    await expect(page.getByRole("status", { name: "Loading assigned clients" })).toBeVisible();
    await expect(page.getByText(emptyMessage)).toHaveCount(0);
  } finally {
    release();
  }
  await expect(page.getByText(emptyMessage)).toBeVisible();
  await expect(page.getByRole("status", { name: "Loading assigned clients" })).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Compliance Command Centre" })).toHaveCount(0);
  await page.reload();
  await expect(page.getByText(emptyMessage)).toBeVisible();
  await page.getByRole("link", { name: "View client care plans" }).click();
  await expect(page).toHaveURL(/\/clients$/);
  await expect(page.getByRole("heading", { name: "Client care plans", exact: true })).toBeVisible();
});

test("staff see only assigned clients and can open their care plan", async ({ page, dashboard }) => {
  await dashboard.assignClient();
  await page.goto("/");
  const clientLink = page.getByRole("link", { name: `${dashboard.assigned.name} ${dashboard.assigned.reference}` });
  await expect(clientLink).toBeVisible();
  await expect(page.getByText(dashboard.unassigned.name)).toHaveCount(0);
  await expect(page.getByText(emptyMessage)).toHaveCount(0);
  await page.reload();
  await expect(clientLink).toBeVisible();
  await expect(page.getByText(dashboard.unassigned.name)).toHaveCount(0);
  await clientLink.click();
  await expect(page).toHaveURL(new RegExp(`/clients/${dashboard.assigned.id}$`));
  await expect(page.getByRole("heading", { name: dashboard.assigned.name, exact: true })).toBeVisible();
});

test("persistent client failures show an error and Try again recovers without reloading", async ({ page, dashboard }) => {
  await dashboard.assignClient();
  let failing = true;
  let failures = 0;
  let successfulRequests = 0;
  await page.route(clientsEndpoint, async route => {
    if (failing) {
      failures++;
      await route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ error: "Fixture outage" }) });
    } else {
      successfulRequests++;
      await route.continue();
    }
  });
  await page.goto("/");
  const alert = page.getByRole("alert").filter({ hasText: "Unable to load your assigned clients" });
  // Keep failing through React Query's automatic retries; a one-shot 503 is insufficient.
  await expect(alert).toBeVisible({ timeout: 20_000 });
  expect(failures).toBeGreaterThan(1);
  await expect(page.getByText(emptyMessage)).toHaveCount(0);
  await expect(page.getByRole("status", { name: "Loading assigned clients" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Try again", exact: true })).toBeVisible();
  failing = false;
  await page.getByRole("button", { name: "Try again", exact: true }).click();
  await expect(page.getByRole("link", { name: `${dashboard.assigned.name} ${dashboard.assigned.reference}` })).toBeVisible();
  expect(successfulRequests).toBeGreaterThan(0);
  await expect(alert).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Try again", exact: true })).toHaveCount(0);
  await expect(page.getByText(dashboard.unassigned.name)).toHaveCount(0);
});

for (const refresh of ["focus", "poll"] as const) {
  test(`withdrawn access clears an open client on ${refresh} and reassignment restores access`, async ({ page, dashboard }) => {
    await dashboard.assignClient();
    // Control only the polling case: no real 30-second sleep, reload, or focus event.
    if (refresh === "poll") await page.clock.install();
    await page.goto("/");
    const clientLink = page.getByRole("link", { name: `${dashboard.assigned.name} ${dashboard.assigned.reference}` });
    await expect(clientLink).toBeVisible();
    await clientLink.click();
    const detailPath = `/clients/${dashboard.assigned.id}`;
    const detailResponse = () => page.waitForResponse(response =>
      new URL(response.url()).pathname === `/api${detailPath}` && response.request().method() === "GET");
    const expectPrivateDetailsAbsent = async () => {
      for (const value of [dashboard.assigned.name, dashboard.assigned.reference, dashboard.assigned.careNeeds]) {
        await expect(page.getByText(value, { exact: false })).toHaveCount(0);
      }
      await expect(page.getByRole("heading", { name: "Client details", exact: true })).toHaveCount(0);
    };
    await expect(page.getByRole("heading", { name: dashboard.assigned.name, exact: true })).toBeVisible();
    await expect(page.getByText(dashboard.assigned.careNeeds, { exact: true })).toBeVisible();

    await dashboard.revokeClient();
    const revokedResponse = detailResponse();
    if (refresh === "focus") await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    else await page.clock.fastForward(30_000);
    const denied = await revokedResponse;
    expect(denied.status()).toBe(404);
    expect(await denied.json()).toEqual({ error: "Client not found." });
    await expect(page).toHaveURL(new RegExp(`${detailPath}$`));
    await expect(page.getByRole("alert").filter({ hasText: "Client not found." })).toBeVisible();
    await expectPrivateDetailsAbsent();

    // The same authenticated browser refreshes its dashboard after withdrawal.
    await page.goto("/");
    await page.reload();
    await expect(page.getByText(emptyMessage)).toBeVisible();
    await expect(clientLink).toHaveCount(0);
    await expectPrivateDetailsAbsent();
    await expect(page.getByText(dashboard.unassigned.name)).toHaveCount(0);

    // A bookmarked/direct URL must fail too, not merely disappear from the list.
    const directResponse = detailResponse();
    await page.goto(detailPath);
    const directDenied = await directResponse;
    expect(directDenied.status()).toBe(404);
    expect(await directDenied.json()).toEqual({ error: "Client not found." });
    await expect(page.getByRole("alert").filter({ hasText: "Client not found." })).toBeVisible();
    await expectPrivateDetailsAbsent();

    await dashboard.assignClient();
    await page.goto("/");
    await page.reload();
    await expect(clientLink).toBeVisible();
    await expect(page.getByText(emptyMessage)).toHaveCount(0);
    await expect(page.getByText(dashboard.unassigned.name)).toHaveCount(0);
    const restoredResponse = detailResponse();
    await clientLink.click();
    expect((await restoredResponse).status()).toBe(200);
    await expect(page.getByRole("heading", { name: dashboard.assigned.name, exact: true })).toBeVisible();
    await expect(page.getByText(dashboard.assigned.careNeeds, { exact: true })).toBeVisible();
    await expect(page.getByRole("alert").filter({ hasText: "Client not found." })).toHaveCount(0);
  });
}

test("delayed authorized client details cannot reappear after a newer withdrawn-access response", async ({ page, dashboard }) => {
  await dashboard.assignClient();
  // Freeze polling so only the two explicit focus refreshes participate in this race.
  await page.clock.install();
  await page.clock.pauseAt(new Date());
  const detailPath = `/clients/${dashboard.assigned.id}`;
  const endpoint = `/api${detailPath}`;
  await page.goto(detailPath);
  await expect(page.getByRole("heading", { name: dashboard.assigned.name, exact: true })).toBeVisible();
  await expect(page.getByText(dashboard.assigned.careNeeds, { exact: true })).toBeVisible();

  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  let captured!: () => void;
  const authorizedCaptured = new Promise<void>(resolve => { captured = resolve; });
  let holdNext = true;
  await page.route(url => url.pathname === endpoint, async route => {
    if (!holdNext || route.request().method() !== "GET") {
      await route.continue();
      return;
    }
    holdNext = false;
    // Fetch while authorized, but hold the real 200 body outside the browser.
    const response = await route.fetch();
    expect(response.status()).toBe(200);
    expect(await response.json()).toMatchObject({
      name: dashboard.assigned.name,
      reference: dashboard.assigned.reference,
      careNeeds: dashboard.assigned.careNeeds,
    });
    captured();
    await gate;
    await route.fulfill({ response });
  });
  const expectPrivateDetailsAbsent = async () => {
    for (const value of [dashboard.assigned.name, dashboard.assigned.reference, dashboard.assigned.careNeeds]) {
      await expect(page.getByText(value, { exact: false })).toHaveCount(0);
    }
    await expect(page.getByRole("heading", { name: "Client details", exact: true })).toHaveCount(0);
    await expect(page.getByRole("heading", { name: "Care plan versions", exact: true })).toHaveCount(0);
    await expect(page.getByRole("heading", { name: "AI drafting from a plan", exact: true })).toHaveCount(0);
  };
  try {
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await authorizedCaptured;
    await dashboard.revokeClient();
    const deniedResponse = page.waitForResponse(response =>
      new URL(response.url()).pathname === endpoint && response.status() === 404);
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    const denied = await deniedResponse;
    expect(await denied.json()).toEqual({ error: "Client not found." });
    await expect(page.getByRole("alert").filter({ hasText: "Client not found." })).toBeVisible();
    await expectPrivateDetailsAbsent();

    const staleResponse = page.waitForResponse(response =>
      new URL(response.url()).pathname === endpoint && response.status() === 200);
    release();
    const stale = await staleResponse;
    await stale.finished();
    // Allow the response body and React updates to settle before negative assertions.
    await page.clock.runFor(100);
    await expect(page).toHaveURL(new RegExp(`${detailPath}$`));
    await expect(page.getByRole("alert").filter({ hasText: "Client not found." })).toBeVisible();
    await expectPrivateDetailsAbsent();
  } finally {
    release();
    await page.unrouteAll({ behavior: "wait" });
  }
});

test.describe("manager dashboard", () => {
  test.use({ dashboardRole: "admin" });

  test("retains compliance summary and readiness history rather than staff assignments", async ({ page, dashboardRequests }) => {
    const responses = managerEndpoints.map(endpoint => page.waitForResponse(response =>
      new URL(response.url()).pathname === endpoint && response.request().method() === "GET"));
    await page.goto("/");
    for (const response of await Promise.all(responses)) {
      expect(response.ok(), response.url()).toBeTruthy();
    }
    await expect(page.getByRole("heading", { name: "Compliance Command Centre" })).toBeVisible();
    await expect(page.getByText("Saved readiness reports to help track your continuous improvement journey")).toBeVisible();
    await expect(page.getByRole("heading", { name: "Carer dashboard" })).toHaveCount(0);
    await expect(page.getByRole("heading", { name: "Your assigned clients" })).toHaveCount(0);
    for (const endpoint of managerEndpoints) expect(dashboardRequests).toContain(endpoint);
  });
});