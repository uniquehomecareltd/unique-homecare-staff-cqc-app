---
name: Care-plan AI boundaries
description: Keep individual plan drafting separate from general writing assistance and aggregate reporting.
---

Treat a care plan as instructions and preferences, never evidence that a visit, treatment, consent process, or observation actually occurred. AI wording needs human review and must not automatically change recorded results or submit a form.

**Why:** The requested client-specific drafting can otherwise turn planned support into false care records. Clinical instructions may also depend on information later in a document, so silently truncating a source is unsafe.

**How to apply:** Process a selected plan only following deliberate acknowledgement of confidential AI processing, with manager or assigned-staff access checked on the server. Preserve source version information. Use complete extracted text within explicit supported bounds, never a silently shortened source. General writing help sends only the person's explicitly reviewed details; monthly reporting retains its separate aggregate-only boundary.

Client-specific cross-referencing may run automatically only after explicit manager opt-in for that profile and deliberate selection/linking of comparison records. This is separate from consent to upload, share with carers, or use aggregate reporting.

**Why:** On 2026-09-29 the user explicitly selected automatic AI comparisons after manager opt-in. Individual feedback and observation narratives can disclose confidential health information even without separate name fields, so existing aggregate consent cannot be reused.

**How to apply:** Clearly disclose external processing and included sources before enabling it, allow opt-out, and keep findings manager-only suggestions with source citations. Do not infer record ownership from names, or present planned care as proof of delivery.

Expanding the types of confidential sources requires renewed, versioned manager acknowledgement; an earlier opt-in cannot authorize a broader payload silently.

**Why:** The user clarified on 2026-09-29 that “all records” means records linked to the individual client, including documents and family feedback, not unrelated service-wide records.

**How to apply:** Pause older consent when scope expands. List included sources and blocked/unreadable documents explicitly, retain manager-confirmed links, and distinguish current instructions from historical plan files.

Selecting evidence is not proof it was successfully compared. Client-level KLOE summaries must distinguish saved selection, included evidence, and individually cited findings.

**Why:** A blocked selected document can prevent the whole comparison, while a successfully compared source might produce no AI finding. Neither silence nor a ticked checkbox proves compliance.

**How to apply:** Show current comparison coverage separately from suggestions; suppress current-result claims when failed or stale, and label theme summaries as manager-review drafts rather than official ratings.

When selected evidence exceeds one AI-call budget, retain source provenance across bounded, durable passes and a final cross-source review. Never tell a manager to deselect legitimate evidence solely to meet a per-call character limit, and never publish intermediate findings as a successful comparison. A genuine overall processing ceiling must instead fail explicitly without claiming that omitted sources were compared.

Automatic document-derived profile updates require their own explicit opt-in and manager approval. Apply approved, cited additions without silently replacing existing care instructions.

**Why:** The user approved automatic drafting on 2026-09-29 to avoid copying care plans/logs by hand, with one manager approval before applying. Conflicting documents must not silently supersede reviewed instructions.

**How to apply:** Keep proposed updates private, separate planned care from recorded delivery, and flag contradictions for deliberate resolution. Existing comparison consent alone does not authorize profile drafting.

Large client comparisons should process all selected text in bounded passes and combine source-cited results, rather than require removing evidence to fit a single AI request.

**Why:** The user rejected the aggregate 120,000-character restriction because it prevented reviewing the client's selected records together. Silent truncation could omit clinically relevant context.

**How to apply:** Preserve coverage and citations, recheck consent/source freshness between passes, and only publish a completed review after every pass and the combined review succeed.

Whole-service review is a distinct confidential AI purpose, not an extension of individual-client opt-in or aggregate monthly reporting.

**Why:** On 2026-09-29 the user explicitly chose whole-service evidence comparison against KLOEs, self-assessments and action plans, rather than isolated client reviews. Earlier client permissions do not establish permission for that broader disclosure.

**How to apply:** Require separate manager acknowledgement, disclose included narratives and exclusions, and keep recommendations separate from official assessments and action completion. For service-wide reports, use only current manager-reviewed profile sections and care plans with explicit profile links; omit profile revisions, direct identifiers, health/medication, safeguarding and contact sections. Staff development may contribute only aggregate ratings from completed non-health surveys, with free text and individual records excluded and a minimum group size of five surveys. Never claim excluded uploads were reviewed.

**Why:** A manager's whole-service opt-in does not justify sending unnecessary client or staff data to an external AI provider. A small staff group or individual answer can reveal identity even without names, and a profile or care plan describes intended support rather than delivered care.

**How to apply:** When adding a source category, renew the versioned whole-service consent, update its disclosure and source fingerprint, and test eligible, excluded, and below-threshold states with synthetic data only.

Self-generating improvement actions mean source-backed drafts, not autonomous assignment or completion.

**Why:** On 2026-09-29 the user requested a self-generating Action Plan alongside an inspection workspace. Automating clerical entry must not convert an AI discrepancy or missing evidence into an established care failure.

**How to apply:** Generate from explicit recorded gaps or current consented review findings; retain source links and manager confirmation of ownership/deadlines. Strengths and observations alone are not confirmed gaps, and missing evidence is not proof of non-delivery.

AI-generated audit records and downstream follow-ups must not become independent evidence for the AI that generated them.

**Why:** The request to self-generate Audit Log entries creates a circular-evidence risk: recording a suggestion must not make that suggestion corroboration of care delivery or an inspection. Manager approval of saving a draft is not independent verification.

**How to apply:** Preserve original source lineage through derived records and actions. Distinguish evidence-review records from inspections, leave ratings and inspection metadata unasserted, and exclude derived suggestions and demonstration data from future evidence comparisons.