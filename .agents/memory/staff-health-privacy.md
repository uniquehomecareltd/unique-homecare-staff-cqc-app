---
name: Staff health questionnaire privacy
description: Confirmed access scope for health forms in the Staff Portal.
---

All managers may read individual staff health questionnaire responses. Each staff member may access only their own forms; responses must not enter AI evidence reviews or general staff reports.

**Why:** The user explicitly selected “All managers” when asked who should read individual health responses. The agreed questionnaire focuses on workplace support, adjustments and wellbeing rather than detailed medical history.

**How to apply:** Use authenticated staff identity and enforce manager/owner access on the server. Do not treat the portal’s recruitment application as permission to collect pre-offer medical history.

The Staff Portal is intended for both applicants and existing staff, including applications, references and CQC/HR paperwork.

**Why:** The user explicitly selected “Applicants and existing staff” when the portal scope expanded beyond the health questionnaire.

**How to apply:** Keep applicant access separate from employee and client access. Confidential references remain manager-only; an application must not itself create a care-worker account or disclose personnel records.

Private personnel originals must be excluded at shared storage-reader and evidence-ingestion boundaries, not only their own download route. Manager application views must use submitted snapshots rather than the current editable draft.

**Why:** Final privacy checks found that general evidence signing/AI ingestion could otherwise reuse a personnel file path, and unfinished corrections could overwrite the copy shown to managers.

**How to apply:** Test cross-feature access and the first-draft/unsent-correction states whenever adding a personnel reader or another general evidence ingestion path.
