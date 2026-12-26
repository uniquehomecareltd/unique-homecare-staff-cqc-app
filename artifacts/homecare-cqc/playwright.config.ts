import { defineConfig } from "@playwright/test";
import path from "node:path";

const authStatePath = path.resolve(import.meta.dirname, "e2e/.auth/manager.json");

const baseURL = process.env.E2E_BASE_URL
  ?? (process.env.REPLIT_DEV_DOMAIN
    ? `https://${process.env.REPLIT_DEV_DOMAIN}`
    : "http://127.0.0.1:5173");

export default defineConfig({
  testDir: "./e2e",
  testIgnore: ["client-cross-check.spec.ts", "client-document-draft.spec.ts"],
  globalSetup: "./e2e/global-setup.ts",
  globalTeardown: "./e2e/global-teardown.ts",
  timeout: 30_000,
  expect: {
    timeout: 10_000,
  },
  fullyParallel: false,
  workers: 1,
  reporter: process.env.CI ? "github" : "list",
  use: {
    baseURL,
    storageState: authStatePath,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
});