import { defineConfig } from "@playwright/test";
import isolatedConfig from "./playwright.cross-check.config";

export default defineConfig({ ...isolatedConfig, testMatch: "client-care-details.spec.ts" });