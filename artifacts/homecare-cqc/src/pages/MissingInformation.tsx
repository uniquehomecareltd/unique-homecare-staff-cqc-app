import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "wouter";
import { useAuth } from "@workspace/replit-auth-web";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useToast } from "@/hooks/use-toast";
import {
  downloadInspectorPackPdf,
  getInspectorPackCsvUrl,
} from "@/lib/inspector-exports-pdf";
import {
  AlertTriangle,
  Calendar,
  ClipboardCheck,
  Download,
  ExternalLink,
  FileDown,
  Users,
} from "lucide-react";

interface MissingInfoResponse {
  counts: {
    clientProfilesMissingDob: number;
    draftClientProfiles: number;
    spotChecksMissingVisitDate: number;
    draftStaffSurveys: number;
    monthsWithAuditGaps: number;
    possibleDuplicates: number;
  };
  activeRosterCount: number;
  clientProfilesMissingDob: Array<{ id: string; name: string; status: string; href: string }>;
  draftClientProfiles: Array<{ id: string; name: string; dateOfBirth: string | null; href: string }>;
  spotChecksMissingVisitDate: Array<{
    id: number;
    mentorName: string;
    staffObserved: string | null;
    clientIdentifier: string | null;
    status: string;
    createdAt: string;
    href: string;
  }>;
  draftStaffSurveys: Array<{
    id: number;
    staffName: string;
    supervisorName: string | null;
    surveyType: string;
    createdAt: string;
    href: string;
  }>;
  monthlyAuditGaps: Array<{
    month: string;
    activeClientCount: number;
    auditedCount: number;
    signedOffCount: number;
    unsignedCount: number;
    notAuditedCount: number;
    unsignedAudits: Array<{ id: number; clientName: string; status: string }>;
    notAuditedClients: Array<{ key: string; clientName: string; reference: string | null; href: string }>;
  }>;
  possibleDuplicates: Array<{
    key: string;
    label: string;
    reason: string;
    records: Array<{
      kind: "client_profile" | "care_client";
      id: string | number;
      name: string;
      preferredName: string | null;
      reference: string | null;
      dateOfBirth: string | null;
      status: string | null;
      href: string;
    }>;
  }>;
}

function formatUkDate(iso: string | null | undefined): string {
  if (!iso) return "—";
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  if (m) return `${m[3]}/${m[2]}/${m[1]}`;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return `${String(d.getDate()).padStart(2, "0")}/${String(d.getMonth() + 1).padStart(2, "0")}/${d.getFullYear()}`;
}

function formatMonthUk(ym: string): string {
  const m = /^(\d{4})-(\d{2})$/.exec(ym);
  return m ? `${m[2]}/${m[1]}` : ym;
}

