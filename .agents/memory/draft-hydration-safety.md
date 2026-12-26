---
name: Draft hydration safety
description: Avoid stale query snapshots resetting newly saved or in-flight edited form values.
---

Do not hydrate editable drafts from query data on every dirty-state transition. Apply the successful save response to the cache before resetting, and preserve edits made while a request is in flight.

**Why:** Clearing dirty state after save can activate a hydration effect against the previous cached response before invalidation finishes. A subsequent save can then persist the reverted values. Successful HTTP responses alone do not catch this failure.

**How to apply:** Test successive saves, typing during delayed requests, window refocus, and reload persistence when changing draft forms. Clearly distinguish saved drafts from rejected submissions.

Manual record saving must remain independent of advisory AI processing. Only operations that write the same record, such as applying approved suggestions, should lock its editor.

**Why:** A slow consent/retry request once disabled the entire profile, while a save that had already committed waited for an AI comparison before returning. Users reasonably interpreted both as being unable to save.

**How to apply:** Separate panel-local activity from record-writing locks, return committed manual saves promptly, and use version/fingerprint checks to invalidate stale AI results. Test with AI requests held open rather than only fast mocked responses.