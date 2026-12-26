import { test, expect } from "@playwright/test";
import type { Audit, AuditDraft, AuditDraftWorkspace, AuditDraftEdit } from "@workspace/api-client-react";

const source = { ref: "evidence:1", hash: "original-source-sha256", label: "Synthetic evidence", href: "/evidence" };
const draft: AuditDraft = { id: 91, status: "draft", revision: 0, title: "AI evidence review — manager review record",
  notes: "Suggestions only, not an inspection or care outcome.", auditId: null, createdAt: "2026-01-01T10:00:00Z",
  provenance: { reviewKey: "review-key", fingerprint: "review-fingerprint", reviewedAt: "2026-01-01T09:00:00Z",
    sources: [source], exclusions: [{ label: "Demo data", reason: "Not real evidence" }] },
  findings: [{ key: "finding-key", title: "Investigate missing evidence", detail: "Check supporting source.",
    selected: true, kloeId: 1, suggestionType: "missing_evidence", originalSummary: "Check supporting source.", sources: [source] }] };
const workspace = (): AuditDraftWorkspace => ({ enabled: false, settingsVersion: 0, eligible: true,
  reviewStatus: "ready", message: "Current completed review available.", currentReviewKey: "review-key", drafts: [] });

test("manager opts in, edits, cancels then approves and opens saved review with manual follow-up", async ({ page }) => {
  let state = workspace(), saved = structuredClone(draft);
  let audits: Audit[] = [], decisions = 0;
  await page.route("**/api/**", async route => {
    const path = new URL(route.request().url()).pathname;
    const method = route.request().method();
    if (path === "/api/auth/user") return route.fulfill({ json: { user: { id: "synthetic", role: "admin" } } });
    if (path === "/api/auth/staff") return route.fulfill({ json: { staff: [] } });
    if (path === "/api/audit-drafts") {
      if (method === "PUT") {
        expect(route.request().postDataJSON()).toEqual({ enabled: true, version: 0 });
        state = { ...state, enabled: true, settingsVersion: 1, drafts: [saved] };
      }
      return route.fulfill({ json: state });
    }
    if (path === "/api/audit-drafts/91") {
      const body = route.request().postDataJSON();
      if (method === "PATCH") {
        const edit = body as AuditDraftEdit;
        expect(edit.findings[0]).not.toHaveProperty("sources");
        saved = { ...saved, title: edit.title, notes: edit.notes, revision: saved.revision + 1,
          findings: saved.findings.map((f, i) => ({ ...f, ...edit.findings[i] })) };
      } else {
        expect(body).toEqual({ decision: "approve", revision: 1 }); decisions++;
        saved = { ...saved, status: "approved", revision: 2, auditId: 101 };
        audits = [{ id: 101, title: saved.title, notes: saved.notes, auditDate: null,
          recordKind: "ai_evidence_review", provenance: saved.provenance, overallRating: null,
          createdAt: saved.createdAt, updatedAt: saved.createdAt }];
      }
      state.drafts = [saved];
      return route.fulfill({ json: saved });
    }
    if (path === "/api/audits") return route.fulfill({ json: audits });
    if (path === "/api/audits/101/findings") return route.fulfill({ json: [{
      id: 102, auditId: 101, kloeId: 1, title: saved.findings[0].title, detail: saved.findings[0].detail,
      findingType: "observation", aiSuggestion: true, sourceCitations: [source], actions: [], kloeCode: "S1",
      createdAt: saved.createdAt, updatedAt: saved.createdAt,
    }] });
    if (["/api/kloes", "/api/documents", "/api/evidence"].includes(path)) return route.fulfill({ json: [] });
    return route.fulfill({ status: 404, json: { error: `Unexpected request ${path}` } });
  });
  await page.goto("/audits");
  await expect(page.getByTestId("section-audit-drafts")).toBeVisible();
  await page.getByTestId("checkbox-auto-audit-drafts").click();
  await expect(page.getByTestId("checkbox-auto-audit-drafts")).toBeChecked();
  await page.getByTestId("button-review-draft-91").click();
  await page.getByTestId("input-audit-draft-title").fill("Manager evidence review");
  await expect(page.getByTestId("button-approve-audit-draft")).toBeDisabled();
  await page.getByTestId("button-save-audit-draft").click();
  await expect(page.getByTestId("button-approve-audit-draft")).toBeEnabled();
  await page.screenshot({ path: "../../screenshots/audit-draft-manager-review.png", fullPage: true });
  await page.getByTestId("button-approve-audit-draft").click();
  await page.getByTestId("button-cancel-audit-decision").click();
  expect(decisions).toBe(0);
  await page.getByTestId("button-approve-audit-draft").click();
  await page.getByTestId("button-confirm-audit-decision").click();
  await page.getByTestId("button-open-saved-audit").click();
  await expect(page.getByRole("heading", { name: "KLOE suggestions and manual follow-up" })).toBeVisible();
  await expect(page.getByText("AI suggestion recorded by a manager")).toBeVisible();
  await expect(page.getByRole("button", { name: "Add follow-up action" })).toBeVisible();
  await expect(page.getByText("Recorded inspection judgement", { exact: true })).toHaveCount(0);
  await expect(page.getByText("Inspection date", { exact: true })).toHaveCount(0);
  await expect(page.getByText("Original source SHA-256: original-source-sha256").last()).toBeVisible();
  expect(decisions).toBe(1);
  await page.reload();
  await expect(page.getByTestId("button-open-approved-91")).toBeVisible();
});

