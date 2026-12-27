---
name: Client admission forms
description: Who can see the online client admission/assessment forms and how editing completed forms behaves.
---

Client paperwork (UH-CF series plus the service agreement) is filled in online inside each client's record. Managers edit all forms. Assigned carers can read only completed forms flagged as shared: About me, holistic assessment, consent, information sharing, financial/shopping, home access, risk assessment, care plan, medication assessment, emergency plan and transport. The contract, enquiry, pre-admission suitability, POA verification, quotation, mental capacity assessment, best interests record, admission checklist and care review stay manager-only.

**Why:** The user asked for their paper forms to be editable online in the client area. Carers need the forms that guide day-to-day care; contracts, fees and legal-authority evidence they do not need. Drafts may be wrong, so carers never see them.

**How to apply:** New client forms default to manager-only unless they help carers deliver care. Saving a completed form as a draft reopens it. Bump a template's version if field keys change. Never add fields for key-safe codes, PINs or card numbers.

Shared fill-in links: the user chose "fill in and sign" (not view-only). One link covers one client and the forms the manager ticks (managers choose each time, never an automatic "all 20"). It expires (1–60 days) and can be cancelled. Each form in it can be sent back once and returns to managers as a draft. Only a hash of the token is stored, and the token is redacted from request logs.
**Why:** Clients and families sign contracts and consent remotely, but the office must check the answers before a form counts as complete.
