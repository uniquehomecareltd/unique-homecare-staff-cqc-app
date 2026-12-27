import { useState } from "react";
import { useAuth } from "@workspace/auth-web";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogTrigger,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Badge } from "@/components/ui/badge";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { UserPlus, Copy, Check, Users, MoreHorizontal, ShieldCheck, ShieldOff, KeyRound, ClipboardPenLine, ListChecks } from "lucide-react";
import { useToast } from "@/hooks/use-toast";
import { useSetVisitMentor, useSetStaffArchived, useCancelStaffInvite } from "@workspace/api-client-react";
import { copyToClipboard } from "@/lib/utils";
import { HandoverChecklist } from "@/components/staff/HandoverChecklist";

interface StaffMember {
  id: string;
  email: string | null;
  staffCode: string | null;
  firstName: string | null;
  lastName: string | null;
  role: string;
  isVisitMentor: boolean;
  createdAt: string;
  archivedAt: string | null;
}

interface PendingInvite {
  id: string;
  email: string;
  name: string;
  staffCode: string | null;
  expiresAt: string;
  createdAt: string;
}

interface StaffListResponse {
  staff: StaffMember[];
  invites: PendingInvite[];
}

function displayName(s: StaffMember) {
  if (s.firstName || s.lastName) return [s.firstName, s.lastName].filter(Boolean).join(" ");
  return s.email ?? "Unknown";
}

function InviteDialog({ onInvited }: { onInvited: (token: string, staffCode: string) => void }) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [staffCode, setStaffCode] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    setSubmitting(true);
    try {
      const res = await fetch("/api/auth/invite", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name, email, staffCode }),
      });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        setError((body as { error?: string }).error ?? "Something went wrong.");
        return;
      }
      const data = await res.json() as { token: string; staffCode: string };
      setOpen(false);
      setName("");
      setEmail("");
      setStaffCode("");
      onInvited(data.token, data.staffCode);
    } catch {
      setError("Network error. Please try again.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button>
          <UserPlus className="w-4 h-4 mr-2" />
          Add staff member
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Invite a staff member</DialogTitle>
        </DialogHeader>
        <form onSubmit={handleSubmit} className="space-y-4 pt-2">
          <div className="space-y-1.5">
            <Label htmlFor="inv-name">Their name</Label>
            <Input
              id="inv-name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              required
              autoFocus
              placeholder="Full name"
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="inv-staff-code">Staff code / ID</Label>
            <Input
              id="inv-staff-code"
              value={staffCode}
              onChange={(e) => setStaffCode(e.target.value.toUpperCase())}
              required
              placeholder="e.g. UH-123"
            />
            <p className="text-xs text-muted-foreground">Use 3–20 letters, numbers, or hyphens. The staff member will use this to sign in.</p>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="inv-email">Their email address</Label>
            <Input
              id="inv-email"
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
              placeholder="jane@example.com"
            />
          </div>
          {error && <p className="text-sm text-destructive">{error}</p>}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={submitting}>
              {submitting ? "Creating…" : "Create invite link"}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function LinkCard({ token, staffCode, label, onDismiss }: { token: string; staffCode: string; label: string; onDismiss: () => void }) {
  const [copied, setCopied] = useState(false);
  const origin = window.location.origin;
  const link = `${origin}/accept-invite/${token}`;

  function copy() {
    void copyToClipboard(link).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    });
  }

  return (
    <div className="rounded-lg border border-green-200 bg-green-50 p-4 space-y-3">
      <p className="text-sm font-medium text-green-900">{label}</p>
      <div className="rounded-md border border-green-200 bg-white px-3 py-2">
        <p className="text-xs text-green-700">Staff code</p>
        <p className="font-mono text-sm font-semibold text-green-950">{staffCode}</p>
      </div>
      <div className="flex gap-2">
        <Input value={link} readOnly className="text-xs font-mono bg-white" />
        <Button size="icon" variant="outline" onClick={copy} className="shrink-0">
          {copied ? <Check className="w-4 h-4 text-green-600" /> : <Copy className="w-4 h-4" />}
        </Button>
      </div>
      <p className="text-xs text-green-700">Share the staff code too. The link expires in 7 days and lets them set their own PIN.</p>
      <Button variant="ghost" size="sm" onClick={onDismiss} className="text-green-700 hover:text-green-900">
        Dismiss
      </Button>
    </div>
  );
}

