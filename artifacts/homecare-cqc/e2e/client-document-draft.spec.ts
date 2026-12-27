import { test, expect, draftResponse, endpoint, expectPrivate, flag, interrupted, retryRejected, sourceRef, suggestion } from "./client-document-draft-fixture";

test("persisted extraction progress survives reload and advances by polling without restarting", async ({ page, draft }) => {
  await draft.open();
  await expect(page.getByRole("status").filter({ hasText: "Draft progress:" }))
    .toHaveText("Draft progress: 2 of 4 passes completed · Extracting sources");
  await expectPrivate(page);
  const readsBeforeReload = draft.reads;
  await page.reload();
  await expect(page.getByRole("status").filter({ hasText: "Draft progress:" }))
    .toHaveText("Draft progress: 2 of 4 passes completed · Extracting sources");
  expect(draft.reads).toBeGreaterThan(readsBeforeReload);
  await expectPrivate(page);
  draft.response = draftResponse({ completedPasses: 3 });
  await page.clock.runFor(1000);
  await expect(page.getByRole("status").filter({ hasText: "Draft progress:" }))
    .toHaveText("Draft progress: 3 of 4 passes completed · Extracting sources");
  await expectPrivate(page);
  expect(draft.writes).toEqual([]);
});

test("synthesis stays private through reload and only a completed ready draft exposes review controls", async ({ page, draft }) => {
  draft.response = draftResponse({ completedPasses: 3, phase: "synthesizing" });
  await draft.open();
  for (const reload of [false, true]) {
    if (reload) await page.reload();
    await expect(page.getByRole("status").filter({ hasText: "Status:" }))
      .toHaveText("Status: Synthesizing private draft for review");
    await expect(page.getByRole("status").filter({ hasText: "Draft progress:" }))
      .toHaveText("Draft progress: 3 of 4 passes completed · Final synthesis");
    await expectPrivate(page);
  }
  draft.response = draftResponse({ status: "ready", phase: "complete", completedPasses: 4 });
  await page.clock.runFor(1000);
  await expect(page.getByText(suggestion, { exact: true })).toBeVisible();
  await expect(page.getByText(flag, { exact: false })).toBeVisible();
  await expect(page.getByRole("list", { name: "Source references" })).toHaveCount(2);
  await expect(page.getByRole("checkbox")).toHaveCount(1);
  await expect(page.getByTestId("button-approve-document-draft")).toBeDisabled();
  await page.getByRole("checkbox").check();
  await expect(page.getByTestId("button-approve-document-draft")).toBeEnabled();
  await expect(page.getByRole("button", { name: "Reject this draft" })).toBeVisible();
  await expect(page.getByRole("status").filter({ hasText: "Draft progress:" })).toHaveCount(0);
  expect(draft.writes).toEqual([]);
});

test("ambiguous interruption requires one explicit versioned retry and preserves completed passes", async ({ page, draft }) => {
  draft.response = draftResponse({ status: "failed", error: interrupted });
  draft.holdRetry = true;
  await draft.open();
  await page.reload();
  await expect(page.getByRole("alert")).toHaveText(interrupted);
  await expect(page.getByRole("status").filter({ hasText: "Draft progress:" }))
    .toHaveText("Draft progress: 2 of 4 passes completed · Extracting sources · Completed passes are saved; retry to resume");
  await expectPrivate(page);
  const reads = draft.reads;
  await page.clock.runFor(15000);
  await expect.poll(() => draft.reads).toBeGreaterThan(reads);
  await expect(page.getByRole("alert")).toHaveText(interrupted);
  expect(draft.writes).toEqual([]);
  const retry = page.getByRole("button", { name: "Retry draft generation" });
  await retry.click();
  await expect(retry).toBeDisabled();
  await expect(page.getByRole("button", { name: "Refresh draft status" })).toBeDisabled();
  expect(draft.writes).toEqual([{ method: "POST", path: `${endpoint}/retry`, body: { version: 12 } }]);
  await expectPrivate(page);
  draft.releaseRetry();
  await expect(page.getByRole("status").filter({ hasText: "Status:" }))
    .toHaveText("Status: Extracting source documents for private draft");
  await expect(page.getByRole("status").filter({ hasText: "Draft progress:" }))
    .toHaveText("Draft progress: 2 of 4 passes completed · Extracting sources");
  await expect(page.getByRole("alert")).toHaveCount(0);
  await expect(retry).toHaveCount(0);
  await page.reload();
  await expect(page.getByRole("status").filter({ hasText: "Draft progress:" }))
    .toHaveText("Draft progress: 2 of 4 passes completed · Extracting sources");
  await expectPrivate(page);
  expect(draft.writes).toHaveLength(1);
});

