---
name: Scanner cold starts
description: Production ClamAV startup can dominate scanning time even for small PDFs.
---

Size alone does not predict scan duration on autoscale: allow for signature loading and cold starts, and coordinate scan deadlines with durable ownership leases.

**Why:** A small PDF timed out in production while a real development scan succeeded. Repeated retries and development success alone did not establish production reliability.

**How to apply:** Use live stage/timeout diagnostics before blaming the file. Preserve fail-closed quarantine, prevent expired workers publishing a result, and expose interrupted scans as retryable errors rather than leaving pending indefinitely.