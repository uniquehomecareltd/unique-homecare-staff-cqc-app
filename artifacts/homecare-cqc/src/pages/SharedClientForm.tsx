import { useEffect, useRef, useState } from "react";
import { Link, useParams } from "wouter";
import { useQueryClient } from "@tanstack/react-query";
import {
  useGetSharedClientForm, getGetSharedClientFormQueryKey, useSubmitSharedClientForm,
  useGetSharedClientFormPack, getGetSharedClientFormPackQueryKey,
} from "@workspace/api-client-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { ArrowLeft, CheckCircle2, ChevronRight, Circle, Download } from "lucide-react";
import { errorMessage, errorStatus } from "@/components/staff-portal/shared";
import { FormFields } from "@/components/client-forms/FormFields";
import { downloadClientFormPdf } from "@/components/client-forms/formPdf";

const Shell = ({ children }: { children: React.ReactNode }) => <div className="min-h-screen bg-slate-50 px-4 py-8">
  <div className="mx-auto w-full max-w-3xl space-y-4">
    <p className="text-center text-xs font-semibold uppercase tracking-widest text-primary">Unique Homecare Services Ltd</p>
    {children}
  </div>
</div>;

function LinkError({ error, retry }: { error: unknown; retry: () => void }) {
  const gone = errorStatus(error) === 404;
  return <Shell><Card><CardContent className="space-y-3 p-6 text-center">
    <p className="font-semibold">This link can't be opened</p>
    <p className="text-sm text-muted-foreground">{gone ? errorMessage(error, "") : "Check your connection and try again."}</p>
    {!gone && <Button variant="outline" onClick={retry}>Try again</Button>}
  </CardContent></Card></Shell>;
}

/** Public page reached from a private link: the forms to fill in, or one open form. */
export default function SharedClientForms() {
  const { token = "", formKey } = useParams<{ token: string; formKey?: string }>();
  return formKey ? <SharedFormView token={token} formKey={formKey} /> : <SharedPack token={token} />;
}

function SharedPack({ token }: { token: string }) {
  const { data: pack, isLoading, isError, error, refetch } = useGetSharedClientFormPack(token, {
    query: { queryKey: getGetSharedClientFormPackQueryKey(token), retry: false } });
  if (isLoading) return <Shell><Skeleton className="h-10 w-2/3" /><Skeleton className="h-72 w-full" /></Shell>;
  if (isError || !pack) return <LinkError error={error} retry={() => void refetch()} />;
  const left = pack.forms.filter((f) => !f.submittedAt).length;
  return <Shell>
    <Card><CardContent className="space-y-2 p-6">
      <h1 className="text-2xl font-semibold">Forms for {pack.clientName}</h1>
      <p className="text-sm">Shared with {pack.recipientName} · link expires {new Date(pack.expiresAt).toLocaleDateString("en-GB")}</p>
      <p className="text-sm text-muted-foreground">{left === 0
        ? "Thank you — every form has been sent back. You can still open each one to download a copy."
        : `Open each form, fill it in and send it back. ${left} of ${pack.forms.length} still to do. You can come back to this link until it expires.`}</p>
    </CardContent></Card>
    <Card><CardContent className="p-0">
      <ul className="divide-y">
        {pack.forms.map((f) => <li key={f.key}>
          <Link href={`/client-form/${token}/${f.key}`} className="flex items-center gap-3 p-4 hover:bg-muted/40" data-testid={`link-shared-form-${f.key}`}>
            {f.submittedAt ? <CheckCircle2 className="w-5 h-5 shrink-0 text-emerald-600" /> : <Circle className="w-5 h-5 shrink-0 text-muted-foreground" />}
            <div className="min-w-0 flex-1">
              <p className="font-medium">{f.title}</p>
              <p className="text-xs text-muted-foreground">{f.code}{f.submittedAt ? ` · Sent back ${new Date(f.submittedAt).toLocaleDateString("en-GB")}` : " · To complete"}</p>
            </div>
            <ChevronRight className="w-4 h-4 text-muted-foreground" />
          </Link>
        </li>)}
      </ul>
    </CardContent></Card>
  </Shell>;
}