for (const outcome of ["rejected", "response-lost"] as const) {
  test(`${outcome} retry clears actionable state and recovers by GET without repeating POST`, async ({ page, draft }) => {
    draft.response = draftResponse({ status: "failed", error: interrupted });
    draft.retryOutcome = outcome;
    draft.retryResponse = draftResponse({ version: 13, completedPasses: 3, phase: "synthesizing" });
    draft.holdRetry = true;
    await draft.open();
    const retry = page.getByRole("button", { name: "Retry draft generation", exact: true });
    await retry.click();
    await expect(retry).toBeDisabled();
    await expect(page.getByRole("button", { name: "Refresh draft status", exact: true })).toBeDisabled();
    const expectedWrites = [{ method: "POST", path: `${endpoint}/retry`, body: { version: 12 } }];
    expect(draft.writes).toEqual(expectedWrites);
    draft.releaseRetry();

    const alert = page.getByRole("alert");
    await expect(alert).toHaveText(`${outcome === "rejected" ? retryRejected : "Failed to fetch"} Refresh`);
    const refresh = alert.getByRole("button", { name: "Refresh", exact: true });
    await expect(refresh).toBeEnabled();
    await expect(retry).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Turn off automatic drafts" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Refresh draft status", exact: true })).toHaveCount(0);
    await expect(page.getByRole("status")).toHaveCount(0);
    await expectPrivate(page);

    // Even across polling intervals, an unknown mutation outcome must not
    // cause either automatic retry or a stale actionable draft to reappear.
    const readsAfterFailure = draft.reads;
    await page.clock.runFor(30000);
    expect(draft.reads).toBe(readsAfterFailure);
    expect(draft.writes).toEqual(expectedWrites);
    await expect(refresh).toBeEnabled();
    await refresh.click();
    await expect(page.getByText("Loading document draft status…")).toHaveCount(0);
    expect(draft.reads).toBe(readsAfterFailure + 1);
    await expect(refresh).toHaveCount(0);
    if (outcome === "rejected") {
      // A rejected retry did not mutate the saved progress.
      await expect(alert).toHaveText(interrupted);
      await expect(retry).toBeEnabled();
      await expect(page.getByRole("status").filter({ hasText: "Draft progress:" }))
        .toHaveText("Draft progress: 2 of 4 passes completed · Extracting sources · Completed passes are saved; retry to resume");
    } else {
      await expect(alert).toHaveCount(0);
      await expect(retry).toHaveCount(0);
      await expect(page.getByRole("status").filter({ hasText: "Status:" }))
        .toHaveText("Status: Synthesizing private draft for review");
      await expect(page.getByRole("status").filter({ hasText: "Draft progress:" }))
        .toHaveText("Draft progress: 3 of 4 passes completed · Final synthesis");
    }
    await expectPrivate(page);
    await page.clock.runFor(15000);
    await expect.poll(() => draft.reads).toBeGreaterThan(readsAfterFailure + 1);
    await expectPrivate(page);
    expect(draft.writes).toEqual(expectedWrites);
  });
}

