import { useMemo, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useGetRefereeForm, useSubmitRefereeForm, getGetRefereeFormQueryKey, type ReferenceResponse } from "@workspace/api-client-react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import { Skeleton } from "@/components/ui/skeleton";
import { useFragmentToken } from "@/components/hr/core";
import { PublicShell, LinkProblem } from "./RecruitmentApply";
import { errorMessage, errorStatus } from "@/components/staff-portal/shared";

const FIELDS: { key: Exclude<keyof ReferenceResponse, "declaration">; label: string; hint: string; max: number }[] = [
  { key: "employmentDates", label: "Dates of employment or how long you have known them", hint: "Start and end month/year.", max: 1000 },
  { key: "role", label: "Their role and main duties", hint: "", max: 1000 },
  { key: "reasonForLeaving", label: "Reason for leaving (if known)", hint: "", max: 2000 },
  { key: "comments", label: "Your reference", hint: "Reliability, conduct, how they treated the people they supported, and any concerns about their suitability to work with vulnerable adults. Please don't include health information.", max: 8000 },
];

export default function RecruitmentReference() {
  const token = useFragmentToken();
  const scope = useMemo(() => crypto.randomUUID(), [token]);
  return <ReferenceInner key={scope} scope={scope} token={token} />;
}

function ReferenceInner({ token, scope }: { token: string; scope: string }) {
  const qc = useQueryClient();
  const requestOpts = useMemo(() => ({ headers: { "X-Portal-Token": token } }), [token]);
  const key = useMemo(() => [...getGetRefereeFormQueryKey(), "access", scope] as const, [scope]);
  const { data, isLoading, error, refetch, isFetching } = useGetRefereeForm({ request: requestOpts, query: { queryKey: key, enabled: !!token, retry: false, gcTime: 0, placeholderData: undefined } });
  const submit = useSubmitRefereeForm({ request: requestOpts });
  const [r, setR] = useState<ReferenceResponse>({ employmentDates: "", role: "", reasonForLeaving: "", comments: "", declaration: false });
  const [err, setErr] = useState("");
  const sent = useRef(false);
  const done = data?.status === "submitted" || data?.status === "verified" || !!data?.response;
  const complete = FIELDS.every((f) => r[f.key].trim()) && r.declaration;

  async function send() {
    setErr("");
    try {
      const next = await submit.mutateAsync({ data: { ...r, employmentDates: r.employmentDates.trim(), role: r.role.trim(), reasonForLeaving: r.reasonForLeaving.trim(), comments: r.comments.trim() } });
      sent.current = true;
      qc.setQueryData(key, next);
    } catch (e) { setErr(errorStatus(e) === 409 ? "This reference was already submitted." : errorMessage(e, "Could not send. Your answers are kept — try again.")); }
  }

  return <PublicShell title="Employment reference">
    {!token ? <LinkProblem status={404} />
      : isLoading ? <div className="space-y-3" role="status" aria-label="Loading"><Skeleton className="h-10 w-2/3" /><Skeleton className="h-80 w-full" /></div>
      : error || !data ? <LinkProblem status={errorStatus(error)} retry={isFetching ? undefined : () => void refetch()} />
      : <>
        <div className="space-y-1">
          <h1 className="text-2xl font-bold">Reference for {data.applicantName}</h1>
          <p className="text-sm text-muted-foreground">Requested from {data.refereeName} ({data.relationship}) for the role of {data.roleApplied}. A manager will contact you to confirm this reference is genuine.</p>
        </div>
        {done ? <div className="rounded-lg border bg-card p-6 space-y-3" data-testid="text-reference-done">
          <p className="font-medium">{sent.current ? "Thank you — your reference has been sent." : "This reference has already been submitted."}</p>
          {data.response && <dl className="space-y-2 text-sm">{FIELDS.map((f) => <div key={f.key}><dt className="text-xs text-muted-foreground">{f.label}</dt><dd className="whitespace-pre-wrap">{data.response?.[f.key]}</dd></div>)}</dl>}
          <p className="text-xs text-muted-foreground">It can no longer be changed. Contact Unique Homecare if something needs correcting.</p>
        </div>
        : data.status === "revoked" ? <LinkProblem status={410} />
        : <form className="rounded-lg border bg-card p-5 space-y-4" onSubmit={(e) => { e.preventDefault(); void send(); }}>
          {FIELDS.map((f) => <div key={f.key} className="space-y-1.5">
            <Label htmlFor={`ref-${f.key}`}>{f.label}</Label>
            {f.hint && <p className="text-xs text-muted-foreground">{f.hint}</p>}
            <Textarea id={`ref-${f.key}`} rows={f.key === "comments" ? 7 : 2} maxLength={f.max} value={r[f.key]} onChange={(e) => setR({ ...r, [f.key]: e.target.value })} data-testid={`input-ref-${f.key}`} />
          </div>)}
          <label className="flex gap-2 items-start text-sm"><Checkbox checked={r.declaration} onCheckedChange={(v) => setR({ ...r, declaration: v === true })} data-testid="checkbox-ref-declaration" />
            <span>I confirm this reference is accurate to the best of my knowledge and I am the person named above.</span></label>
          {err && <p role="alert" className="text-sm text-destructive">{err}</p>}
          <Button type="submit" disabled={!complete || submit.isPending} data-testid="button-submit-reference">{submit.isPending ? "Sending…" : "Send reference"}</Button>
          <p className="text-xs text-muted-foreground">Your reference is stored securely and seen only by Unique Homecare managers. It is not processed by AI.</p>
        </form>}
      </>}
  </PublicShell>;
}
