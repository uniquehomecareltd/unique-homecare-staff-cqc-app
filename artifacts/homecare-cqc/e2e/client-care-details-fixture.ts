import { test as base, expect } from "@playwright/test";
import type { ClientDocumentDraft } from "@workspace/api-client-react";
import type { ClientDetailData } from "../src/pages/CareClients";
import { draftResponse, sourceRef } from "./client-document-draft-fixture";

export const careFields = {
  careNeeds: "Care needs", preferences: "Preferences", communicationConsent: "Communication and consent",
  mobility: "Mobility", personalCare: "Personal care", nutrition: "Nutrition",
  medicationSupport: "Medication support", risksInstructions: "Risks and instructions",
};
export const profileId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const draftPath = `/api/client-profiles/${profileId}/document-draft`;
type CareFixture = {
  client: ClientDetailData;
  draft: ClientDocumentDraft;
  profileVersion: number;
  role: "admin" | "staff";
  linked: boolean;
  writes: { path: string; body: unknown }[];
  approvalRequests: string[];
  holdApproval: boolean;
  releaseApproval: () => void;
  holdSave: boolean;
  releaseSave: () => void;
  change: (values: Partial<ClientDetailData>) => void;
  open: () => Promise<void>;
};
export const test = base.extend<{ care: CareFixture }>({
  care: async ({ page }, use) => {
    let revision = 1, releaseApproval = () => {}, releaseSave = () => {};
    const approvalGate = new Promise<void>(resolve => { releaseApproval = resolve; });
    const saveGate = new Promise<void>(resolve => { releaseSave = resolve; });
    const state: CareFixture = {
      client: {
        id: 1, reference: "SYN-CARE", name: "Synthetic care detail client",
        careNeeds: "", preferences: "", communicationConsent: "", mobility: "", personalCare: "",
        nutrition: "", medicationSupport: "", risksInstructions: "", reviewDate: null,
        detailsRevision: String(revision).padStart(64, "0"), plans: [], staffIds: [],
      },
      draft: draftResponse({ status: "ready", phase: "complete", completedPasses: 4,
        suggestions: [
          ...(Object.keys(careFields) as (keyof typeof careFields)[]).map(section => ({ section, text: `Synthetic sourced ${section} proposal.`, sourceRefs: [sourceRef] })),
          { section: "aboutMe", text: "Synthetic separate profile proposal.", sourceRefs: [sourceRef] },
        ] }),
      profileVersion: 7, role: "admin", linked: true, writes: [], approvalRequests: [],
      holdApproval: false, releaseApproval, holdSave: false, releaseSave,
      change: values => { state.client = { ...state.client, ...values, detailsRevision: String(++revision).padStart(64, "0") }; },
      open: async () => {
        await page.goto("/clients/1");
        await expect(page.getByRole("heading", { name: "Client details", exact: true })).toBeVisible();
        if (state.role === "admin") await expect(page.getByLabel("Name", { exact: true })).toHaveValue(state.client.name);
        if (state.role === "admin" && state.linked) await expect(page.getByText("Loading document draft status…")).toHaveCount(0);
      },
    };
    const unexpected: string[] = [], errors: string[] = [];
    // Observe attempts independently of the mock response or resulting state.
    page.on("request", request => {
      if (new URL(request.url()).pathname === `${draftPath}/approve`)
        state.approvalRequests.push(request.method());
    });
    page.on("pageerror", e => errors.push(e.message));
    await page.route("**/api/**", async route => {
      const path = new URL(route.request().url()).pathname, method = route.request().method();
      if (path === "/api/auth/user") {
        await route.fulfill({ json: { user: { id: "synthetic-user", role: state.role } } });
      } else if (path === "/api/auth/staff") {
        await route.fulfill({ json: { staff: [] } });
      } else if (path === "/api/clients/1" && method === "GET") {
        await route.fulfill({ json: state.client });
      } else if (path === "/api/clients/1" && method === "PATCH") {
        const body = route.request().postDataJSON();
        state.writes.push({ path, body });
        if (state.holdSave) await saveGate;
        if (route.request().headers()["if-match"] !== `"${state.client.detailsRevision}"`) {
          await route.fulfill({ status: 409, json: { error: "Client details changed. Your edits were not saved." } });
        } else {
          state.change(body);
          await route.fulfill({ json: state.client });
        }
      } else if (path === "/api/clients/1/linked-profile") {
        await route.fulfill({ json: { profile: state.linked ? { id: profileId, name: "Synthetic linked profile",
          version: state.profileVersion, status: "draft" } : null } });
      } else if (path === "/api/clients/1/linked-source-documents") {
        await route.fulfill({ json: { documents: [] } });
      } else if (path === "/api/clients/1/reviewed-profile") {
        await route.fulfill({ status: 404, json: { error: "Reviewed profile unavailable." } });
      } else if (path === draftPath && method === "GET") {
        await route.fulfill({ json: state.draft });
      } else if (path === `${draftPath}/approve` && method === "POST") {
        const body = route.request().postDataJSON() as { sections: (keyof typeof careFields)[]; profileVersion: number; version: number };
        state.writes.push({ path, body });
        if (state.holdApproval) await approvalGate;
        expect(body.profileVersion).toBe(state.profileVersion);
        expect(body.version).toBe(state.draft.version);
        const values: Partial<ClientDetailData> = {};
        for (const key of body.sections) {
          const proposal = state.draft.suggestions.find(s => s.section === key)!;
          values[key] = [state.client[key], `Document review suggestion (${sourceRef}):\n${proposal.text}`].filter(Boolean).join("\n\n");
        }
        state.change(values); state.profileVersion++;
        state.draft = { ...state.draft, status: "rejected", version: state.draft.version + 1, suggestions: [], flags: [] };
        await route.fulfill({ json: { draft: state.draft, profile: { id: profileId, version: state.profileVersion } } });
      } else if (path.endsWith("/revisions") && method === "GET") {
        await route.fulfill({ json: { items: [], nextBeforeVersion: null } });
      } else {
        unexpected.push(`${method} ${path}`);
        await route.fulfill({ status: 500, json: { error: "Unexpected isolated fixture request" } });
      }
    });
    await page.route(url => url.pathname === "/clients/1", route => route.fulfill({
      contentType: "text/html", body: `<html><body><div id="root"></div><script type="module">
        import RefreshRuntime from '/@react-refresh';
        RefreshRuntime.injectIntoGlobalHook(window);
        window.$RefreshReg$ = () => {};
        window.$RefreshSig$ = () => (type) => type;
        window.__vite_plugin_react_preamble_installed__ = true;
        await import('/e2e/client-care-details-harness.tsx');
      </script></body></html>`,
    }));
    try {
      await use(state);
      expect(unexpected, "all APIs stay isolated").toEqual([]);
      expect(errors, "real ClientDetail has no runtime errors").toEqual([]);
    } finally {
      releaseApproval(); releaseSave();
      await page.unrouteAll({ behavior: "wait" });
    }
  },
});
export { expect };