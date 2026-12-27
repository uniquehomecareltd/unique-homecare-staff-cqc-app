---
name: Workspace validation scripts
description: How to run short cross-package TypeScript validation scripts in this pnpm workspace.
---

Run one-off scripts that import TypeScript workspace packages with the relevant package's filtered `tsx` runner. Wrap async work when using eval mode or temporary scripts outside a module-type package.

**Why:** Plain Node cannot resolve extensionless directory imports from TypeScript workspace package exports here. Both `tsx -e` and scripts under `.local` default to CommonJS without top-level await. Imports resolve from the script's location, not the shell's working directory.

**How to apply:** Keep temporary scripts within the package that owns their imports, or use explicit workspace module paths with that package's TypeScript loader. Use an async function/IIFE; do not assume root-level package aliases or runners exist.

Standalone leaf-package typechecks must refresh referenced composite libraries before checking the application.

**Why:** Stale emitted declarations can report missing schema properties even when the source schema and migrations agree. A full workspace check may pass while a direct package check fails.

**How to apply:** Rebuild shared library declarations before diagnosing missing cross-package properties; retain this prerequisite in standalone validation commands rather than weakening application types or changing an already-correct database schema.