import { useEffect, useMemo, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import {
  useGetClientForm, useSaveClientForm, useListClientForms, getGetClientFormQueryKey, getListClientFormsQueryKey,
  type ClientFormRecord,
} from "@workspace/api-client-react";
import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { useToast } from "@/hooks/use-toast";
import { ChevronDown, Download, History, Link2, Printer } from "lucide-react";
import { errorMessage, errorStatus } from "@/components/staff-portal/shared";
import { printClientForm } from "./printForm";
import { FormStatus } from "./FormStatus";
import { FormFields } from "./FormFields";
import { ShareLinks } from "./ShareLinks";
import { downloadClientFormPdf } from "./formPdf";

const NAME_KEYS = new Set(["clientName", "name"]);

function initialAnswers(form: ClientFormRecord, clientName: string) {
  const a = { ...form.answers };
  if (form.status === "not_started") for (const s of form.template.sections) for (const f of s.fields)
    if (NAME_KEYS.has(f.key) && !a[f.key]) a[f.key] = clientName;
  return a;
}
export function ClientFormEditor({ clientId, clientName, formKey, onDirtyChange }: {
  clientId: number; clientName: string; formKey: string; onDirtyChange: (dirty: boolean) => void;
}) {
  const qc = useQueryClient();
  const { toast } = useToast();
  const { data: form, isLoading, isError, refetch } = useGetClientForm(clientId, formKey, {
    query: { queryKey: getGetClientFormQueryKey(clientId, formKey), staleTime: 0, refetchOnWindowFocus: false } });
  const save = useSaveClientForm();
  const { data: list } = useListClientForms(clientId, { query: { queryKey: getListClientFormsQueryKey(clientId), staleTime: 15_000 } });
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [dirty, setDirty] = useState(false);
  const [error, setError] = useState("");
  const [sharing, setSharing] = useState(false);
  const loadedRevision = useRef<number | null>(null);

  // Hydrate only when a different server revision arrives and there are no unsaved edits.
  useEffect(() => {
    if (!form || dirty || loadedRevision.current === form.revision) return;
    loadedRevision.current = form.revision;
    setAnswers(initialAnswers(form, clientName));
  }, [form, dirty, clientName]);
  useEffect(() => { onDirtyChange(dirty); }, [dirty, onDirtyChange]);

  const fields = useMemo(() => form?.template.sections.flatMap((s) => s.fields) ?? [], [form]);
  const requiredLeft = fields.filter((f) => f.required && !answers[f.key]?.trim()).length;

  if (isLoading) return <p className="text-sm text-muted-foreground">Loading form…</p>;
  if (isError || !form) return <div className="space-y-2"><p className="text-destructive">This form could not be loaded.</p><Button variant="outline" onClick={() => void refetch()}>Try again</Button></div>;
  const editable = form.canEdit;
  const set = (k: string, v: string) => { setDirty(true); setAnswers((p) => ({ ...p, [k]: v })); };

  async function submit(complete: boolean) {
    if (!form) return;
    setError("");
    if (complete && form.status !== "completed" && !window.confirm("Mark this form as complete? It will be recorded with your name and the time.")) return;
    try {
      const saved = await save.mutateAsync({ id: clientId, formKey, data: { revision: form.revision, templateVersion: form.template.version, answers, complete } });
      qc.setQueryData(getGetClientFormQueryKey(clientId, formKey), saved);
      loadedRevision.current = saved.revision;
      setAnswers(saved.answers); setDirty(false);
      void qc.invalidateQueries({ queryKey: getListClientFormsQueryKey(clientId) });
      toast({ title: complete ? "Form marked complete" : "Draft saved" });
    } catch (e) {
      setError(errorMessage(e, "The form was not saved. Check your connection and try again."));
      if (errorStatus(e) === 409) toast({ title: "Form changed elsewhere", description: "Copy any edits you need, then reload the form.", variant: "destructive" });
    }
  }
  function reload() {
    if (dirty && !window.confirm("Discard your unsaved changes and load the latest version?")) return;
    setDirty(false); loadedRevision.current = null; void refetch();
  }

  const statusLine = form.status === "completed" && form.completedAt
    ? `Completed by ${form.completedByName ?? ""} on ${new Date(form.completedAt).toLocaleString("en-GB")}`
    : dirty ? "DRAFT - includes unsaved changes" : "DRAFT - not marked complete";

  return <div className="space-y-6" data-testid={`client-form-${formKey}`}>
    <div className="flex flex-wrap items-center gap-2 text-sm">
      <FormStatus status={form.status} />
      <span className="text-muted-foreground">{form.template.code} · {form.template.regulations}</span>
      {form.completedAt && <span className="text-muted-foreground">· Completed by {form.completedByName} on {new Date(form.completedAt).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" })}</span>}
<div className="ml-auto flex flex-wrap gap-2">
        {editable && <Button size="sm" variant={sharing ? "secondary" : "outline"} onClick={() => setSharing((v) => !v)} data-testid="button-cf-share"><Link2 className="w-4 h-4 mr-1" />Share link</Button>}
        <Button size="sm" variant="outline" onClick={() => downloadClientFormPdf({ template: form.template, answers, clientName, statusLine })} data-testid="button-cf-download">
          <Download className="w-4 h-4 mr-1" />Download PDF</Button>
        <Button size="sm" variant="outline" onClick={() => { if (!printClientForm(form, answers, clientName)) toast({ title: "Allow pop-ups to print this form", variant: "destructive" }); }} data-testid="button-cf-print">
          <Printer className="w-4 h-4 mr-1" />Print</Button>
      </div>
    </div>
    {editable && sharing && list && <div className="rounded-md border bg-muted/20 p-4"><ShareLinks clientId={clientId} forms={list.forms} initialKeys={[formKey]} onlyForForm={formKey} /></div>}
    <p className="text-sm text-muted-foreground">{form.template.description}</p>
    {form.outdatedTemplate && <p className="rounded border border-amber-200 bg-amber-50 p-2 text-sm text-amber-900">This form was saved on an earlier version of the template. Check the answers before completing it again.</p>}
    {editable && form.status === "completed" && <p className="rounded border bg-muted/40 p-2 text-sm">Saving as a draft returns this form to draft. Use “Save and mark complete” to keep it complete.</p>}

    <FormFields template={form.template} answers={answers} editable={editable} onChange={set} />

    {editable && <div className="sticky bottom-0 -mx-6 space-y-2 border-t bg-background px-6 py-3">
      {error && <p role="alert" className="text-sm text-destructive">{error}{errorStatus(save.error) === 409 && <> <button className="underline" onClick={reload}>Reload form</button></>}</p>}
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="outline" disabled={save.isPending || (!dirty && form.status !== "completed")} onClick={() => void submit(false)} data-testid="button-cf-draft">Save draft</Button>
        <Button disabled={save.isPending || (!dirty && form.status === "completed")} onClick={() => void submit(true)} data-testid="button-cf-complete">
          {save.isPending ? "Saving…" : "Save and mark complete"}</Button>
        <span className="text-xs text-muted-foreground">{requiredLeft ? `${requiredLeft} required field${requiredLeft === 1 ? "" : "s"} (*) left before it can be completed` : "All required fields filled"}{dirty ? " · Unsaved changes" : ""}</span>
      </div>
    </div>}

    {form.history.length > 0 && <Collapsible>
      <CollapsibleTrigger className="flex items-center gap-2 text-sm font-medium"><History className="w-4 h-4" />History ({form.history.length})<ChevronDown className="w-4 h-4" /></CollapsibleTrigger>
      <CollapsibleContent><ol className="mt-2 space-y-1 border-l pl-4 text-sm">
        {[...form.history].reverse().map((h, i) => <li key={i}><span className="font-medium">{h.action.replace(/_/g, " ")}</span> · {h.actor} · <span className="text-muted-foreground">{new Date(h.at).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" })}</span>{h.notes && <p className="text-muted-foreground">{h.notes}</p>}</li>)}
      </ol></CollapsibleContent>
    </Collapsible>}
  </div>;
}