test("cancelling approval preserves the profile and review selections without writes or invalidation", async ({ page, draft }) => {
  const carePlanSuggestion = "SYNTHETIC proposed care-plan addition";
  const routineSuggestion = "SYNTHETIC proposed daily-routine addition";
  draft.response = draftResponse({
    status: "ready", phase: "complete", completedPasses: 4,
    suggestions: [
      { section: "aboutMe", text: suggestion, sourceRefs: [sourceRef] },
      { section: "carePlan", text: carePlanSuggestion, sourceRefs: [sourceRef] },
      { section: "dailyRoutines", text: routineSuggestion, sourceRefs: [sourceRef] },
    ],
  });
  draft.profile.sections.aboutMe = "Synthetic existing about-me text";
  draft.profile.sections.carePlan = "Synthetic existing care-plan text";
  draft.profile.sections.dailyRoutines = "Synthetic existing daily routines";
  const initialProfile = structuredClone(draft.profile);
  const initialDraft = structuredClone(draft.response);
  // Use the observable parent, not the harness that throws on application:
  // an accidental onApplied must be detected even if production catches it.
  draft.acceptApproval = true;
  await draft.open();
  const approve = page.getByTestId("button-approve-document-draft");
  const aboutMe = page.getByRole("checkbox", { name: "Approve About me (care profile)", exact: true });
  const carePlan = page.getByRole("checkbox", { name: "Approve Care plan (care profile)", exact: true });
  const routines = page.getByRole("checkbox", { name: "Approve Daily routines (care profile)", exact: true });
  await expect(approve).toBeDisabled();
  await expect(page.getByTestId("displayed-profile")).toHaveText(JSON.stringify(initialProfile));
  await expect(page.getByTestId("applied-profiles")).toHaveText("[]");
  await expect(page.getByTestId("revision-invalidations")).toHaveText("0");
  expect(draft.revisionReads).toBe(0);
  await aboutMe.check();
  await carePlan.check();
  await expect(approve).toHaveText("Apply 2 selected sections");
  await expect(approve).toBeEnabled();

  let confirmations = 0;
  page.on("dialog", async dialog => {
    confirmations++;
    expect(dialog.type()).toBe("confirm");
    expect(dialog.message()).toContain("Apply 2 reviewed suggestions to this client's profile?");
    await dialog.dismiss();
  });
  await approve.click();

  for (const step of ["cancelled", "polled"] as const) {
    if (step === "polled") {
      const readsBefore = draft.reads;
      await page.clock.runFor(15000);
      await expect.poll(() => draft.reads).toBeGreaterThan(readsBefore);
    }
    await expect(page.getByRole("status").filter({ hasText: "Status:" }))
      .toHaveText("Status: Ready for manager review");
    await expect(page.getByRole("alert")).toHaveCount(0);
    await expect(page.getByTestId("displayed-profile")).toHaveText(JSON.stringify(initialProfile));
    await expect(page.getByTestId("applied-profiles")).toHaveText("[]");
    await expect(page.getByTestId("approval-pending")).toHaveText("false");
    await expect(page.getByTestId("revision-invalidations")).toHaveText("0");
    await expect(aboutMe).toBeChecked();
    await expect(carePlan).toBeChecked();
    await expect(routines).not.toBeChecked();
    for (const checkbox of [aboutMe, carePlan, routines]) await expect(checkbox).toBeEnabled();
    for (const text of [suggestion, carePlanSuggestion, routineSuggestion]) {
      await expect(page.getByText(text, { exact: true })).toBeVisible();
    }
    await expect(page.getByText(flag, { exact: false })).toBeVisible();
    await expect(page.getByRole("list", { name: "Source references" })).toHaveCount(4);
    await expect(approve).toHaveText("Apply 2 selected sections");
    await expect(approve).toBeEnabled();
    await expect(page.getByRole("button", { name: "Reject this draft", exact: true })).toBeEnabled();
    expect(confirmations).toBe(1);
    expect(draft.writes).toEqual([]);
    expect(draft.profileWrites).toEqual([]);
    expect(draft.revisionReads).toBe(0);
    expect(draft.profile).toEqual(initialProfile);
    expect(draft.response).toEqual(initialDraft);
  }
  // The manager can still revise their choices without approving anything.
  await carePlan.uncheck();
  await expect(approve).toHaveText("Apply 1 selected section");
  await carePlan.check();
  await expect(approve).toHaveText("Apply 2 selected sections");
  expect(draft.writes).toEqual([]);
});

