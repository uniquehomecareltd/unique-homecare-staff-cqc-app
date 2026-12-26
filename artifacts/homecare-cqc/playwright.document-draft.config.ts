import { defineConfig } from "@playwright/test";
import isolatedConfig from "./playwright.cross-check.config";

// No account, database, uploads, or AI provider: the fixture intercepts all APIs.
export default defineConfig({
  ...isolatedConfig,
  testMatch: ["client-document-draft.spec.ts", "client-profile-draft-discovery.spec.ts"],
});