---
name: Playwright preview runs
description: Environment constraints for authenticated Playwright tests in this workspace.
---

Authenticated browser tests should target the HTTPS Replit development preview by default, because the application session cookie is marked secure. A manually created Playwright context does not inherit the configured project base URL, so global setup must pass `baseURL` explicitly when creating that context.

**Why:** Raw local Vite URLs cannot accept the secure session cookie, and omitting the context base URL makes relative navigation invalid during global setup.

**How to apply:** Use an `E2E_BASE_URL` override for other environments, otherwise derive the HTTPS preview from `REPLIT_DEV_DOMAIN`. Install the Chromium runtime libraries in the environment before running the suite.

For intercepted HTML component harnesses, do not assume Vite prebundled React modules expose named ESM exports.

**Why:** Direct browser imports in this workspace exposed React and ReactDOM through default exports; a named `createRoot` import left the harness blank even though the application itself worked.

**How to apply:** When bypassing Vite's normal entry transformation, inspect the module export shape and supply the React refresh preamble. Keep this test bootstrap out of production routes.

For harnesses that need context providers, prefer a test-only TSX entry transformed by Vite rather than manually importing prebundled provider modules in intercepted HTML.

**Why:** A manually imported React Query bundle without Vite's version query can create a separate context from the component's dependency, producing “No QueryClient set” even with a provider present.

**How to apply:** Keep the refresh preamble in intercepted HTML and dynamically import a test-only entry that imports both the provider and the real component through normal package resolution.