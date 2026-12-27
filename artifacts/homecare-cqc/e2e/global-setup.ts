import { chromium, expect, type Browser, type FullConfig } from "@playwright/test";
import { mkdir, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { createManagerFixture, fixturePath, type ManagerFixture } from "./fixture";

const authStatePath = path.resolve(import.meta.dirname, ".auth/manager.json");

export default async function globalSetup(config: FullConfig): Promise<void> {
  const fixture = await createManagerFixture();
  await mkdir(path.dirname(authStatePath), { recursive: true });
  await writeFile(fixturePath, JSON.stringify(fixture, null, 2));
  const baseURL = config.projects[0]?.use.baseURL;

  let browser: Browser | undefined;
  try {
    browser = await chromium.launch();
    const context = await browser.newContext({ baseURL });
    const page = await context.newPage();
    await page.goto("/");
    await page.getByLabel("Staff code").fill(fixture.staffCode);
    await page.getByLabel("PIN").fill(fixture.pin);
    await page.getByRole("button", { name: "Sign In" }).click();
    await expect(page.getByRole("link", { name: "Feedback Log" })).toBeVisible();
    await context.storageState({ path: authStatePath });
    await context.close();
  } catch (error) {
    const { cleanupManagerFixture } = await import("./fixture");
    await cleanupManagerFixture(fixture);
    await unlink(fixturePath).catch(() => undefined);
    throw new Error(
      `The E2E manager could not sign in at ${baseURL ?? "the configured base URL"}: ${String(error)}`,
    );
  } finally {
    await browser?.close();
  }
}