export default function StaffManagement() {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const setVisitMentor = useSetVisitMentor();
  const archiveStaff = useSetStaffArchived();
  const [view, setView] = useState<"active" | "archived">("active");
  const [selected, setSelected] = useState<StaffMember | null>(null);
  const [archiveError, setArchiveError] = useState("");
  const [handoverFor, setHandoverFor] = useState<StaffMember | null>(null);
  const cancelInvite = useCancelStaffInvite();
  const [inviteToCancel, setInviteToCancel] = useState<PendingInvite | null>(null);
  const [cancelError, setCancelError] = useState("");
  const [activeToken, setActiveToken] = useState<{ token: string; staffCode: string; label: string } | null>(null);

  const { data, isLoading, isError, refetch } = useQuery<StaffListResponse>({
    queryKey: ["staff-list", user?.id, "including-archived"],
    enabled: user?.role === "admin",
    queryFn: async () => {
      const res = await fetch("/api/auth/staff?includeArchived=true", { credentials: "include" });
      if (!res.ok) throw new Error("Failed to load staff");
      return res.json() as Promise<StaffListResponse>;
    },
  });

  async function confirmArchive() {
    if (!selected) return;
    setArchiveError("");
    try {
      await archiveStaff.mutateAsync({ id: selected.id, data: { archived: !selected.archivedAt } });
      toast({ title: selected.archivedAt ? "Staff account restored" : "Staff archived — login access disabled",
        description: selected.archivedAt ? undefined : "Client assignments and paperwork are unchanged. Use Handover checklist on the Archived staff tab to follow them up." });
      setSelected(null);
      await queryClient.invalidateQueries();
    } catch {
      setArchiveError("Could not confirm the change. Please retry; no records will be deleted.");
    }
  }
  async function confirmCancelInvite() {
    if (!inviteToCancel) return;
    setCancelError("");
    try {
      await cancelInvite.mutateAsync({ id: inviteToCancel.id });
      toast({ title: `Invite cancelled — ${inviteToCancel.name}'s link no longer works` });
      setInviteToCancel(null);
    } catch (error) {
      const status = (error as { status?: number }).status;
      setCancelError(status === 409
        ? "This invite has already been accepted or cancelled, so nothing was changed. The list has been refreshed."
        : "Could not cancel the invite. The link has not been changed — please retry.");
    } finally {
      void queryClient.invalidateQueries({ queryKey: ["staff-list"] });
    }
  }
  const visibleStaff = data?.staff.filter(s => view === "archived" ? !!s.archivedAt : !s.archivedAt) ?? [];

  async function changeRole(id: string, newRole: "admin" | "staff") {
    const res = await fetch(`/api/auth/staff/${id}/role`, {
      method: "PATCH",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ role: newRole }),
    });
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      toast({ title: (body as { error?: string }).error ?? "Failed to update role", variant: "destructive" });
      return;
    }
    toast({ title: `Role updated to ${newRole}` });
    void queryClient.invalidateQueries({ queryKey: ["staff-list"] });
  }

  async function resetPin(id: string, name: string) {
    const res = await fetch(`/api/auth/staff/${id}/reset-pin`, {
      method: "POST",
      credentials: "include",
    });
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      toast({ title: (body as { error?: string }).error ?? "Failed to reset PIN", variant: "destructive" });
      return;
    }
    const body = await res.json().catch(() => ({})) as { oneTimePin?: string };
    toast({ title: body.oneTimePin
      ? `One-time PIN for ${name}: ${body.oneTimePin}. They must change it on next sign-in.`
      : `PIN reset for ${name}` });
    void queryClient.invalidateQueries({ queryKey: ["staff-list"] });
  }

  async function changeMentor(id: string, designated: boolean) {
    try {
      await setVisitMentor.mutateAsync({ id, data: { isVisitMentor: designated } });
      toast({ title: designated ? "Visit mentor designated" : "Visit mentor access removed" });
      void queryClient.invalidateQueries({ queryKey: ["staff-list"] });
      if (id === user?.id) window.location.reload();
    } catch (error) {
      toast({ title: error instanceof Error ? error.message : "Could not update mentor designation", variant: "destructive" });
    }
  }

  if (user?.role !== "admin") {
    return (
      <div className="p-8 text-center text-muted-foreground">
        You don't have permission to view this page.
      </div>
    );
  }

  return (
    <div className="p-6 max-w-3xl mx-auto space-y-8">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold flex items-center gap-2">
            <Users className="w-6 h-6" />
            Staff Management
          </h1>
          <p className="text-sm text-muted-foreground mt-1">
            Add staff, archive leavers, restore accounts, and manage access.
          </p>
        </div>
        <InviteDialog
          onInvited={(token, staffCode) => {
            setActiveToken({ token, staffCode, label: "Invite link created — share this with the staff member:" });
            void queryClient.invalidateQueries({ queryKey: ["staff-list"] });
          }}
        />
      </div>

      {activeToken && (
        <LinkCard
          token={activeToken.token}
          staffCode={activeToken.staffCode}
          label={activeToken.label}
          onDismiss={() => setActiveToken(null)}
        />
      )}

      <p className="text-sm text-muted-foreground">Archive staff who have left to stop their login access while retaining HR and care records. You can restore them later. Records are not permanently deleted.</p>
      <div className="flex gap-2">
        <Button variant={view === "active" ? "default" : "outline"} onClick={() => setView("active")}>Active staff ({data?.staff.filter(s => !s.archivedAt).length ?? 0})</Button>
        <Button variant={view === "archived" ? "default" : "outline"} onClick={() => setView("archived")}>Archived staff ({data?.staff.filter(s => !!s.archivedAt).length ?? 0})</Button>
      </div>
      <Dialog open={!!selected} onOpenChange={open => { if (!open && !archiveStaff.isPending) setSelected(null); }}>
        <DialogContent className="max-h-[90dvh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{selected?.archivedAt ? "Restore" : "Archive"} {selected ? displayName(selected) : "staff member"}?</DialogTitle>
            <DialogDescription>
              {selected?.archivedAt
                ? "This allows the staff member to sign in again using their existing staff code and PIN. Previous client assignments remain in place. Visit mentor access must be designated again if needed."
                : "This stops login access, signs them out and retires outstanding account links. Their HR paperwork and historical care records are kept. This does not delete records or reassign their clients."}
            </DialogDescription>
          </DialogHeader>
          {selected && !selected.archivedAt && <HandoverChecklist staffId={selected.id} name={displayName(selected)} />}
          {archiveError && <p role="alert" className="text-sm text-destructive">{archiveError}</p>}
          <div className="flex justify-end gap-2">
            <Button variant="outline" disabled={archiveStaff.isPending} onClick={() => setSelected(null)}>Cancel</Button>
            <Button disabled={archiveStaff.isPending} onClick={() => void confirmArchive()}>{archiveStaff.isPending ? "Saving…" : selected?.archivedAt ? "Restore staff" : "Archive staff"}</Button>
          </div>
        </DialogContent>
      </Dialog>
      <Dialog open={!!handoverFor} onOpenChange={open => { if (!open) setHandoverFor(null); }}>
        <DialogContent className="max-h-[90dvh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Handover checklist: {handoverFor ? displayName(handoverFor) : "staff member"}</DialogTitle>
            <DialogDescription>
              {handoverFor?.archivedAt
                ? `Archived ${new Date(handoverFor.archivedAt).toLocaleDateString("en-GB")}. Login is disabled, but these responsibilities and records were kept.`
                : "Responsibilities this staff member currently holds."}
            </DialogDescription>
          </DialogHeader>
          {handoverFor && <HandoverChecklist staffId={handoverFor.id} name={displayName(handoverFor)} />}
          <div className="flex justify-end">
            <Button variant="outline" onClick={() => setHandoverFor(null)}>Close</Button>
          </div>
        </DialogContent>
      </Dialog>
      <Dialog open={!!inviteToCancel} onOpenChange={open => { if (!open && !cancelInvite.isPending) setInviteToCancel(null); }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Cancel invite for {inviteToCancel?.name ?? "this person"}?</DialogTitle>
            <DialogDescription>
              The invite link sent to {inviteToCancel?.email ?? "them"} will stop working immediately, so it can't be used to create an account.
              Existing staff accounts are not affected, and a record of the invite is kept.
              {inviteToCancel?.staffCode ? ` Staff code ${inviteToCancel.staffCode} stays reserved, so use a different code if you invite them again.` : ""}
            </DialogDescription>
          </DialogHeader>
          {cancelError && <p role="alert" className="text-sm text-destructive">{cancelError}</p>}
          <div className="flex justify-end gap-2">
            <Button variant="outline" disabled={cancelInvite.isPending} onClick={() => setInviteToCancel(null)}>Keep invite</Button>
            <Button variant="destructive" data-testid="confirm-cancel-invite" disabled={cancelInvite.isPending} onClick={() => void confirmCancelInvite()}>
              {cancelInvite.isPending ? "Cancelling…" : "Cancel invite"}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
      {isError ? <div role="alert" className="space-y-2"><p>Unable to load staff.</p><Button onClick={() => void refetch()}>Try again</Button></div> : isLoading ? (
        <div className="flex justify-center py-12">
          <div className="animate-spin rounded-full h-6 w-6 border-b-2 border-primary" />
        </div>
      ) : (
        <>
          <div className="space-y-3">
            <h2 className="text-sm font-semibold uppercase tracking-wider text-muted-foreground">
              {view === "active" ? "Active" : "Archived"} staff ({visibleStaff.length})
            </h2>
            <div className="rounded-lg border divide-y">
              {visibleStaff.map((s) => (
                <div key={s.id} className="flex items-center justify-between px-4 py-3">
                  <div>
                    <p className="text-sm font-medium">{displayName(s)}</p>
                    <p className="text-xs font-mono text-muted-foreground">Staff code: {s.staffCode ?? "Not assigned"}</p>
                    <p className="text-xs text-muted-foreground">{s.email}</p>
                    {s.archivedAt && <p className="text-xs text-muted-foreground">Archived {new Date(s.archivedAt).toLocaleDateString("en-GB")} · Login disabled</p>}
                  </div>
                  <div className="flex items-center gap-2">
                    <Badge variant={s.role === "admin" ? "default" : "secondary"}>
                      {s.role}
                    </Badge>
                    {s.isVisitMentor && <Badge variant="outline">Visit mentor</Badge>}
                    <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <Button variant="ghost" size="icon" className="h-8 w-8" aria-label={`Manage ${displayName(s)}`}>
                            <MoreHorizontal className="w-4 h-4" />
                          </Button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end">
                          <DropdownMenuItem data-testid={`handover-staff-${s.id}`} onClick={() => setHandoverFor(s)}>
                            <ListChecks className="w-4 h-4 mr-2" />
                            Handover checklist
                          </DropdownMenuItem>
                          {s.id !== user.id && <DropdownMenuItem data-testid={`archive-staff-${s.id}`} onClick={() => { setArchiveError(""); setSelected(s); }}>
                            {s.archivedAt ? "Restore staff" : "Archive staff"}
                          </DropdownMenuItem>}
                          {!s.archivedAt && <>
                          <DropdownMenuItem data-testid={`toggle-mentor-${s.id}`} disabled={setVisitMentor.isPending}
                            onClick={() => void changeMentor(s.id, !s.isVisitMentor)}>
                            <ClipboardPenLine className="w-4 h-4 mr-2" />
                            {s.isVisitMentor ? "Remove visit mentor" : "Designate visit mentor"}
                          </DropdownMenuItem>
                          {s.id !== user.id && (s.role === "staff" ? (
                            <DropdownMenuItem onClick={() => void changeRole(s.id, "admin")}>
                              <ShieldCheck className="w-4 h-4 mr-2 text-primary" />
                              Make admin
                            </DropdownMenuItem>
                          ) : (
                            <DropdownMenuItem onClick={() => void changeRole(s.id, "staff")}>
                              <ShieldOff className="w-4 h-4 mr-2 text-muted-foreground" />
                              Remove admin
                            </DropdownMenuItem>
                          ))}
                          {s.id !== user.id && <>
                            <DropdownMenuSeparator />
                            <DropdownMenuItem onClick={() => void resetPin(s.id, displayName(s))}>
                              <KeyRound className="w-4 h-4 mr-2 text-amber-600" />
                              Reset PIN
                            </DropdownMenuItem>
                          </>}
                          </>}
                        </DropdownMenuContent>
                    </DropdownMenu>
                  </div>
                </div>
              ))}
              {!visibleStaff.length && (
                <div className="px-4 py-6 text-center text-sm text-muted-foreground">
                  No {view} staff accounts.
                </div>
              )}
            </div>
          </div>

          {(data?.invites.length ?? 0) > 0 && (
            <div className="space-y-3">
              <h2 className="text-sm font-semibold uppercase tracking-wider text-muted-foreground">
                Pending invites ({data?.invites.length})
              </h2>
              <div className="rounded-lg border divide-y">
                {data?.invites.map((inv) => (
                  <div key={inv.id} className="flex items-center justify-between px-4 py-3">
                    <div>
                      <p className="text-sm font-medium">{inv.name}</p>
                      <p className="text-xs font-mono text-muted-foreground">Staff code: {inv.staffCode ?? "Pending assignment"}</p>
                      <p className="text-xs text-muted-foreground">{inv.email}</p>
                    </div>
                    <div className="flex items-center gap-2">
                      <Badge variant="outline">Pending</Badge>
                      <Button
                        variant="ghost"
                        size="sm"
                        data-testid={`cancel-invite-${inv.id}`}
                        onClick={() => { setCancelError(""); setInviteToCancel(inv); }}
                      >
                        Cancel invite
                      </Button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}
