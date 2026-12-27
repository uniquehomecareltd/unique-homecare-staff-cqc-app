import { Link } from "wouter";
import type { AuditProvenance as Provenance, AuditSource } from "@workspace/api-client-react";

export function AuditCitations({ sources }: { sources: AuditSource[] }) {
  return <ul className="space-y-2 text-xs">
    {sources.map(s => <li key={s.ref}>
      <Link href={s.href} className="underline" data-testid={`link-source-${s.ref}`}>{s.label} · {s.ref}</Link>
      <p className="break-all text-muted-foreground">Original source SHA-256: {s.hash}</p>
    </li>)}
  </ul>;
}
export function AuditProvenance({ provenance }: { provenance: Provenance }) {
  return <section className="rounded-md border bg-muted/30 p-3 space-y-2 text-sm">
    <strong>AI evidence review · not an inspection or CQC rating</strong>
    <p>Service review completed: {new Date(provenance.reviewedAt).toLocaleString()}</p>
    <p>Approval records suggestions for investigation, not verified findings or proof of care delivery.
      No action is assigned or completed automatically. Original source versions below remain unchanged by edits.</p>
    <details data-testid="details-audit-scope">
      <summary className="cursor-pointer">Evidence scope · {provenance.sources.length} included sources · {provenance.exclusions.length} exclusions</summary>
      <div className="pt-3 space-y-3"><AuditCitations sources={provenance.sources} />
        <h4 className="font-medium">Excluded / not reviewed</h4>
        <ul className="list-disc pl-4">{provenance.exclusions.map((e, i) =>
          <li key={i}>{e.label}: {e.reason}</li>)}</ul>
        <p className="break-all text-xs">Review fingerprint: {provenance.fingerprint}</p>
      </div>
    </details>
  </section>;
}