test("successful approval applies only selected sections once, clears review and invalidates profile revisions", async ({ page, draft }) => {
  const carePlanSuggestion = "SYNTHETIC reviewed care-plan addition";
  const unselectedSuggestion = "SYNTHETIC unapproved daily-routine addition";
  draft.response = draftResponse({
    status: "ready", phase: "complete", completedPasses: 4,
    suggestions: [
      { section: "aboutMe", text: suggestion, sourceRefs: [sourceRef] },
      { section: "carePlan", text: carePlanSuggestion, sourceRefs: [sourceRef] },
      { section: "dailyRoutines", text: unselectedSuggestion, sourceRefs: [sourceRef] },
    ],
  });
  draft.profile.sections.aboutMe = "Synthetic existing about-me text";
  draft.profile.sections.carePlan = "Synthetic existing care-plan text";
  draft.profile.sections.dailyRoutines = "Synthetic existing daily routines";
  const initialProfile = structuredClone(draft.profile);
  draft.acceptApproval = true;
  draft.holdApproval = true;
  await draft.open();
  const displayedProfile = page.getByTestId("displayed-profile");
  const appliedProfiles = page.getByTestId("applied-profiles");
  await expect(displayedProfile).toHaveText(JSON.stringify(initialProfile));
  await expect(appliedProfiles).toHaveText("[]");
  expect(draft.revisionReads).toBe(0);

  const approve = page.getByTestId("button-approve-document-draft");
  await expect(approve).toBeDisabled();
  await page.getByRole("checkbox", { name: "Approve About me (care profile)", exact: true }).check();
  await page.getByRole("checkbox", { name: "Approve Care plan (care profile)", exact: true }).check();
  await expect(page.getByRole("checkbox", { name: "Approve Daily routines (care profile)", exact: true })).not.toBeChecked();
  await expect(approve).toHaveText("Apply 2 selected sections");
  let confirmations = 0;
  page.on("dialog", async dialog => {
    confirmations++;
    expect(dialog.type()).toBe("confirm");
    expect(dialog.message()).toContain("Apply 2 reviewed suggestions");
    await dialog.accept();
  });
  await approve.click();
  const expectedWrites = [{
    method: "POST", path: `${endpoint}/approve`,
    body: { version: 12, profileVersion: 7, sections: ["aboutMe", "carePlan"] },
  }];
  await expect.poll(() => draft.writes).toEqual(expectedWrites);
  await expect(approve).toBeDisabled();
  for (const checkbox of await page.getByRole("checkbox").all()) {
    await expect(checkbox).toBeDisabled();
  }
  await expect(page.getByTestId("approval-pending")).toHaveText("true");
  await expect(appliedProfiles).toHaveText("[]");
  await expect(displayedProfile).toHaveText(JSON.stringify(initialProfile));
  expect(draft.revisionReads).toBe(0);
  draft.releaseApproval();

  const expectedProfile = {
    ...initialProfile, version: 8,
    sections: {
      ...initialProfile.sections,
      aboutMe: `${initialProfile.sections.aboutMe}\n\n${suggestion}`,
      carePlan: `${initialProfile.sections.carePlan}\n\n${carePlanSuggestion}`,
    },
  };
  await expect(appliedProfiles).toHaveText(JSON.stringify([expectedProfile]));
  await expect(displayedProfile).toHaveText(JSON.stringify(expectedProfile));
  expect(draft.profile).toEqual(expectedProfile);
  await expect(page.getByTestId("approval-pending")).toHaveText("false");
  await expect(page.getByRole("status").filter({ hasText: "Status:" }))
    .toHaveText("Status: No pending proposal — the previous draft was approved or rejected. New document or profile changes can generate another.");
  await expect(page.getByRole("alert")).toHaveCount(0);
  await expectPrivate(page);
  await expect(page.getByText(carePlanSuggestion, { exact: true })).toHaveCount(0);
  await expect(page.getByText(unselectedSuggestion, { exact: true })).toHaveCount(0);
  await expect.poll(() => draft.revisionReads).toBe(1);
  await expect(page.getByTestId("revision-invalidations")).toHaveText("1");
  await expect(page.getByRole("button", { name: "Refresh draft status", exact: true })).toBeEnabled();

  // A later normal status poll must not apply text or invalidate history again.
  const readsAfterApproval = draft.reads;
  await page.clock.runFor(15000);
  await expect.poll(() => draft.reads).toBeGreaterThan(readsAfterApproval);
  await expectPrivate(page);
  await expect(appliedProfiles).toHaveText(JSON.stringify([expectedProfile]));
  await expect(displayedProfile).toHaveText(JSON.stringify(expectedProfile));
  expect(confirmations).toBe(1);
  expect(draft.revisionReads).toBe(1);
  await expect(page.getByTestId("revision-invalidations")).toHaveText("1");
  expect(draft.writes).toEqual(expectedWrites);
  expect(draft.profileWrites).toEqual([]);
});

