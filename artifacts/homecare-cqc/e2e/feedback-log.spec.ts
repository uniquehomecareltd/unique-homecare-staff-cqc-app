import { expect, test } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { fixturePath, type ManagerFixture } from "./fixture";

test("manager can complete the Feedback Log journey", async ({ page }) => {
  const fixture = JSON.parse(await readFile(fixturePath, "utf8")) as ManagerFixture;
  const recordTitle = `${fixture.feedbackTitlePrefix} complaint`;
  const actionTitle = `${fixture.feedbackTitlePrefix} follow-up`;

  await page.goto("/feedback");
  await expect(page.getByRole("heading", { name: "Feedback Log" })).toBeVisible();

  await page.getByRole("button", { name: "Add Feedback" }).click();
  const recordDialog = page.getByRole("dialog", { name: "Add Feedback Record" });
  await recordDialog.getByPlaceholder("Brief summary of the feedback").fill(recordTitle);
  await recordDialog.getByPlaceholder("Full details of the feedback...").fill(
    "A browser regression fixture complaint.",
  );
  await recordDialog.getByPlaceholder("e.g. John Doe (Optional)").fill("E2E resident");
  await recordDialog.getByRole("button", { name: "Save Record" }).click();

  await expect(page.getByText(recordTitle, { exact: true })).toBeVisible();
  await page.getByText(recordTitle, { exact: true }).first().click();

  await page.getByRole("button", { name: "Add Action" }).click();
  const actionDialog = page.getByRole("dialog", { name: "Add Follow-up Action" });
  await actionDialog.getByPlaceholder("What needs to be done?").fill(actionTitle);
  await actionDialog.getByPlaceholder("Who is responsible?").fill("E2E Manager");
  await actionDialog.getByRole("button", { name: "Save Action" }).click();

  const actionCard = page
    .locator('[data-testid^="feedback-action-"]')
    .filter({ hasText: actionTitle });
  await expect(actionCard).toBeVisible();

  await actionCard.getByRole("button").first().click();
  const editActionDialog = page.getByRole("dialog", { name: "Edit Action" });
  await editActionDialog.getByRole("combobox").click();
  await page.getByRole("option", { name: "Completed", exact: true }).click();
  await editActionDialog.getByPlaceholder("Notes on how this was completed...").fill(
    "Completion recorded by the browser regression test.",
  );
  await editActionDialog.getByRole("button", { name: "Save Action" }).click();

  const completedTimestamp = actionCard.locator('[data-testid$="-completed-at"]');
  await expect(completedTimestamp).toBeVisible();
  await expect(completedTimestamp).toContainText("Completed");

  await page.reload();
  await expect(page.getByText(recordTitle, { exact: true })).toBeVisible();
  await page.getByText(recordTitle, { exact: true }).first().click();
  const reloadedActionCard = page
    .locator('[data-testid^="feedback-action-"]')
    .filter({ hasText: actionTitle });
  await expect(reloadedActionCard).toBeVisible();
  await expect(reloadedActionCard.locator('[data-testid$="-completed-at"]')).toBeVisible();

  await page.getByTestId("feedback-type-filter").click();
  await page.getByRole("option", { name: "Compliments", exact: true }).click();
  await expect(page.getByTestId("feedback-empty-state")).toBeVisible();
  await expect(page.getByText(recordTitle, { exact: true })).toHaveCount(1);

  await page.getByTestId("feedback-type-filter").click();
  await page.getByRole("option", { name: "All Types", exact: true }).click();
  await expect(page.getByText(recordTitle, { exact: true }).first()).toBeVisible();
  await page.getByText(recordTitle, { exact: true }).first().click();

  await page.getByRole("button", { name: "Delete feedback record" }).click();
  const deleteDialog = page.getByRole("dialog", { name: "Delete Record" });
  await deleteDialog.getByRole("button", { name: "Delete Record" }).click();

  await expect(page.getByTestId("feedback-empty-state")).toBeVisible();
  await expect(page.getByText(recordTitle, { exact: true })).toHaveCount(0);
});