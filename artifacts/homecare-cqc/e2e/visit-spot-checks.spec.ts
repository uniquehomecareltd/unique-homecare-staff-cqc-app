import { expect, test } from "@playwright/test";

test("successive draft saves retain edits and incomplete checks can be submitted without actions", async ({ page }) => {
  await page.goto("/visit-spot-checks");
  await page.getByTestId("button-new-visit-check").first().click();
  const designation = page.getByRole("alertdialog");
  if (await designation.isVisible()) {
    await designation.getByRole("button", { name: "Enable my mentor access and start a spot check" }).click();
  }
  await expect(page.getByRole("heading", { name: /Visit Spot Check #/ })).toBeVisible();

  const staff = page.getByTestId("input-staff-observed");
  await staff.fill("First observed staff");
  await page.getByTestId("button-save-check").click();
  await expect(page.getByRole("status").getByText("Draft saved.")).toBeVisible();
  await expect(staff).toHaveValue("First observed staff");

  await staff.fill("Second observed staff");
  await page.getByTestId("input-visit-purpose").focus();
  await expect(staff).toHaveValue("Second observed staff");
  await page.getByTestId("button-save-check").click();
  await expect(staff).toHaveValue("Second observed staff");
  await page.getByTestId("input-visit-purpose").focus();
  await expect(staff).toHaveValue("Second observed staff");
  await page.reload();
  await expect(page.getByTestId("input-staff-observed")).toHaveValue("Second observed staff");

  await expect(page.getByTestId("visit-check-completeness")).toContainText("Visit date");
  await expect(page.getByTestId("visit-check-completeness")).toContainText("pending");
  await page.getByTestId("button-submit-check").click();
  await expect(page.getByRole("status").getByText(/Check submitted for manager review/)).toBeVisible();
  await expect(page.getByText("Awaiting review", { exact: true }).first()).toBeVisible();
  await expect(page.getByTestId("select-result-infection_prevention")).toHaveValue("pending");
  await expect(page.getByTestId("visit-check-completeness")).toContainText("pending");
});