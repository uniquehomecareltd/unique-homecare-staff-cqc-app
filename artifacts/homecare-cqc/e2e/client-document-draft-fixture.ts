import { test as base, expect, type Page } from "@playwright/test";
import type { Client, ClientDocumentDraft, ClientSourceDocument, ClientUpdate } from "@workspace/api-client-react";

const profileId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const profilePath = `/client-profiles/${profileId}`;
const profileEndpoint = `/api${profilePath}`;
export const endpoint = `${profileEndpoint}/document-draft`;
export const suggestion = "SYNTHETIC PRIVATE SUGGESTION — check the original source";
export const flag = "SYNTHETIC PRIVATE CONFLICT — dates differ";
export const sourceRef = "document:bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
export const interrupted = "Draft interrupted while an AI pass was in flight; its outcome is unknown. Retry explicitly to resume.";
export const retryRejected = "The draft changed before retry. Refresh to load its current version.";

export function draftResponse(overrides: Partial<ClientDocumentDraft> = {}): ClientDocumentDraft {
  return {
    enabled: true, consentVersion: 2, requiredConsentVersion: 2,
    acknowledgedAt: "2026-09-01T12:00:00Z", status: "running", error: null,
    profileVersion: 7, version: 12, phase: "extracting",
    completedPasses: 2, totalPasses: 4, retryAfterMs: 1000, generatedAt: null,
    // Deliberately nonempty even in intermediate states: the UI must gate the
    // complete review surface, not merely trust the server to strip content.
    sourceRefs: [{ ref: sourceRef, sha256: "1234567890abcdef".repeat(4) }],
    suggestions: [{ section: "aboutMe", text: suggestion, sourceRefs: [sourceRef] }],
    flags: [{ kind: "conflict", text: flag, sourceRefs: [sourceRef] }],
    ...overrides,
  };
}

type DraftFixture = {
  response: ClientDocumentDraft;
  profile: Client;
  sources: ClientSourceDocument[];
  profileWrites: ClientUpdate[];
  reads: number;
  revisionReads: number;
  acceptApproval: boolean;
  writes: { method: string; path: string; body: unknown }[];
  retryResponse: ClientDocumentDraft;
  retryOutcome: "success" | "rejected" | "response-lost";
  lostApprovalResponse: ClientDocumentDraft | null;
  holdRetry: boolean;
  releaseRetry: () => void;
  holdConsent: boolean;
  consentResponse: ClientDocumentDraft;
  releaseConsent: () => void;
  holdApproval: boolean;
  releaseApproval: () => void;
  holdRejection: boolean;
  releaseRejection: () => void;
  holdSave: boolean;
  releaseSave: () => void;
  open: () => Promise<void>;
  openProfile: () => Promise<void>;
};