test("explicit rejection consumes the draft once without changing the profile, including after refresh", async ({ page, draft }) => {
  draft.response = draftResponse({ status: "ready", phase: "complete", completedPasses: 4 });
  draft.profile.sections.aboutMe = "Synthetic existing manager-reviewed text";
  draft.profile.sections.carePlan = "Synthetic existing care plan";
  const initialProfile = structuredClone(draft.profile);
  const consumedDraft = { ...draft.response, status: "rejected", version: 13,
    suggestions: [], flags: [], sourceRefs: [] };
  draft.acceptApproval = true;
  draft.holdRejection = true;
  await draft.open();
  const displayedProfile = page.getByTestId("displayed-profile");
  const appliedProfiles = page.getByTestId("applied-profiles");
  await expect(displayedProfile).toHaveText(JSON.stringify(initialProfile));
  await expect(appliedProfiles).toHaveText("[]");
  await expect(page.getByText(suggestion, { exact: true })).toBeVisible();
  await expect(page.getByText(flag, { exact: false })).toBeVisible();
  await expect(page.getByRole("list", { name: "Source references" })).toHaveCount(2);
  await page.getByRole("checkbox", { name: "Approve About me (care profile)", exact: true }).check();
  const approve = page.getByTestId("button-approve-document-draft");
  await expect(approve).toBeEnabled();

  let confirmations = 0;
  page.on("dialog", async dialog => {
    confirmations++;
    expect(dialog.type()).toBe("confirm");
    expect(dialog.message()).toBe("Reject these proposed changes? No care profile text will change. New document or profile changes can generate a new draft.");
    await dialog.accept();
  });
  const reject = page.getByRole("button", { name: "Reject this draft", exact: true });
  await reject.click();
  const expectedWrites = [{ method: "POST", path: `${endpoint}/reject`, body: { version: 12 } }];
  await expect.poll(() => draft.writes).toEqual(expectedWrites);
  await expect(reject).toBeDisabled();
  await expect(approve).toBeDisabled();
  await expect(page.getByRole("checkbox")).toBeDisabled();
  await expect(page.getByTestId("approval-pending")).toHaveText("false");
  await expect(appliedProfiles).toHaveText("[]");
  await expect(displayedProfile).toHaveText(JSON.stringify(initialProfile));
  expect(draft.profile).toEqual(initialProfile);
  expect(draft.profileWrites).toEqual([]);
  draft.releaseRejection();

  const status = page.getByRole("status").filter({ hasText: "Status:" });
  for (const step of ["rejected", "refresh", "reload"] as const) {
    const readsBefore = draft.reads;
    if (step === "refresh") {
      await page.getByRole("button", { name: "Refresh draft status", exact: true }).click();
    } else if (step === "reload") {
      await page.reload();
    }
    if (step !== "rejected") await expect.poll(() => draft.reads).toBeGreaterThan(readsBefore);
    await expect(status).toHaveText(
      "Status: No pending proposal — the previous draft was approved or rejected. New document or profile changes can generate another.",
    );
    await expect(page.getByRole("alert")).toHaveCount(0);
    await expectPrivate(page);
    await expect(appliedProfiles).toHaveText("[]");
    await expect(displayedProfile).toHaveText(JSON.stringify(initialProfile));
    await expect(page.getByTestId("approval-pending")).toHaveText("false");
    expect(draft.response).toEqual(consumedDraft);
    expect(draft.profile).toEqual(initialProfile);
    expect(draft.profileWrites).toEqual([]);
    expect(draft.revisionReads).toBe(0);
    expect(draft.writes).toEqual(expectedWrites);
    expect(confirmations).toBe(1);
  }
});

