import { defineConfig } from "@playwright/test";

// Deliberately separate from the authenticated/database-backed suite: every API
// response is local to a fresh browser context and unexpected requests fail.
export default defineConfig({
  testDir: "./e2e",
  testMatch: "client-cross-check.spec.ts",
  timeout: 30_000,
  expect: { timeout: 10_000 },
  workers: 1,
  use: {
    baseURL: process.env.E2E_BASE_URL ?? (process.env.REPLIT_DEV_DOMAIN
      ? `https://${process.env.REPLIT_DEV_DOMAIN}` : "http://127.0.0.1:5173"),
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
});