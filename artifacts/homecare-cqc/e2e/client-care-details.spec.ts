import { test, expect, careFields } from "./client-care-details-fixture";

test("cancelling care-detail approval preserves all eight instructions and leaves the parent editor usable", async ({ page, care }) => {
  const initialValues = Object.fromEntries(Object.keys(careFields).map(key =>
    [key, `Synthetic existing ${key} instruction.`]));
  care.change(initialValues);
  const initialClient = structuredClone(care.client);
  const initialDraft = structuredClone(care.draft);
  const initialProfileVersion = care.profileVersion;
  await care.open();
  const approve = page.getByTestId("button-approve-document-draft");
  const save = page.getByRole("button", { name: "Save details", exact: true });
  const selection = (label: string) => page.getByRole("checkbox", {
    name: `Approve ${label} (staff-facing care details)`, exact: true,
  });
  await expect(page.getByRole("checkbox", { name: "Approve About me (care profile)" })).toHaveCount(0);
  for (const [key, label] of Object.entries(careFields))
    await expect(page.getByLabel(label, { exact: true })).toHaveValue(initialValues[key]);
  await selection("Care needs").check();
  await selection("Nutrition").check();
  await expect(approve).toHaveText("Apply 2 selected sections");
  await expect(approve).toBeEnabled();

  let confirmations = 0;
  page.once("dialog", async dialog => {
    confirmations++;
    expect(dialog.type()).toBe("confirm");
    expect(dialog.message()).toContain("Apply 2 reviewed suggestions to this client's staff-facing care details?");
    await dialog.dismiss();
  });
  await approve.click();
  expect(confirmations).toBe(1);
  await expect(page.getByRole("status").filter({ hasText: "Status:" }))
    .toHaveText("Status: Ready for manager review");
  await expect(page.getByRole("status").filter({ hasText: "Approved care-detail suggestions are saved" })).toHaveCount(0);
  await expect(save).toBeEnabled();
  for (const [key, label] of Object.entries(careFields)) {
    await expect(page.getByLabel(label, { exact: true })).toHaveValue(initialValues[key]);
    await expect(page.getByLabel(label, { exact: true })).toBeEnabled();
    await expect(selection(label)).toBeEnabled();
    await expect(selection(label)).toBeChecked({ checked: key === "careNeeds" || key === "nutrition" });
  }
  expect(care.approvalRequests).toEqual([]);
  expect(care.writes).toEqual([]);
  expect(care.client).toEqual(initialClient);
  expect(care.draft).toEqual(initialDraft);
  expect(care.profileVersion).toBe(initialProfileVersion);

  // Change selections after cancellation, including a previously unselected field.
  await selection("Nutrition").uncheck();
  await selection("Mobility").check();
  await expect(selection("Nutrition")).not.toBeChecked();
  await expect(selection("Mobility")).toBeChecked();
  await expect(approve).toHaveText("Apply 2 selected sections");
  await expect(approve).toBeEnabled();
  await selection("Care needs").uncheck();
  await selection("Mobility").uncheck();
  await expect(approve).toBeDisabled();

  // Prove the real parent editor was not left busy or otherwise unusable.
  const manualPreference = "Synthetic manual preference after cancellation.";
  await page.getByLabel("Preferences", { exact: true }).fill(manualPreference);
  await save.click();
  await expect.poll(() => care.client.preferences).toBe(manualPreference);
  await expect(save).toBeEnabled();
  await page.reload();
  for (const [key, label] of Object.entries(careFields))
    await expect(page.getByLabel(label, { exact: true }))
      .toHaveValue(key === "preferences" ? manualPreference : initialValues[key]);
  expect(care.writes).toHaveLength(1);
  expect(care.writes[0].path).toBe("/api/clients/1");
  expect(care.approvalRequests).toEqual([]);
  expect(care.draft).toEqual(initialDraft);
  expect(care.profileVersion).toBe(initialProfileVersion);
});

test("direct manager approval updates all eight fields, preserves existing instructions and survives a reload", async ({ page, care }) => {
  care.change({ careNeeds: "Synthetic existing reviewed instruction." });
  care.holdApproval = true;
  await care.open();
  await expect(page.getByText("Synthetic separate profile proposal.", { exact: true })).toHaveCount(0);
  await expect(page.getByRole("checkbox", { name: "Approve About me (care profile)" })).toHaveCount(0);
  for (const label of Object.values(careFields))
    await page.getByRole("checkbox", { name: `Approve ${label} (staff-facing care details)`, exact: true }).check();
  page.once("dialog", d => d.accept());
  await page.getByTestId("button-approve-document-draft").click();
  await expect.poll(() => care.writes.length).toBe(1);
  await expect(page.getByRole("button", { name: "Save details", exact: true })).toBeDisabled();
  await expect(page.getByLabel("Care needs", { exact: true })).toBeDisabled();
  care.releaseApproval();
  for (const [key, label] of Object.entries(careFields))
    await expect(page.getByLabel(label, { exact: true })).toHaveValue(new RegExp(`Synthetic sourced ${key} proposal`));
  await expect(page.getByLabel("Care needs", { exact: true })).toHaveValue(/^Synthetic existing reviewed instruction/);
  await expect(page.getByLabel("Review date", { exact: true })).toHaveValue("");
  await expect(page.getByLabel("Name", { exact: true })).toHaveValue("Synthetic care detail client");
  await expect(page.getByRole("status").filter({ hasText: "Approved care-detail suggestions are saved" })).toBeVisible();
  await page.locator("section").filter({ has: page.getByRole("heading", { name: "Client details", exact: true }) })
    .screenshot({ path: "test-results/approved-care-details.png" });
  await page.reload();
  for (const [key, label] of Object.entries(careFields))
    await expect(page.getByLabel(label, { exact: true })).toHaveValue(new RegExp(`Synthetic sourced ${key} proposal`));
  expect(care.writes).toHaveLength(1);
});

