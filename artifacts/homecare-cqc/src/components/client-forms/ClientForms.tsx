import { useCallback, useState } from "react";
import { useListClientForms, getListClientFormsQueryKey } from "@workspace/api-client-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { ChevronRight, ClipboardList, Send, Users } from "lucide-react";
import { ShareLinks } from "./ShareLinks";
import { ClientFormEditor } from "./ClientFormEditor";
import { FormStatus } from "./FormStatus";

/** Admission and assessment paperwork for one client, completed and edited online. */
export function ClientForms({ clientId, clientName }: { clientId: number; clientName: string }) {
  const { data, isLoading, isError, refetch } = useListClientForms(clientId, {
    query: { queryKey: getListClientFormsQueryKey(clientId), staleTime: 15_000 } });
  const [open, setOpen] = useState<string | null>(null);
  const [dirty, setDirty] = useState(false);
  const [sending, setSending] = useState(false);
  const onDirtyChange = useCallback((d: boolean) => setDirty(d), []);
  const current = data?.forms.find((f) => f.key === open);

  function close(next: boolean) {
    if (next) return;
    if (dirty && !window.confirm("You have unsaved changes on this form. Close without saving?")) return;
    setDirty(false); setOpen(null);
  }

  return <section className="rounded-lg border bg-card p-5 space-y-3" data-testid="section-client-forms">
    <div className="flex flex-wrap items-start gap-3">
     <div className="min-w-0 flex-1">
      <h2 className="flex items-center gap-2 text-lg font-semibold"><ClipboardList className="w-5 h-5 text-primary" />Admission and assessment forms</h2>
      <p className="text-sm text-muted-foreground">{data?.canEdit
        ? "Fill in and update these forms online. Forms marked “Shared with carers” become visible, read-only, to this client's assigned carers once completed; the others stay manager-only."
        : "Completed forms your manager has shared for this client."}</p>
     </div>
     {data?.canEdit && <Button size="sm" onClick={() => setSending(true)} data-testid="button-cf-send-forms"><Send className="w-4 h-4 mr-1" />Send forms to complete</Button>}
    </div>
    {isLoading && <p className="text-sm text-muted-foreground">Loading forms…</p>}
    {isError && <div className="flex items-center gap-2 text-sm"><span className="text-destructive">Forms could not be loaded.</span><Button size="sm" variant="outline" onClick={() => void refetch()}>Try again</Button></div>}
    {data && (data.forms.length === 0
      ? <p className="text-sm text-muted-foreground">No completed forms have been shared yet.</p>
      : <ul className="divide-y rounded-md border">
        {data.forms.map((f) => <li key={f.key}>
          <button type="button" onClick={() => setOpen(f.key)} className="flex w-full flex-wrap items-center gap-3 p-3 text-left hover:bg-muted/40" data-testid={`button-open-form-${f.key}`}>
            <div className="min-w-0 flex-1">
              <p className="font-medium">{f.title}</p>
              <p className="text-xs text-muted-foreground">{f.code}
                {f.updatedAt && ` · Last saved ${new Date(f.updatedAt).toLocaleDateString("en-GB")} by ${f.updatedByName}`}
                {data.canEdit && f.sharedWithCarers && <span className="ml-1 inline-flex items-center gap-1"> · <Users className="w-3 h-3" />Shared with carers when complete</span>}</p>
            </div>
            <FormStatus status={f.status} />
            <ChevronRight className="w-4 h-4 text-muted-foreground" />
          </button>
        </li>)}
      </ul>)}

    <Dialog open={!!open} onOpenChange={close}>
      <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-4xl">
        <DialogHeader>
          <DialogTitle>{current?.title ?? "Form"}</DialogTitle>
          <DialogDescription>{clientName}</DialogDescription>
        </DialogHeader>
        {open && <ClientFormEditor key={open} clientId={clientId} clientName={clientName} formKey={open} onDirtyChange={onDirtyChange} />}
      </DialogContent>
    </Dialog>
    <Dialog open={sending} onOpenChange={setSending}>
      <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>Send forms to complete</DialogTitle>
          <DialogDescription>Create one private link for {clientName}'s forms. Tick the forms the person should fill in and sign.</DialogDescription>
        </DialogHeader>
        {sending && data && <ShareLinks clientId={clientId} forms={data.forms} />}
      </DialogContent>
    </Dialog>
  </section>;
}