export async function expectPrivate(page: Page) {
  await expect(page.getByText(suggestion, { exact: true })).toHaveCount(0);
  await expect(page.getByText(flag, { exact: false })).toHaveCount(0);
  await expect(page.getByRole("list", { name: "Source references" })).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Choose each section you have checked against its sources" })).toHaveCount(0);
  await expect(page.getByRole("checkbox")).toHaveCount(0);
  await expect(page.getByTestId("button-approve-document-draft")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Reject this draft" })).toHaveCount(0);
}

export const test = base.extend<{ draft: DraftFixture }>({
  draft: async ({ page }, use) => {
    let release = () => {};
    const retryGate = new Promise<void>(resolve => { release = resolve; });
    let releaseConsent = () => {}, releaseApproval = () => {}, releaseRejection = () => {}, releaseSave = () => {};
    const consentGate = new Promise<void>(resolve => { releaseConsent = resolve; });
    const approvalGate = new Promise<void>(resolve => { releaseApproval = resolve; });
    const rejectionGate = new Promise<void>(resolve => { releaseRejection = resolve; });
    const saveGate = new Promise<void>(resolve => { releaseSave = resolve; });
    const state: DraftFixture = {
      response: draftResponse(), retryResponse: draftResponse({ version: 13 }),
      reads: 0, writes: [], retryOutcome: "success", holdRetry: false, releaseRetry: release,
      revisionReads: 0, acceptApproval: false,
      lostApprovalResponse: null,
      profile: {
        id: profileId, name: "Synthetic profile editor", preferredName: null, dateOfBirth: null,
        status: "reviewed", version: 7, sourceFilename: null, reviewNotes: "",
        createdAt: "2026-09-01T12:00:00Z", updatedAt: "2026-09-01T12:00:00Z",
        sections: { atAGlance: "", aboutMe: "", carePlan: "", dailyRoutines: "",
          healthMedication: "", risksSafeguarding: "", contacts: "", documentsReviews: "" },
      },
      sources: [], profileWrites: [],
      holdConsent: false, consentResponse: draftResponse({ status: "ready", phase: "complete", version: 13 }),
      releaseConsent, holdApproval: false, releaseApproval, holdSave: false, releaseSave,
      holdRejection: false, releaseRejection,
      open: async () => {
        await page.goto("/__e2e_client_document_draft");
        await expect(page.getByTestId("client-document-draft")).toBeVisible();
        await expect(page.getByText("Loading document draft status…")).toHaveCount(0);
      },
      openProfile: async () => {
        // React Query schedules notifications with timers; unlike the isolated
        // draft panel, the real profile cannot hydrate while the clock is paused.
        await page.clock.resume();
        await page.goto(profilePath);
        await expect(page.getByTestId("input-client-name")).toHaveValue(state.profile.name);
        await expect(page.getByText("Loading document draft status…")).toHaveCount(0);
      },
    };
    const unexpected: string[] = [];
    const errors: string[] = [];
    page.on("pageerror", error => errors.push(error.message));
    await page.clock.install();
    await page.clock.pauseAt(new Date());
    await page.route("**/api/**", async route => {
      const path = new URL(route.request().url()).pathname;
      const method = route.request().method();
      if (path === endpoint && method === "GET") {
        state.reads++;
        await route.fulfill({ json: state.response });
      } else if (path === endpoint && method === "PUT") {
        state.writes.push({ method, path, body: route.request().postDataJSON() });
        if (state.holdConsent) await consentGate;
        state.response = structuredClone(state.consentResponse);
        await route.fulfill({ json: state.response });
      } else if (path === `${endpoint}/approve` && method === "POST") {
        const body = route.request().postDataJSON() as { version: number; profileVersion: number; sections: string[] };
        state.writes.push({ method, path, body });
        if (state.holdApproval) await approvalGate;
        if (body.profileVersion !== state.profile.version || body.version !== state.response.version) {
          await route.fulfill({ status: 409, json: { error: "Synthetic version conflict. Reload before approval." } });
          return;
        }
        const sections = { ...state.profile.sections };
        for (const item of state.response.suggestions.filter(item => body.sections.includes(item.section))) {
          if (item.section in sections) {
            const key = item.section as keyof Client["sections"];
            sections[key] = [sections[key], item.text].filter(Boolean).join("\n\n");
          }
        }
        state.profile = { ...state.profile, version: state.profile.version + 1, sections };
        state.response = draftResponse({ status: "rejected", version: state.response.version + 1,
          profileVersion: state.profile.version, suggestions: [], flags: [], sourceRefs: [] });
        if (state.lostApprovalResponse) {
          // Persist approval before dropping the response; GET must recover
          // the consumed proposal without applying the selected text twice.
          state.response = structuredClone(state.lostApprovalResponse);
          await route.abort("failed");
          return;
        }
        await route.fulfill({ json: { profile: state.profile, draft: state.response } });
      } else if (path === `${endpoint}/reject` && method === "POST") {
        const body = route.request().postDataJSON() as { version: number };
        state.writes.push({ method, path, body });
        if (state.holdRejection) await rejectionGate;
        if (body.version !== state.response.version || state.response.status !== "ready") {
          await route.fulfill({ status: 409, json: { error: "Draft changed. Reload." } });
          return;
        }
        // Rejection consumes only the proposal; neither profile text nor its
        // version changes. Subsequent GETs must return this persisted state.
        state.response = { ...state.response, status: "rejected", version: state.response.version + 1,
          suggestions: [], flags: [], sourceRefs: [] };
        await route.fulfill({ json: state.response });
      } else if (path === `${endpoint}/retry` && method === "POST") {
        state.writes.push({ method, path, body: route.request().postDataJSON() });
        if (state.holdRetry) await retryGate;
        if (state.retryOutcome === "rejected") {
          await route.fulfill({ status: 409, json: { error: retryRejected } });
          return;
        }
        // Persist the successful retry before dropping its response: a GET
        // must recover this state without submitting another AI request.
        state.response = structuredClone(state.retryResponse);
        if (state.retryOutcome === "response-lost") {
          await route.abort("failed");
          return;
        }
        await route.fulfill({ json: state.response });
      } else if (path === profileEndpoint && method === "GET") {
        await route.fulfill({ json: state.profile });
      } else if (path === profileEndpoint && method === "PATCH") {
        const body = route.request().postDataJSON() as ClientUpdate;
        state.profileWrites.push(body);
        if (state.holdSave) await saveGate;
        if (body.version !== state.profile.version) {
          await route.fulfill({ status: 409, json: { error: "Synthetic profile version conflict. Reload before editing." } });
          return;
        }
        const { version, sections, ...changes } = body;
        state.profile = { ...state.profile, ...changes, version: version + 1,
          sections: { ...state.profile.sections, ...sections } };
        await route.fulfill({ json: state.profile });
      } else if (path === `${profileEndpoint}/share` && method === "GET") {
        await route.fulfill({ json: { careClientId: null, version: state.profile.version } });
      } else if (path === "/api/clients" && method === "GET") {
        await route.fulfill({ json: [] });
      } else if (path === `${profileEndpoint}/revisions` && method === "GET") {
        state.revisionReads++;
        await route.fulfill({ json: { items: [], nextBeforeVersion: null } });
      } else if (path === `${profileEndpoint}/source-documents` && method === "GET") {
        await route.fulfill({ json: state.sources });
      } else if (path === `${profileEndpoint}/cross-check` && method === "GET") {
        await route.fulfill({ json: { enabled: false, acknowledgedAt: null, acknowledgedBy: null,
          version: 0, consentVersion: 0, requiredConsentVersion: 2, status: "off", stale: false,
          error: null, comparisonBlocker: null, analysedAt: null, model: null, fingerprint: null,
          profileVersion: null, findings: [], comparedSources: [],
          sourceIds: { feedback: [], spotChecks: [], audits: [], familySurveys: [], responsiveCare: [],
            carePlans: [], sourceDocuments: [] } } });
      } else if (path === `${profileEndpoint}/cross-check/candidates` && method === "GET") {
        await route.fulfill({ json: { feedback: [], spotChecks: [], audits: [], familySurveys: [], responsiveCare: [],
          carePlans: [], questions: [], careClientLinked: false, currentCarePlanId: null,
          sourceDocuments: state.sources.map(source => ({ id: source.id, label: "Synthetic pending PDF",
            scanStatus: source.scanStatus, scanInProgress: source.scanInProgress,
            scanRetryAvailable: source.scanRetryAvailable, extractionError: source.extractionError })) } });
      } else {
        unexpected.push(`${method} ${path}`);
        await route.fulfill({ status: 500, json: { error: "Unexpected isolated fixture request" } });
      }
    });
    const harnessHtml = () => ({
      contentType: "text/html",
      body: `<html><body><div id="root"></div><script type="module">
        import RefreshRuntime from '/@react-refresh';
        RefreshRuntime.injectIntoGlobalHook(window);
        window.$RefreshReg$ = () => {};
        window.$RefreshSig$ = () => (type) => type;
        window.__vite_plugin_react_preamble_installed__ = true;
        window.__documentDraftApproval = ${JSON.stringify(state.acceptApproval ? { initialProfile: state.profile } : null).replace(/</g, "\\u003c")};
        await import('/e2e/client-document-draft-harness.tsx');
      </script></body></html>`,
    });
    await page.route("**/__e2e_client_document_draft", route => route.fulfill(harnessHtml()));
    await page.route(url => url.pathname === profilePath, route => route.fulfill(harnessHtml()));
    try {
      await use(state);
      expect(unexpected, "all API requests stay isolated").toEqual([]);
      expect(errors, "production component has no browser errors").toEqual([]);
    } finally {
      release();
      releaseConsent(); releaseApproval(); releaseRejection(); releaseSave();
      await page.unrouteAll({ behavior: "wait" });
    }
  },
});
export { expect };
