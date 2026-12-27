import { test as base, expect } from "@playwright/test";

export const profileId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
export const documentId = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
export const endpoint = `/api/client-profiles/${profileId}/cross-check`;
export const heading = "Overall client KLOE cross-reference · manager review draft";
export const hash = "1234567890abcdef".repeat(4);

const sourceIds = {
  feedback: [11], spotChecks: [21], audits: [31], familySurveys: [41],
  responsiveCare: [51], carePlans: [61], sourceDocuments: [],
};
export const candidates = {
  feedback: [{ id: 11, label: "Saved feedback" }, { id: 12, label: "Additional feedback" }],
  spotChecks: [{ id: 21, label: "Saved visit spot check" }],
  audits: [{ id: 31, label: "Included uncited monthly audit" }],
  familySurveys: [{ id: 41, label: "Saved family survey" }],
  responsiveCare: [{ id: 51, label: "Saved responsive care" }],
  carePlans: [{ id: 61, label: "Selected historical plan", scanStatus: "clean", scanInProgress: false, scanRetryAvailable: false },
    { id: 62, label: "Automatic current plan", scanStatus: "clean", scanInProgress: false, scanRetryAvailable: false }],
  sourceDocuments: [{ id: documentId, label: "Automatic clean PDF", scanStatus: "clean",
    scanInProgress: false, scanRetryAvailable: false, extractionError: null as string | null }],
  careClientLinked: true, currentCarePlanId: 62,
  questions: ["S1", "E1", "C1", "R1", "W1"].map((code, index) => ({
    id: index + 1, kloeId: index + 101, label: `${code} · Fixture question`,
  })),
};

export function readyReview() {
  const refs = [`profile:${profileId}`, "care-client:71", "feedback:11", "spot:21",
    "audit:31", "family:41", "responsive:51", "care-plan:61", "care-plan:62", `document:${documentId}`];
  const finding = (kloeQuestionId: number | null, sourceRefs: string[], summary: string) => ({
    type: "supported", summary, sourceRefs, kloeQuestionId,
    sourceHashes: Object.fromEntries(sourceRefs.map(ref => [ref, hash])),
  });
  return {
    enabled: true, acknowledgedAt: "2026-09-01T12:00:00Z", acknowledgedBy: "fixture",
    version: 1, consentVersion: 2, requiredConsentVersion: 2,
    sourceIds: structuredClone(sourceIds), status: "ready", stale: false, error: null as string | null,
    analysedAt: "2026-09-01T12:00:00Z", model: "isolated-fixture",
    fingerprint: hash, profileVersion: 1,
    comparisonBlocker: null as string | null,
    comparedSources: refs.map(ref => ({ ref, sha256: hash })),
    findings: [
      finding(1, ["feedback:11", "spot:21"], "Safe first suggestion"),
      finding(1, [`document:${documentId}`], "Safe second suggestion"),
      finding(2, ["family:41"], "Effective suggestion"),
      finding(4, ["responsive:51"], "Responsive suggestion"),
      finding(null, ["care-plan:61"], "General suggestion"),
      finding(999, ["care-plan:62"], "Unknown question suggestion"),
    ],
  };
}

type Fixture = {
  review: ReturnType<typeof readyReview>;
  candidates: typeof candidates;
  writes: Record<string, unknown>[];
  scans: string[];
  retries: number;
};

export const test = base.extend<{ comparison: Fixture }>({
  comparison: async ({ page }, use) => {
    const state: Fixture = { review: readyReview(), candidates: structuredClone(candidates), writes: [], scans: [], retries: 0 };
    const unexpected: string[] = [];
    const errors: string[] = [];
    page.on("pageerror", error => errors.push(error.message));
    await page.route("**/api/**", async route => {
      const path = new URL(route.request().url()).pathname;
      if (path === `${endpoint}/candidates` && route.request().method() === "GET") {
        await route.fulfill({ json: state.candidates });
      } else if (path === endpoint && ["GET", "PUT"].includes(route.request().method())) {
        if (route.request().method() === "PUT") {
          const body = route.request().postDataJSON();
          state.writes.push(body);
          state.review = {
            ...state.review, version: state.review.version + 1,
            sourceIds: { ...state.review.sourceIds, feedback: body.feedbackIds },
            comparedSources: state.review.comparedSources.filter(source => !source.ref.startsWith("feedback:"))
              .concat(body.feedbackIds.map((id: number) => ({ ref: `feedback:${id}`, sha256: hash }))),
          };
        }
        await route.fulfill({ json: state.review });
      } else if (path === `${endpoint}/retry` && route.request().method() === "POST") {
        state.retries++;
        state.review = { ...state.review, status: "ready", stale: false, error: null, comparisonBlocker: null };
        await route.fulfill({ json: state.review });
      } else if (path === `/api/client-profiles/${profileId}/source-documents/${documentId}/scan` &&
          route.request().method() === "POST") {
        state.scans.push(documentId);
        Object.assign(state.candidates.sourceDocuments[0], { scanStatus: "pending", scanInProgress: true, scanRetryAvailable: false });
        await route.fulfill({ json: {} });
      } else {
        unexpected.push(`${route.request().method()} ${path}`);
        await route.fulfill({ status: 500, json: { error: "Unexpected isolated fixture request" } });
      }
    });
    // Test-only HTML is intercepted, never written to the application's public
    // routes. Vite loads the actual production component, not a copied renderer.
    await page.route("**/__e2e_client_cross_check", route => route.fulfill({
      contentType: "text/html",
      body: `<html><body><div id="root"></div><script type="module">
        import RefreshRuntime from '/@react-refresh';
        RefreshRuntime.injectIntoGlobalHook(window);
        window.$RefreshReg$ = () => {};
        window.$RefreshSig$ = () => (type) => type;
        window.__vite_plugin_react_preamble_installed__ = true;
         const React = (await import('/node_modules/.vite/deps/react.js')).default;
         const { createRoot } = (await import('/node_modules/.vite/deps/react-dom_client.js')).default;
        const { ClientCrossCheck } = await import('/src/components/ClientCrossCheck.tsx');
        createRoot(document.getElementById('root')).render(React.createElement(ClientCrossCheck,
          { id: '${profileId}', status: 'reviewed', disabled: false, profileVersion: 1 }));
      </script></body></html>`,
    }));
    try {
      await page.goto("/__e2e_client_cross_check");
      await expect(page.getByRole("heading", { name: heading })).toBeVisible();
      await use(state);
      expect(unexpected, "no fixture request reaches real APIs").toEqual([]);
      expect(errors, "production component renders without browser errors").toEqual([]);
    } finally {
      await page.unrouteAll({ behavior: "wait" });
    }
  },
});
export { expect };