test("lost approval response clears review controls and Refresh recovers without repeating approval", async ({ page, draft }) => {
  draft.response = draftResponse({ status: "ready", phase: "complete", completedPasses: 4 });
  draft.lostApprovalResponse = draftResponse({
    status: "rejected", phase: "complete", completedPasses: 4,
    version: 13, profileVersion: 8, suggestions: [], flags: [], sourceRefs: [],
  });
  await draft.open();
  await expect(page.getByText(suggestion, { exact: true })).toBeVisible();
  const approve = page.getByTestId("button-approve-document-draft");
  await expect(approve).toBeDisabled();
  await page.getByRole("checkbox").check();
  await expect(page.getByRole("checkbox")).toBeChecked();
  await expect(approve).toHaveText("Apply 1 selected section");
  await expect(approve).toBeEnabled();
  page.once("dialog", async dialog => {
    expect(dialog.type()).toBe("confirm");
    expect(dialog.message()).toContain("Apply 1 reviewed suggestion");
    await dialog.accept();
  });
  await approve.click();

  const expectedWrites = [{
    method: "POST", path: `${endpoint}/approve`,
    body: { version: 12, profileVersion: 7, sections: ["aboutMe"] },
  }];
  const alert = page.getByRole("alert");
  await expect(alert).toHaveText("Failed to fetch Refresh");
  expect(draft.writes).toEqual(expectedWrites);
  expect(draft.response).toEqual(draft.lostApprovalResponse);
  await expectPrivate(page);
  await expect(page.getByRole("status")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Refresh draft status", exact: true })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Turn off automatic drafts" })).toHaveCount(0);
  const refresh = alert.getByRole("button", { name: "Refresh", exact: true });
  await expect(refresh).toBeEnabled();

  const readsAfterFailure = draft.reads;
  await page.clock.runFor(30000);
  expect(draft.reads).toBe(readsAfterFailure);
  expect(draft.writes).toEqual(expectedWrites);
  await expectPrivate(page);
  await refresh.click();
  const recoveredStatus = page.getByRole("status").filter({ hasText: "Status:" });
  await expect(recoveredStatus).toHaveText(
    "Status: No pending proposal — the previous draft was approved or rejected. New document or profile changes can generate another.",
  );
  expect(draft.reads).toBe(readsAfterFailure + 1);
  await expect(alert).toHaveCount(0);
  await expectPrivate(page);
  expect(draft.writes).toEqual(expectedWrites);

  // Normal polling resumes, but neither polling nor remounting may replay
  // the approval that the server has already persisted.
  await page.clock.runFor(15000);
  await expect.poll(() => draft.reads).toBeGreaterThan(readsAfterFailure + 1);
  const readsBeforeReload = draft.reads;
  await page.reload();
  await expect(recoveredStatus).toContainText("No pending proposal");
  expect(draft.reads).toBeGreaterThan(readsBeforeReload);
  await expectPrivate(page);
  expect(draft.writes).toEqual(expectedWrites);
});

for (const state of [
  { status: "pending", phase: "extracting" },
  { status: "running", phase: "complete" },
  { status: "ready", phase: "synthesizing" },
] as const) {
  test(`${state.status}/${state.phase} cannot expose intermediate suggestions`, async ({ page, draft }) => {
    draft.response = draftResponse(state);
    await draft.open();
    await expectPrivate(page);
    await page.reload();
    await expect(page.getByText("Loading document draft status…")).toHaveCount(0);
    await expectPrivate(page);
    expect(draft.writes).toEqual([]);
  });
}

for (const status of ["blocked", "pending", "running"] as const) {
  test(`manual profile save remains available during ${status} scans or AI work`, async ({ page, draft }) => {
    draft.response = draftResponse({ status, phase: "extracting" });
    if (status === "blocked") {
      draft.sources = [{
        id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
        clientId: draft.profile.id, fileName: "synthetic-pending.pdf", fileSize: 100,
        contentType: "application/pdf", uploadedAt: "2026-09-01T12:00:00Z",
        scanStatus: "pending", scannedAt: null, extractionError: null,
        scanInProgress: true, scanRetryAvailable: false,
      }];
    }
    await draft.openProfile();
    const section = page.getByTestId("input-section-carePlan");
    await expect(section).toBeEnabled();
    await section.fill("Synthetic manager-verified manual update");
    await expect(page.getByTestId("button-save-client")).toBeEnabled();
    await page.getByTestId("button-save-client").click();
    await expect(page.getByTestId("status-save")).toHaveText("All changes saved");
    await expect(section).toHaveValue("Synthetic manager-verified manual update");
    expect(draft.profileWrites).toEqual([{ version: 7, sections: { carePlan: "Synthetic manager-verified manual update" } }]);
    expect(draft.profile.version).toBe(8);
    expect(draft.writes).toEqual([]);
    if (status === "blocked") {
      await expect(page.getByTestId("button-retry-source-document-scan-bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb")).toBeDisabled();
    }
  });
}

