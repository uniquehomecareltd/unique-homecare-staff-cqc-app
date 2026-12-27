---
name: Client care imports
description: Safety and privacy boundaries when structuring uploaded client care documents.
---

Treat care-document imports as historical drafts requiring manager review, not as current clinical instructions. Preserve contradictory statements with their source headings rather than selecting a winner.

**Why:** Uploaded care packs can combine older plans, undated quick guides, blank monitoring forms and later review minutes. A more polished summary must not silently become a medication instruction or imply that blank observations were completed.

**How to apply:** Flag date, medication-responsibility, routine and contact-pathway conflicts. Do not invent doses or claim DNAR verification. Keep source content in protected records rather than source code, public assets or logs. Do not copy door/key-safe codes into general care narrative; secure access arrangements need separate handling. Import one client at a time and let the manager review the structure before importing the remaining clients.

Do not assume an uploaded workspace file is protected by application login.

**Why:** Vite's workspace filesystem allowance can serve uploaded documents directly through `/@fs`, bypassing API authorization. Uploaded files can also already exist in Git history before import work begins.

**How to apply:** Verify direct filesystem paths are denied on every preview service, keep sensitive source files out of tracked assets, and obtain consent before rewriting repository history. Deleting a current file or adding an ignore rule does not remove historical copies.

Retaining an original care document must not require text extraction or AI processing.

**Why:** Scanned or historical PDFs remain valuable source records even when they cannot produce usable draft text. Storage consent is not consent to send confidential documents to AI.

**How to apply:** Keep original retention separate from summarization, preserve original bytes, and leave existing draft text unchanged when attaching a source.

Do not delete private originals before committing a profile deletion; persist cleanup intent atomically with removing their associations.

**Why:** Object storage cannot roll back with PostgreSQL. Removing several objects inside a database transaction can leave a retained profile listing permanently missing originals when a later removal fails.

**How to apply:** Make deleted objects inaccessible through authorization immediately, then retry idempotent physical cleanup from durable work records. Test later-item failures, not only failure on the first object.

Sharing imported profiles with carers requires an explicit manager-confirmed client link, never automatic matching by name.

**Why:** Historical imports and assigned care-plan records can refer to different people with similar names. Avoiding accidental disclosure is more important than saving a linking step. A manager review also does not make private review notes suitable for carer access.

**How to apply:** Share only reviewed care information with assigned carers, keep manager notes and revision history private, and clearly distinguish linking a profile from assigning staff. Do not backfill links from names.

AI draft failures must distinguish source extraction problems from output-validation failures without recording confidential response content.

**Why:** A generic readability error prompted repeated rescanning of PDFs whose text had already been extracted successfully. Discarding all validation context then made the actual AI failure impossible to diagnose.

**How to apply:** Retain only safe failure categories and allowlisted validation codes/field names. Never log AI output, document text or arbitrary keys supplied in a response. Do not ask users to split or re-upload readable evidence to resolve an output-format failure.