import { test, expect, draftResponse, endpoint, sourceRef, suggestion } from "./client-document-draft-fixture";

test("About me and Care plan lead to one review panel without changing or approving unsaved text", async ({ page, draft }) => {
  draft.response = draftResponse({
    status: "ready", phase: "complete",
    suggestions: [
      { section: "aboutMe", text: suggestion, sourceRefs: [sourceRef] },
      { section: "carePlan", text: "Synthetic planned support only.", sourceRefs: [sourceRef] },
    ],
  });
  await draft.openProfile();
  const panel = page.getByTestId("client-document-draft");
  await expect(panel).toHaveCount(1);
  await page.getByTestId("input-section-aboutMe").fill("My unsaved personal preferences.");
  for (const [key, label] of [["aboutMe", "About me"], ["carePlan", "Care plan"]]) {
    await page.getByTestId(`button-document-suggestions-${key}`).click();
    await expect(panel).toBeFocused();
    await expect(page.getByTestId("text-draft-focus")).toContainText(`Generate or review ${label}`);
    await expect(panel.getByRole("checkbox").first()).toHaveAccessibleName(`Approve ${label} (care profile)`);
    await expect(panel.getByRole("checkbox").first()).not.toBeChecked();
    await expect(panel.getByRole("checkbox").first()).toBeDisabled();
    await expect(page.getByTestId("button-approve-document-draft")).toBeDisabled();
    await expect(page.getByTestId("input-section-aboutMe")).toHaveValue("My unsaved personal preferences.");
    await expect(page.getByTestId("input-section-carePlan")).toHaveValue("");
  }
  expect(draft.writes).toEqual([]);
  expect(draft.profileWrites).toEqual([]);
});

test("terminal draft offers explicit version-checked regeneration without editing the profile", async ({ page, draft }) => {
  draft.response = draftResponse({ status: "rejected", suggestions: [], flags: [], sourceRefs: [] });
  draft.retryResponse = draftResponse({ version: 13, status: "ready", phase: "complete" });
  draft.holdRetry = true;
  await draft.openProfile();
  await page.getByTestId("button-document-suggestions-aboutMe").click();
  const regenerate = page.getByTestId("button-regenerate-document-draft");
  await expect(regenerate).toBeVisible();
  expect(draft.writes).toEqual([]);
  page.once("dialog", async dialog => {
    expect(dialog.message()).toContain("all current documents");
    expect(dialog.message()).toContain("check for duplicate additions");
    await dialog.accept();
  });
  await regenerate.click();
  await expect(regenerate).toBeDisabled();
  await expect.poll(() => draft.writes).toEqual([
    { method: "POST", path: `${endpoint}/retry`, body: { version: 12 } },
  ]);
  // Generating advisory text must not lock or overwrite the manual editor.
  await page.getByTestId("input-section-aboutMe").fill("Unsaved while AI prepares suggestions.");
  draft.releaseRetry();
  await expect(page.getByText(suggestion, { exact: true })).toBeVisible();
  await expect(page.getByTestId("input-section-aboutMe")).toHaveValue("Unsaved while AI prepares suggestions.");
  await expect(page.getByTestId("button-approve-document-draft")).toBeDisabled();
  await expect(page.getByRole("checkbox", { name: "Approve About me (care profile)", exact: true })).not.toBeChecked();
  expect(draft.profileWrites).toEqual([]);
});

test("partial approval keeps remaining proposals visible and unselected after reload", async ({ page, draft }) => {
  draft.response = draftResponse({
    status: "ready", phase: "complete",
    suggestions: [
      { section: "aboutMe", text: suggestion, sourceRefs: [sourceRef] },
      { section: "carePlan", text: "Synthetic remaining care plan.", sourceRefs: [sourceRef] },
    ],
  });
  // Model the real partial-approval envelope without changing the shared
  // approval/rejection fixtures owned by the independent regression suite.
  await page.route(`**${endpoint}/approve`, async route => {
    expect(route.request().postDataJSON()).toEqual({ version: 12, profileVersion: 7, sections: ["aboutMe"] });
    draft.profile = { ...draft.profile, version: 8, sections: { ...draft.profile.sections, aboutMe: suggestion } };
    draft.response = { ...draft.response, version: 13, profileVersion: 8,
      suggestions: draft.response.suggestions.filter(item => item.section !== "aboutMe") };
    await route.fulfill({ json: { profile: draft.profile, draft: draft.response } });
  });
  await draft.openProfile();
  await page.getByRole("checkbox", { name: "Approve About me (care profile)", exact: true }).check();
  page.once("dialog", dialog => dialog.accept());
  await page.getByTestId("button-approve-document-draft").click();
  for (const reload of [false, true]) {
    if (reload) await page.reload();
    await expect(page.getByRole("checkbox", { name: "Approve About me (care profile)", exact: true })).toHaveCount(0);
    await expect(page.getByRole("checkbox", { name: "Approve Care plan (care profile)", exact: true })).not.toBeChecked();
    await expect(page.getByTestId("button-approve-document-draft")).toBeDisabled();
    await expect(page.getByTestId("input-section-aboutMe")).toHaveValue(suggestion);
    await expect(page.getByTestId("input-section-carePlan")).toHaveValue("");
    await expect(page.getByText("Synthetic remaining care plan.", { exact: true })).toBeVisible();
  }
});