test("clean forms refresh externally approved details rather than keeping stale blanks", async ({ page, care }) => {
  await care.open();
  care.change({ nutrition: "Synthetic externally approved nutrition." });
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(page.getByLabel("Nutrition", { exact: true })).toHaveValue("Synthetic externally approved nutrition.");
  await page.getByLabel("Preferences", { exact: true }).fill("Synthetic manual preference.");
  await page.getByRole("button", { name: "Save details", exact: true }).click();
  await expect.poll(() => care.client.preferences).toBe("Synthetic manual preference.");
  expect(care.client.nutrition).toBe("Synthetic externally approved nutrition.");
});

test("dirty forms preserve edits and block destructive saves or approvals after external changes", async ({ page, care }) => {
  await care.open();
  await page.getByLabel("Preferences", { exact: true }).fill("Synthetic unsaved preference.");
  await expect(page.getByRole("checkbox", { name: "Approve Nutrition (staff-facing care details)" })).toBeDisabled();
  care.change({ nutrition: "Synthetic new approved instruction." });
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(page.getByRole("alert").filter({ hasText: "Client details changed elsewhere" })).toBeVisible();
  await expect(page.getByLabel("Preferences", { exact: true })).toHaveValue("Synthetic unsaved preference.");
  await expect(page.getByRole("button", { name: "Save details", exact: true })).toBeDisabled();
  expect(care.writes).toHaveLength(0);
  page.once("dialog", d => d.accept());
  await page.getByRole("button", { name: "Discard edits and load latest details" }).click();
  await expect(page.getByLabel("Nutrition", { exact: true })).toHaveValue("Synthetic new approved instruction.");
  await expect(page.getByLabel("Preferences", { exact: true })).toHaveValue("");
  await expect(page.getByRole("button", { name: "Save details", exact: true })).toBeEnabled();
});

test("conditional saves catch changes before polling and preserve the unsaved text", async ({ page, care }) => {
  await care.open();
  await page.getByLabel("Care needs", { exact: true }).fill("Synthetic unsaved care edit.");
  care.change({ careNeeds: "Synthetic concurrent sourced care." });
  await page.getByRole("button", { name: "Save details", exact: true }).click();
  await expect(page.getByRole("alert").filter({ hasText: "Your edits were not saved" })).toBeVisible();
  await expect(page.getByLabel("Care needs", { exact: true })).toHaveValue("Synthetic unsaved care edit.");
  expect(care.client.careNeeds).toBe("Synthetic concurrent sourced care.");
  await expect(page.getByRole("button", { name: "Save details", exact: true })).toBeDisabled();
  // Returning local text to its old baseline must not hide conflict recovery.
  await page.getByLabel("Care needs", { exact: true }).fill("");
  await expect(page.getByRole("button", { name: "Discard edits and load latest details" })).toBeVisible();
});

test("scan and draft processing never populate manual values or invent a review date", async ({ page, care }) => {
  care.change({ mobility: "Synthetic manual mobility." });
  care.draft = { ...care.draft, status: "blocked", error: "Synthetic PDF quarantined pending clean scan." };
  await care.open();
  await expect(page.getByText("Synthetic PDF quarantined pending clean scan.")).toBeVisible();
  await expect(page.getByLabel("Mobility", { exact: true })).toHaveValue("Synthetic manual mobility.");
  await expect(page.getByLabel("Nutrition", { exact: true })).toHaveValue("");
  care.draft = { ...care.draft, status: "running", error: null };
  await page.getByRole("button", { name: "Refresh draft status" }).click();
  await expect(page.getByTestId("button-approve-document-draft")).toHaveCount(0);
  await page.getByLabel("Review date", { exact: true }).fill("2026-10-01");
  await page.getByRole("button", { name: "Save details", exact: true }).click();
  await expect.poll(() => care.client.reviewDate).toBe("2026-10-01");
  expect(care.client.mobility).toBe("Synthetic manual mobility.");
  expect(care.writes).toHaveLength(1);
});

test("successive manual saves keep text typed during a delayed save and do not resurrect old blanks", async ({ page, care }) => {
  care.holdSave = true;
  await care.open();
  await page.getByLabel("Care needs", { exact: true }).fill("Synthetic first edit.");
  await page.getByRole("button", { name: "Save details", exact: true }).click();
  await expect.poll(() => care.writes.length).toBe(1);
  await page.getByLabel("Care needs", { exact: true }).fill("Synthetic later edit.");
  care.releaseSave();
  await expect.poll(() => care.client.careNeeds).toBe("Synthetic first edit.");
  await expect(page.getByRole("button", { name: "Save details", exact: true })).toBeEnabled();
  await expect(page.getByLabel("Care needs", { exact: true })).toHaveValue("Synthetic later edit.");
  await page.getByRole("button", { name: "Save details", exact: true }).click();
  await expect.poll(() => care.client.careNeeds).toBe("Synthetic later edit.");
  await page.reload();
  await expect(page.getByLabel("Care needs", { exact: true })).toHaveValue("Synthetic later edit.");
});

test("staff never receive the manager draft controls and absent links are not inferred", async ({ page, care }) => {
  care.role = "staff";
  await care.open();
  await expect(page.getByTestId("client-document-draft")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Save details", exact: true })).toHaveCount(0);
  care.role = "admin"; care.linked = false;
  await page.reload();
  await expect(page.getByText("No profile is explicitly linked", { exact: false })).toBeVisible();
  await expect(page.getByTestId("client-document-draft")).toHaveCount(0);
  expect(care.writes).toHaveLength(0);
});