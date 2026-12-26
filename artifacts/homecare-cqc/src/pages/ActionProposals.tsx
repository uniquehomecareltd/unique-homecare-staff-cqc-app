import { useState } from "react";
import { Link } from "wouter";
import { useQueryClient } from "@tanstack/react-query";
import { useListActionProposals, useDecideActionProposal, getListActionProposalsQueryKey,
  getListActionsQueryKey, type ActionProposal } from "@workspace/api-client-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { StaffMemberPicker } from "@/components/shared/StaffMemberPicker";
import { useToast } from "@/hooks/use-toast";

function Proposal({ proposal }: { proposal: ActionProposal }) {
  const [draft, setDraft] = useState({ title: proposal.title,
    description: proposal.description, assignee: "", dueDate: "",
    priority: "Medium" });
  const mutation = useDecideActionProposal();
  const qc = useQueryClient();
  const { toast } = useToast();
  async function decide(decision: "accept" | "dismiss") {
    try {
      await mutation.mutateAsync({ id: proposal.id, data: {
        decision, sourceHash: proposal.sourceHash,
        ...(decision === "accept" ? {
          title: draft.title.trim(), description: draft.description.trim(),
          assignee: draft.assignee.trim(), dueDate: draft.dueDate,
          priority: draft.priority as "High" | "Medium" | "Low",
        } : {}),
      } });
      await qc.invalidateQueries({ queryKey: getListActionProposalsQueryKey() });
      await qc.invalidateQueries({ queryKey: getListActionsQueryKey() });
      toast({ title: decision === "accept" ? "Approved and added to Action Plan" : "Proposal dismissed" });
    } catch (e) {
      toast({ title: "Could not decide proposal", description: (e as Error).message,
        variant: "destructive" });
      await qc.invalidateQueries({ queryKey: getListActionProposalsQueryKey() });
    }
  }
  return <article className="border rounded-lg p-4 space-y-3 bg-card">
    <div><span className="text-xs font-semibold uppercase text-muted-foreground">Proposed · {proposal.kloeCode}</span>
      <h3 className="font-semibold">{proposal.title}</h3>
      <p className="text-sm whitespace-pre-wrap">{proposal.description}</p>
      <p className="text-xs mt-2">Source: <Link href={proposal.sourceHref} className="underline">
        {proposal.sourceLabel}</Link> · {proposal.sourceRefs.join(", ")}</p></div>
    <div className="grid gap-2 md:grid-cols-2">
      <label className="text-sm">Action title<Input value={draft.title}
        onChange={e => setDraft({ ...draft, title: e.target.value })} /></label>
      <div className="text-sm space-y-1">
        <span>Owner</span>
        <StaffMemberPicker
          value={draft.assignee}
          onChange={(val) => setDraft({ ...draft, assignee: val })}
          placeholder="Select person responsible"
        />
      </div>
      <label className="text-sm">Deadline<Input type="date" value={draft.dueDate}
        onChange={e => setDraft({ ...draft, dueDate: e.target.value })} /></label>
      <label className="text-sm">Priority<select className="block w-full rounded border bg-background p-2" value={draft.priority}
        onChange={e => setDraft({ ...draft, priority: e.target.value })}>
        <option>High</option><option>Medium</option><option>Low</option></select></label>
    </div>
    <label className="text-sm">Action details<Textarea value={draft.description}
      onChange={e => setDraft({ ...draft, description: e.target.value })} /></label>
    <div className="flex gap-2"><Button disabled={mutation.isPending || !draft.title.trim() ||
      !draft.assignee.trim() || !draft.dueDate} onClick={() => void decide("accept")}>Approve as active task</Button>
      <Button disabled={mutation.isPending} variant="outline" onClick={() => void decide("dismiss")}>Dismiss proposal</Button></div>
  </article>;
}

export function ActionProposals() {
  const { data, isLoading, error } = useListActionProposals({
    query: { queryKey: getListActionProposalsQueryKey(), refetchOnWindowFocus: true,
      refetchInterval: 30_000 },
  });
  const proposed = data?.filter(x => x.status === "proposed") ?? [];
  const history = data?.filter(x => x.status !== "proposed") ?? [];
  return <section className="space-y-3">
    <h2 className="text-xl font-semibold">Suggested follow-ups · manager approval required</h2>
    <p className="text-sm text-muted-foreground">Drafts are generated from recorded inspection findings and
      self-assessment actions required. Current whole-service AI review gaps appear only with valid
      separate consent and current source evidence. No draft becomes an active action automatically;
      verify the source before approving. The absence of a suggestion is not a compliance pass.</p>
    {isLoading ? <p>Checking recorded gaps…</p> : error ? <p role="alert" className="text-destructive">
      Could not load suggestions: {(error as Error).message}</p> :
      proposed.length === 0 ? <p className="text-sm text-muted-foreground">No current source-backed proposals awaiting review.</p> :
      <div className="grid gap-3">{proposed.map(p => <Proposal key={p.id} proposal={p} />)}</div>}
    {!!history.length && <details><summary className="cursor-pointer text-sm">
      Previous decisions and stale suggestions ({history.length})</summary>
      <div className="space-y-1 mt-2 text-sm">{history.map(p => <div key={p.id} className="border rounded p-2">
        {p.status} · {p.title} · <Link href={p.sourceHref} className="underline">{p.sourceLabel}</Link>
        {p.actionId && <> · <a href={`/actions#action-${p.actionId}`} className="underline">Active task #{p.actionId}</a></>}
      </div>)}</div></details>}
  </section>;
}