function SharedFormView({ token, formKey }: { token: string; formKey: string }) {
  const qc = useQueryClient();
  const { data: form, isLoading, isError, error: loadError, refetch } = useGetSharedClientForm(token, formKey, {
    query: { queryKey: getGetSharedClientFormQueryKey(token, formKey), retry: false, refetchOnWindowFocus: false } });
  const submit = useSubmitSharedClientForm();
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [name, setName] = useState("");
  const [dirty, setDirty] = useState(false);
  const [error, setError] = useState("");
  const loaded = useRef<number | null>(null);

  useEffect(() => {
    if (!form || dirty || loaded.current === form.revision) return;
    loaded.current = form.revision;
    const a = { ...form.answers };
    if (form.revision === 0) for (const k of ["clientName", "name"])
      if (!a[k] && form.template.sections.some((s) => s.fields.some((f) => f.key === k))) a[k] = form.clientName;
    setAnswers(a);
  }, [form, dirty]);
  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => { e.preventDefault(); };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  const shell = (children: React.ReactNode) => <Shell>
    <Link href={`/client-form/${token}`} className="inline-flex items-center gap-1 text-sm text-primary hover:underline" data-testid="link-shared-back"><ArrowLeft className="w-4 h-4" />All forms</Link>
    {children}
  </Shell>;

  if (isLoading) return shell(<><Skeleton className="h-10 w-2/3" /><Skeleton className="h-96 w-full" /></>);
  if (isError || !form) return <LinkError error={loadError} retry={() => void refetch()} />;

  const t = form.template;
  const download = () => downloadClientFormPdf({ template: t, answers, clientName: form.clientName,
    statusLine: form.submitted ? `Sent back ${form.submittedAt ? new Date(form.submittedAt).toLocaleString("en-GB") : ""}` : "Not yet sent back" });
  const set = (k: string, v: string) => { setDirty(true); setAnswers((p) => ({ ...p, [k]: v })); };

  async function send() {
    if (!form) return;
    setError("");
    if (!window.confirm("Send this form to Unique Homecare? You won't be able to change it through this link afterwards.")) return;
    try {
      const done = await submit.mutateAsync({ token, formKey, data: { revision: form.revision, templateVersion: t.version, answers, submittedByName: name.trim() } });
      setDirty(false); loaded.current = done.revision; setAnswers(done.answers);
      void refetch();
      void qc.invalidateQueries({ queryKey: getGetSharedClientFormPackQueryKey(token) });
    } catch (e) { setError(errorMessage(e, "The form was not sent. Check your connection and try again.")); }
  }

  return shell(<>
    <Card><CardContent className="space-y-2 p-6">
      <p className="text-xs text-muted-foreground">{t.code} · {t.regulations}</p>
      <h1 className="text-2xl font-semibold">{t.title}</h1>
      <p className="text-sm">For <span className="font-medium">{form.clientName}</span> · shared with {form.recipientName}</p>
      <p className="text-sm text-muted-foreground">{t.description}</p>
      <div className="flex flex-wrap items-center gap-2 pt-1">
        <Button size="sm" variant="outline" onClick={download} data-testid="button-shared-download"><Download className="w-4 h-4 mr-1" />Download PDF</Button>
        <span className="text-xs text-muted-foreground">Link expires {new Date(form.expiresAt).toLocaleDateString("en-GB")}</span>
      </div>
    </CardContent></Card>

    {form.submitted
      ? <Card><CardContent className="space-y-2 p-6">
        <p className="flex items-center gap-2 font-semibold text-emerald-700"><CheckCircle2 className="w-5 h-5" />Thank you — this form has been sent to Unique Homecare</p>
        <p className="text-sm text-muted-foreground">The office will check it. Download a copy for your records using the button above, or go back to <Link href={`/client-form/${token}`} className="underline">all forms</Link> to continue. If something needs changing, contact the office on 01995 638083.</p>
      </CardContent></Card>
      : <Card><CardContent className="space-y-6 p-6">
        <p className="text-sm text-muted-foreground">Fill in or check the answers below, type your name where a signature is needed, then send the form back. Fields marked * are needed before the office can finalise it.</p>
        <FormFields template={t} answers={answers} editable onChange={set} />
        <div className="space-y-3 border-t pt-4">
          <div className="space-y-1.5 sm:max-w-sm"><Label htmlFor="shared-name">Your full name<span className="text-destructive"> *</span></Label>
            <Input id="shared-name" value={name} maxLength={200} autoComplete="name" onChange={(e) => setName(e.target.value)} data-testid="input-shared-name" /></div>
          {error && <p role="alert" className="text-sm text-destructive">{error}{errorStatus(submit.error) === 409 && <> <button className="underline" onClick={() => { setDirty(false); loaded.current = null; void refetch(); }}>Reload form</button></>}</p>}
          <Button disabled={!name.trim() || submit.isPending} onClick={() => void send()} data-testid="button-shared-submit">{submit.isPending ? "Sending…" : "Send to Unique Homecare"}</Button>
        </div>
      </CardContent></Card>}
  </>);
}