export default function MissingInformation() {
  const { user } = useAuth();
  const { toast } = useToast();
  const [exportingPdf, setExportingPdf] = useState(false);

  const { data, isLoading, isError, error } = useQuery<MissingInfoResponse>({
    queryKey: ["missing-information"],
    enabled: user?.role === "admin",
    queryFn: async () => {
      const res = await fetch(`${import.meta.env.BASE_URL}api/manager-tools/missing-information`, {
        credentials: "include",
      });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body.error || "Unable to load missing information report.");
      }
      return res.json();
    },
  });

  if (user?.role !== "admin") {
    return (
      <div className="max-w-lg mx-auto py-16 text-center space-y-2">
        <h1 className="text-xl font-semibold">Manager access only</h1>
        <p className="text-sm text-muted-foreground">
          Missing required information is only available to registered managers.
        </p>
      </div>
    );
  }

  async function handlePdfExport() {
    setExportingPdf(true);
    try {
      await downloadInspectorPackPdf();
      toast({ title: "Inspector Evidence Pack PDF downloaded" });
    } catch (err) {
      toast({ title: "PDF export failed", description: (err as Error).message, variant: "destructive" });
    } finally {
      setExportingPdf(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="text-3xl font-bold tracking-tight">Missing Required Information</h1>
          <p className="text-muted-foreground mt-2">
            Read-only inspection-readiness check across client profiles, visit spot checks, staff development surveys,
            monthly audits, and possible duplicate clients.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" size="sm" onClick={() => void handlePdfExport()} disabled={exportingPdf}>
            <FileDown className="w-4 h-4 mr-1.5" />
            {exportingPdf ? "Preparing PDF..." : "Inspector Pack (PDF)"}
          </Button>
          <Button variant="outline" size="sm" asChild>
            <a href={getInspectorPackCsvUrl()} download>
              <Download className="w-4 h-4 mr-1.5" />
              Inspector Pack (CSV)
            </a>
          </Button>
        </div>
      </div>

      {isError && (
        <div role="alert" className="rounded-lg border border-destructive/40 bg-destructive/10 p-4 text-sm text-destructive">
          {(error as Error)?.message ?? "Could not load missing information report."}
        </div>
      )}

      {isLoading ? (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {[1, 2, 3, 4, 5, 6].map((i) => <Skeleton key={i} className="h-24 w-full" />)}
        </div>
      ) : data && (
        <>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <Card>
              <CardContent className="p-4">
                <p className="text-xs font-medium text-muted-foreground uppercase tracking-wider">Profiles missing DOB</p>
                <p className="text-2xl font-bold mt-1">{data.counts.clientProfilesMissingDob}</p>
              </CardContent>
            </Card>
            <Card>
              <CardContent className="p-4">
                <p className="text-xs font-medium text-muted-foreground uppercase tracking-wider">Draft client profiles</p>
                <p className="text-2xl font-bold mt-1">{data.counts.draftClientProfiles}</p>
              </CardContent>
            </Card>
            <Card>
              <CardContent className="p-4">
                <p className="text-xs font-medium text-muted-foreground uppercase tracking-wider">Spot checks missing visit date</p>
                <p className="text-2xl font-bold mt-1">{data.counts.spotChecksMissingVisitDate}</p>
              </CardContent>
            </Card>
            <Card>
              <CardContent className="p-4">
                <p className="text-xs font-medium text-muted-foreground uppercase tracking-wider">Draft staff surveys</p>
                <p className="text-2xl font-bold mt-1">{data.counts.draftStaffSurveys}</p>
              </CardContent>
            </Card>
            <Card>
              <CardContent className="p-4">
                <p className="text-xs font-medium text-muted-foreground uppercase tracking-wider">Months with audit gaps</p>
                <p className="text-2xl font-bold mt-1">{data.counts.monthsWithAuditGaps}</p>
                <p className="text-xs text-muted-foreground mt-0.5">Active roster: {data.activeRosterCount} clients</p>
              </CardContent>
            </Card>
            <Card>
              <CardContent className="p-4">
                <p className="text-xs font-medium text-muted-foreground uppercase tracking-wider">Possible duplicate clients</p>
                <p className="text-2xl font-bold mt-1">{data.counts.possibleDuplicates}</p>
              </CardContent>
            </Card>
          </div>

          <div className="grid gap-6 lg:grid-cols-2">
            {/* Profiles missing DOB */}
            <Card>
              <CardHeader>
                <CardTitle className="text-base flex items-center gap-2">
                  <Calendar className="w-4 h-4 text-amber-600" />
                  Client profiles missing Date of Birth ({data.counts.clientProfilesMissingDob})
                </CardTitle>
                <CardDescription>Date of birth is required before a client profile can be marked Reviewed.</CardDescription>
              </CardHeader>
              <CardContent>
                {data.clientProfilesMissingDob.length === 0 ? (
                  <p className="text-sm text-muted-foreground">All active client profiles have a date of birth recorded.</p>
                ) : (
                  <ul className="divide-y text-sm">
                    {data.clientProfilesMissingDob.map((p) => (
                      <li key={p.id} className="py-2 flex items-center justify-between gap-2">
                        <div>
                          <span className="font-medium">{p.name}</span>
                          <Badge variant="outline" className="ml-2 text-xs">{p.status}</Badge>
                        </div>
                        <Link href={p.href} className="text-primary hover:underline inline-flex items-center gap-1 text-xs">
                          Open <ExternalLink className="w-3 h-3" />
                        </Link>
                      </li>
                    ))}
                  </ul>
                )}
              </CardContent>
            </Card>

            {/* Draft client profiles */}
            <Card>
              <CardHeader>
                <CardTitle className="text-base flex items-center gap-2">
                  <ClipboardCheck className="w-4 h-4 text-amber-600" />
                  Draft client profiles ({data.counts.draftClientProfiles})
                </CardTitle>
                <CardDescription>Draft profiles are excluded from whole-service AI review until marked Reviewed.</CardDescription>
              </CardHeader>
              <CardContent>
                {data.draftClientProfiles.length === 0 ? (
                  <p className="text-sm text-muted-foreground">No draft client profiles.</p>
                ) : (
                  <ul className="divide-y text-sm">
                    {data.draftClientProfiles.map((p) => (
                      <li key={p.id} className="py-2 flex items-center justify-between gap-2">
                        <div>
                          <span className="font-medium">{p.name}</span>
                          <span className="text-xs text-muted-foreground ml-2">
                            DOB: {p.dateOfBirth ? formatUkDate(p.dateOfBirth) : "Missing"}
                          </span>
                        </div>
                        <Link href={p.href} className="text-primary hover:underline inline-flex items-center gap-1 text-xs">
                          Open <ExternalLink className="w-3 h-3" />
                        </Link>
                      </li>
                    ))}
                  </ul>
                )}
              </CardContent>
            </Card>

            {/* Spot checks missing visit date */}
            <Card>
              <CardHeader>
                <CardTitle className="text-base flex items-center gap-2">
                  <AlertTriangle className="w-4 h-4 text-amber-600" />
                  Visit spot checks missing Visit Date ({data.counts.spotChecksMissingVisitDate})
                </CardTitle>
                <CardDescription>A visit date is required before a spot check can be submitted or reviewed.</CardDescription>
              </CardHeader>
              <CardContent>
                {data.spotChecksMissingVisitDate.length === 0 ? (
                  <p className="text-sm text-muted-foreground">All visit spot checks have a visit date recorded.</p>
                ) : (
                  <ul className="divide-y text-sm">
                    {data.spotChecksMissingVisitDate.map((s) => (
                      <li key={s.id} className="py-2 flex items-center justify-between gap-2">
                        <div>
                          <span className="font-medium">
                            Spot check #{s.id} — {s.staffObserved || "Staff not named"}
                          </span>
                          <p className="text-xs text-muted-foreground">
                            Mentor: {s.mentorName} · Status: {s.status} · Created {formatUkDate(s.createdAt)}
                          </p>
                        </div>
                        <Link href={s.href} className="text-primary hover:underline inline-flex items-center gap-1 text-xs shrink-0">
                          Open <ExternalLink className="w-3 h-3" />
                        </Link>
                      </li>
                    ))}
                  </ul>
                )}
              </CardContent>
            </Card>

            {/* Draft staff surveys */}
            <Card>
              <CardHeader>
                <CardTitle className="text-base flex items-center gap-2">
                  <Users className="w-4 h-4 text-amber-600" />
                  Draft staff development surveys ({data.counts.draftStaffSurveys})
                </CardTitle>
                <CardDescription>Surveys still in draft status rather than completed.</CardDescription>
              </CardHeader>
              <CardContent>
                {data.draftStaffSurveys.length === 0 ? (
                  <p className="text-sm text-muted-foreground">No draft staff development surveys.</p>
                ) : (
                  <ul className="divide-y text-sm">
                    {data.draftStaffSurveys.map((s) => (
                      <li key={s.id} className="py-2 flex items-center justify-between gap-2">
                        <div>
                          <span className="font-medium">{s.staffName}</span>
                          <p className="text-xs text-muted-foreground">
                            {s.surveyType} · Supervisor: {s.supervisorName || "Not set"} · Created {formatUkDate(s.createdAt)}
                          </p>
                        </div>
                        <Link href={s.href} className="text-primary hover:underline inline-flex items-center gap-1 text-xs shrink-0">
                          Open <ExternalLink className="w-3 h-3" />
                        </Link>
                      </li>
                    ))}
                  </ul>
                )}
              </CardContent>
            </Card>
          </div>

          {/* Monthly audit gaps */}
          <Card>
            <CardHeader>
              <CardTitle className="text-base">Monthly audits: missing or unsigned coverage</CardTitle>
              <CardDescription>
                Compared against the reconciled active client roster ({data.activeRosterCount} active clients). Read-only — no audits are auto-created.
              </CardDescription>
            </CardHeader>
            <CardContent>
              {data.monthlyAuditGaps.length === 0 ? (
                <p className="text-sm text-muted-foreground">All active clients have signed-off audits for recorded months.</p>
              ) : (
                <div className="space-y-4">
                  {data.monthlyAuditGaps.map((g) => (
                    <div key={g.month} className="rounded-lg border p-4 space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="font-semibold">Month {formatMonthUk(g.month)}</div>
                        <div className="flex flex-wrap gap-2 text-xs">
                          <Badge variant="outline">{g.auditedCount} of {g.activeClientCount} audited</Badge>
                          <Badge variant="outline" className="text-emerald-700 border-emerald-200 bg-emerald-50">{g.signedOffCount} signed off</Badge>
                          {g.unsignedCount > 0 && <Badge variant="secondary">{g.unsignedCount} unsigned</Badge>}
                          {g.notAuditedCount > 0 && <Badge variant="outline" className="text-amber-800 border-amber-200 bg-amber-50">{g.notAuditedCount} not yet audited</Badge>}
                        </div>
                      </div>
                      {g.unsignedAudits.length > 0 && (
                        <p className="text-xs text-muted-foreground">
                          <span className="font-medium text-foreground">In progress / draft:</span>{" "}
                          {g.unsignedAudits.map((a) => `${a.clientName} (${a.status})`).join(", ")}
                        </p>
                      )}
                      {g.notAuditedClients.length > 0 && (
                        <p className="text-xs text-muted-foreground">
                          <span className="font-medium text-foreground">Active clients with no audit:</span>{" "}
                          {g.notAuditedClients.map((c) => c.clientName).join(", ")}
                        </p>
                      )}
                      <div>
                        <Link href="/monthly-audits" className="text-xs text-primary hover:underline inline-flex items-center gap-1">
                          Open Monthly Audits <ExternalLink className="w-3 h-3" />
                        </Link>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>

          {/* Possible duplicate clients */}
          <Card>
            <CardHeader>
              <CardTitle className="text-base">Possible duplicate clients ({data.counts.possibleDuplicates})</CardTitle>
              <CardDescription>
                Likely duplicate records across Client Profiles and Client Care Plans (excluding intentional profile links). Review manually — nothing is merged automatically.
              </CardDescription>
            </CardHeader>
            <CardContent>
              {data.possibleDuplicates.length === 0 ? (
                <p className="text-sm text-muted-foreground">No likely duplicate clients detected.</p>
              ) : (
                <div className="space-y-3">
                  {data.possibleDuplicates.map((group) => (
                    <div key={group.key} className="rounded-lg border p-3 space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-semibold text-sm">{group.label}</span>
                        <span className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded px-2 py-0.5">{group.reason}</span>
                      </div>
                      <ul className="divide-y text-xs">
                        {group.records.map((r) => (
                          <li key={`${r.kind}:${r.id}`} className="py-1.5 flex items-center justify-between gap-2">
                            <div>
                              <Badge variant="outline" className="mr-2 text-[10px]">
                                {r.kind === "client_profile" ? "Client Profile" : "Care Plan"}
                              </Badge>
                              <span className="font-medium">{r.name}</span>
                              {r.reference && <span className="text-muted-foreground ml-1.5">Ref: {r.reference}</span>}
                              {r.dateOfBirth && <span className="text-muted-foreground ml-1.5">DOB: {formatUkDate(r.dateOfBirth)}</span>}
                              {r.status && <span className="text-muted-foreground ml-1.5">({r.status})</span>}
                            </div>
                            <Link href={r.href} className="text-primary hover:underline inline-flex items-center gap-1">
                              Inspect <ExternalLink className="w-3 h-3" />
                            </Link>
                          </li>
                        ))}
                      </ul>
                    </div>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>
        </>
      )}
    </div>
  );
}