for (const operation of ["consent", "retry"] as const) {
  test(`a delayed draft ${operation} response does not lock editing or saving and cannot restore stale approvals`, async ({ page, draft }) => {
    if (operation === "consent") {
      draft.response = draftResponse({ enabled: false, consentVersion: 0, status: "off" });
      draft.holdConsent = true;
    } else {
      draft.response = draftResponse({ status: "failed", error: interrupted });
      draft.holdRetry = true;
      draft.retryResponse = draftResponse({ version: 13, status: "ready", phase: "complete" });
    }
    await draft.openProfile();
    if (operation === "consent") {
      await page.getByTestId("client-document-draft").getByRole("checkbox").check();
      await page.getByRole("button", { name: "Enable automatic drafts", exact: true }).click();
    } else {
      await page.getByRole("button", { name: "Retry draft generation", exact: true }).click();
    }
    await expect.poll(() => draft.writes.length).toBe(1);
    const section = page.getByTestId("input-section-carePlan");
    await expect(section).toBeEnabled();
    await section.fill("Synthetic manual update while AI request waits");
    await expect(page.getByTestId("button-save-client")).toBeEnabled();
    await page.getByTestId("button-save-client").click();
    await expect(page.getByTestId("status-save")).toHaveText("All changes saved");
    expect(draft.profile.version).toBe(8);
    expect(draft.profileWrites).toEqual([{ version: 7, sections: { carePlan: "Synthetic manual update while AI request waits" } }]);
    if (operation === "consent") draft.releaseConsent();
    else draft.releaseRetry();
    await expect(page.getByTestId("client-document-draft").getByRole("status").filter({ hasText: "Status:" }))
      .toHaveText("Status: Out of date — profile or document changed; do not apply");
    await expect(page.getByTestId("button-approve-document-draft")).toHaveCount(0);
    await expect(page.getByText(suggestion, { exact: true })).toHaveCount(0);
    await expect(section).toHaveValue("Synthetic manual update while AI request waits");
    await expect(section).toBeEnabled();
    expect(draft.writes).toHaveLength(1);
  });
}

test("an in-flight approval still locks the manual editor, then hydrates the approved profile", async ({ page, draft }) => {
  draft.response = draftResponse({ status: "ready", phase: "complete", completedPasses: 4 });
  draft.profile.sections.aboutMe = "Synthetic existing manager-reviewed text";
  draft.holdApproval = true;
  await draft.openProfile();
  await page.getByTestId("client-document-draft").getByRole("checkbox").check();
  page.once("dialog", dialog => dialog.accept());
  await page.getByTestId("button-approve-document-draft").click();
  await expect.poll(() => draft.writes.length).toBe(1);
  await expect(page.getByTestId("input-section-aboutMe")).toBeDisabled();
  await expect(page.getByTestId("input-client-name")).toBeDisabled();
  await expect(page.getByTestId("button-save-client")).toBeDisabled();
  await expect(page.getByTestId("status-save")).toHaveText("Applying document suggestions…");
  expect(draft.profileWrites).toEqual([]);
  draft.releaseApproval();
  await expect(page.getByTestId("input-section-aboutMe"))
    .toHaveValue(`Synthetic existing manager-reviewed text\n\n${suggestion}`);
  await expect(page.getByTestId("input-section-aboutMe")).toBeEnabled();
  await expect(page.getByTestId("status-save")).toHaveText("All changes saved");
  expect(draft.profile.version).toBe(8);
  expect(draft.writes).toEqual([{ method: "POST", path: `${endpoint}/approve`,
    body: { version: 12, profileVersion: 7, sections: ["aboutMe"] } }]);
});

test("a manual save locks only its own mutation and preserves edits on a version conflict", async ({ page, draft }) => {
  draft.response = draftResponse({ status: "running" });
  draft.holdSave = true;
  await draft.openProfile();
  const section = page.getByTestId("input-section-carePlan");
  await section.fill("Synthetic unsaved care-plan changes");
  await page.getByTestId("button-save-client").click();
  await expect.poll(() => draft.profileWrites.length).toBe(1);
  await expect(section).toBeDisabled();
  await expect(page.getByTestId("status-save")).toHaveText("Saving…");
  draft.profile = { ...draft.profile, version: 8 };
  draft.releaseSave();
  await expect(page.getByTestId("status-conflict")).toBeVisible();
  await expect(section).toBeEnabled();
  await expect(section).toHaveValue("Synthetic unsaved care-plan changes");
  await expect(page.getByTestId("button-save-client")).toBeDisabled();
  expect(draft.profileWrites).toEqual([{ version: 7, sections: { carePlan: "Synthetic unsaved care-plan changes" } }]);
  expect(draft.profile.sections.carePlan).toBe("");
});