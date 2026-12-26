import { test, expect } from "@playwright/test";
import type { ServiceReview } from "@workspace/api-client-react";

const saved = (change: Partial<ServiceReview> = {}): ServiceReview => ({
  enabled: true, version: 72, consentVersion: 1, requiredConsentVersion: 1,
  status: "pending", error: null, current: false, progress: 71, totalPasses: null,
  evidencePasses: 71, evidenceCompleted: 71, synthesisCompleted: 0,
  completedAt: null, retryAvailableAt: null, acknowledgedAt: "2026-01-01T00:00:00Z",
  findings: [], included: [], inventory: [], excluded: [], ...change,
});

test("polls and retry serialize; synthesis totals stay honest and saved progress remains visible", async ({ page }) => {
  let gets = 0, retries = 0, release!: () => void;
  const gate = new Promise<void>(r => { release = r; });
  await page.clock.install();
  await page.route("**/api/**", async route => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/api/auth/user") return route.fulfill({ json: { user: { id: "synthetic", role: "admin" } } });
    if (path === "/api/auth/staff") return route.fulfill({ json: { staff: [] } });
    if (path === "/api/service-review/retry") {
      expect(route.request().method()).toBe("POST");
      expect(route.request().postDataJSON()).toEqual({ version: 72 });
      retries++;
      await gate;
      return route.fulfill({ json: saved({ synthesisCompleted: 1, progress: 72, totalPasses: 73 }) });
    }
    if (path === "/api/service-review") {
      gets++;
      if (gets === 2) return route.fulfill({ json: saved({ status: "failed", error: "Interrupted synthesis. Explicit retry required." }) });
      return route.fulfill({ json: saved() });
    }
    return route.fulfill({ status: 404, json: { error: `Unexpected request ${path}` } });
  });
  await page.goto("/service-review");
  await expect(page.getByRole("status")).toContainText("71 of 71 evidence passes saved");
  await expect(page.getByRole("status")).toContainText("total is determined");
  await expect(page.getByRole("button", { name: "Review current evidence again" })).toBeDisabled();
  await page.clock.runFor(8001);
  await expect(page.getByRole("status")).toContainText("71 saved passes");
  const retry = page.getByRole("button", { name: "Retry unfinished pass" });
  await retry.click();
  await expect(retry).toBeDisabled();
  await page.clock.runFor(32_000);
  expect(gets).toBe(2);
  expect(retries).toBe(1);
  release();
  await expect(page.getByRole("status")).toContainText("1 synthesis passes saved");
  await expect(page.getByRole("status")).toContainText("72 of 73 total passes");
});

test("cooldown expiry enables only explicit retry and reload preserves saved work and deadline", async ({ page }) => {
  const now = new Date("2026-10-01T12:00:00Z");
  const retryAvailableAt = new Date(now.getTime() + 10 * 60_000).toISOString();
  let retries = 0;
  await page.clock.install({ time: now });
  await page.route("**/api/**", async route => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/api/auth/user") return route.fulfill({ json: { user: { id: "synthetic", role: "admin" } } });
    if (path === "/api/auth/staff") return route.fulfill({ json: { staff: [] } });
    if (path === "/api/service-review/retry") {
      expect(route.request().method()).toBe("POST");
      expect(route.request().postDataJSON()).toEqual({ version: 72 });
      retries++;
      return route.fulfill({ json: saved({ status: "pending", version: 74, synthesisCompleted: 3, progress: 74 }) });
    }
    if (path === "/api/service-review") return route.fulfill({ json: saved({
      status: "failed", retryAvailableAt, synthesisCompleted: 2, progress: 73,
      error: "Provider unavailable. Saved passes retained.",
    }) });
    return route.fulfill({ status: 404, json: {} });
  });
  await page.goto("/service-review");
  await expect(page.getByRole("button", { name: "Retry available after cooldown" })).toBeDisabled();
  await expect(page.getByText(/Retry becomes available/)).toBeVisible();
  await expect(page.getByRole("status")).toContainText("73 saved passes");
  await page.reload();
  await expect(page.getByRole("button", { name: "Retry available after cooldown" })).toBeDisabled();
  await page.clock.fastForward(10 * 60_000 + 1000);
  const retry = page.getByRole("button", { name: "Retry unfinished pass" });
  await expect(retry).toBeEnabled();
  await expect(page.getByText(/The cooldown has ended/)).toBeVisible();
  expect(retries).toBe(0);
  await retry.click();
  expect(retries).toBe(1);
  await expect(page.getByRole("status")).toContainText("3 synthesis passes saved");
});

test("a slow initial poll cannot overlap another poll or a manual retry", async ({ page }) => {
  let gets = 0, release!: () => void;
  const gate = new Promise<void>(r => { release = r; });
  await page.clock.install();
  await page.route("**/api/**", async route => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/api/auth/user") return route.fulfill({ json: { user: { id: "synthetic", role: "admin" } } });
    if (path === "/api/auth/staff") return route.fulfill({ json: { staff: [] } });
    if (path === "/api/service-review") {
      gets++;
      await gate;
      return route.fulfill({ json: saved({ status: "failed" }) });
    }
    return route.fulfill({ status: 404, json: {} });
  });
  await page.goto("/service-review");
  await expect(page.getByText("Loading evidence inventory…")).toBeVisible();
  await page.clock.runFor(32_000);
  expect(gets).toBe(1);
  release();
  await expect(page.getByRole("button", { name: "Retry unfinished pass" })).toBeEnabled();
});