test("unavailable review and staff restrictions show no private drafting controls", async ({ page }) => {
  let role = "admin", draftRequests = 0;
  await page.route("**/api/**", async route => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/api/auth/user") return route.fulfill({ json: { user: { id: "synthetic", role } } });
    if (path === "/api/auth/staff") return route.fulfill({ json: { staff: [] } });
    if (path === "/api/audit-drafts") {
      draftRequests++;
      return route.fulfill({ json: { ...workspace(), eligible: false, reviewStatus: "off", currentReviewKey: null,
        message: "A current manager-consented whole-service review is required." } });
    }
    if (path === "/api/audits") return route.fulfill({ json: [] });
    return route.fulfill({ status: 404, json: {} });
  });
  await page.goto("/audits");
  await expect(page.getByTestId("status-audit-review")).toContainText("not ready");
  await expect(page.getByTestId("link-service-review")).toBeVisible();
  await expect(page.getByTestId("button-approve-audit-draft")).toHaveCount(0);
  role = "staff";
  const before = draftRequests;
  await page.reload();
  await expect(page.getByRole("alert")).toContainText("available to managers only");
  await expect(page.getByTestId("checkbox-auto-audit-drafts")).toHaveCount(0);
  expect(draftRequests).toBe(before);
});

test("reject retries safely after a lost response; polling does not recreate the rejected draft", async ({ page }) => {
  let saved = structuredClone(draft), decisions = 0;
  await page.route("**/api/**", async route => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/api/auth/user") return route.fulfill({ json: { user: { id: "synthetic", role: "admin" } } });
    if (path === "/api/auth/staff") return route.fulfill({ json: { staff: [] } });
    if (path === "/api/audits") return route.fulfill({ json: [] });
    if (path === "/api/audit-drafts") return route.fulfill({ json: { ...workspace(), enabled: true, drafts: [saved] } });
    if (path === "/api/audit-drafts/91") {
      expect(route.request().postDataJSON().decision).toBe("reject");
      decisions++;
      saved = { ...saved, status: "rejected", revision: 1 };
      if (decisions === 1) return route.abort("failed");
      return route.fulfill({ json: saved });
    }
    return route.fulfill({ status: 404, json: {} });
  });
  await page.goto("/audits");
  await page.getByTestId("button-review-draft-91").click();
  await page.getByTestId("button-reject-audit-draft").click();
  await page.getByTestId("button-confirm-audit-decision").click();
  await expect(page.getByText("Draft not saved", { exact: true })).toBeVisible();
  await page.getByTestId("button-confirm-audit-decision").click();
  await expect(page.getByRole("dialog")).toContainText("rejected");
  expect(decisions).toBe(2);
  await page.reload();
  await expect(page.getByTestId("card-audit-draft-91")).toContainText("rejected");
  await expect(page.getByTestId("button-open-approved-91")).toHaveCount(0);
});

test("page polling discovers a newly ready review and disables approval when that review becomes stale", async ({ page }) => {
  let polls = 0;
  await page.clock.install();
  await page.route("**/api/**", async route => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/api/auth/user") return route.fulfill({ json: { user: { id: "synthetic", role: "admin" } } });
    if (path === "/api/auth/staff") return route.fulfill({ json: { staff: [] } });
    if (path === "/api/audits") return route.fulfill({ json: [] });
    if (path === "/api/audit-drafts") {
      polls++;
      return route.fulfill({ json: { ...workspace(), enabled: true,
        eligible: polls === 2, currentReviewKey: polls === 2 ? "review-key" : null,
        reviewStatus: polls === 1 ? "running" : "ready",
        drafts: polls > 1 ? [draft] : [], message: polls > 2 ? "Evidence changed; complete a fresh review." : "Review status" } });
    }
    return route.fulfill({ status: 404, json: {} });
  });
  await page.goto("/audits");
  await expect(page.getByTestId("status-audit-review")).toContainText("running");
  await expect(page.getByTestId("button-review-draft-91")).toHaveCount(0);
  await page.clock.runFor(15001);
  await page.getByTestId("button-review-draft-91").click();
  await expect(page.getByTestId("button-approve-audit-draft")).toBeEnabled();
  await page.clock.runFor(15001);
  await expect(page.getByTestId("button-approve-audit-draft")).toBeDisabled();
  await expect(page.getByRole("dialog")).toContainText("approval is blocked");
  await expect(page.getByTestId("button-reject-audit-draft")).toBeEnabled();
});