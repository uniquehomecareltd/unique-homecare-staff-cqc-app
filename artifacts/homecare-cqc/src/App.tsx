import { Switch, Route, Router as WouterRouter, Link } from "wouter";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useState, useEffect } from "react";
import { Toaster } from "@/components/ui/toaster";
import { TooltipProvider } from "@/components/ui/tooltip";
import { AppLayout } from "@/components/layout/AppLayout";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import NotFound from "@/pages/not-found";
import Dashboard from "@/pages/Dashboard";
import StaffDashboard from "@/pages/StaffDashboard";
import KloeBrowser from "@/pages/KloeBrowser";
import KloeDetail from "@/pages/KloeDetail";
import EvidenceLibrary from "@/pages/EvidenceLibrary";
import ActionPlan from "@/pages/ActionPlan";
import AuditLog from "@/pages/AuditLog";
import MonthlyAudits from "@/pages/MonthlyAudits";
import VisitSpotChecks from "@/pages/VisitSpotChecks";
import Documents from "@/pages/Documents";
import FeedbackLog from "@/pages/FeedbackLog";
import ContinuousImprovement from "@/pages/ContinuousImprovement";
import ResponsiveCare from "@/pages/ResponsiveCare";
import QuestionnairesOverview from "@/pages/QuestionnairesOverview";
import QuestionnaireForm from "@/pages/QuestionnaireForm";
import StaffSurveys from "@/pages/StaffSurveys";
import StaffSurveyForm from "@/pages/StaffSurveyForm";
import FamilySurveys from "@/pages/FamilySurveys";
import FamilyRespond from "@/pages/FamilyRespond";
import SharedClientForm from "@/pages/SharedClientForm";
import StaffRespond from "@/pages/StaffRespond";
import WellbeingRespond from "@/pages/WellbeingRespond";
import StaffSurveyPublicRespond from "@/pages/StaffSurveyPublicRespond";
import AcceptInvite from "@/pages/AcceptInvite";
import SetupAdmin from "@/pages/SetupAdmin";
import StaffManagement from "@/pages/StaffManagement";
import Clients from "@/pages/Clients";
import CareClients from "@/pages/CareClients";
import ClientDetail from "@/pages/ClientDetail";
import ForgotPin from "@/pages/ForgotPin";
import OwnerBootstrap from "@/pages/OwnerBootstrap";
import ResetPin from "@/pages/ResetPin";
import { useAuth } from "@workspace/auth-web";
import logo from "/unique-homecare-logo.png";
import ClientProfile from "@/pages/ClientProfile";
import ServiceReview from "@/pages/ServiceReview";
import DataReview from "@/pages/DataReview";
import MissingInformation from "@/pages/MissingInformation";
import StaffPortal from "@/pages/StaffPortal";
import HealthForm from "@/pages/HealthForm";
import StaffHr from "@/pages/StaffHr";
import Safeguarding from "@/pages/Safeguarding";
import Incidents from "@/pages/Incidents"; // KLO93
import ExpiryRadar from "@/pages/ExpiryRadar";
import EvidenceBinder from "@/pages/EvidenceBinder";
import ActionTracker from "@/pages/ActionTracker";
import RecruitmentApply from "@/pages/RecruitmentApply";
import RecruitmentReference from "@/pages/RecruitmentReference";
import PrivacyPolicy from "@/pages/PrivacyPolicy"; // KLO93PRIVACY
import ImportReplit from "@/pages/ImportReplit";

const queryClient = new QueryClient();

function ChangePINScreen({ onDone }: { onDone: () => void }) {
  const [pin, setPin] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    if (pin.length < 4) { setError("PIN must be at least 4 characters."); return; }
    if (pin === "0000") { setError("You cannot keep 0000 as your PIN — please choose a new one."); return; }
    if (pin !== confirm) { setError("PINs do not match."); return; }
    setSubmitting(true);
    try {
      const res = await fetch("/api/auth/change-pin", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ pin }),
      });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        setError((body as { error?: string }).error ?? "Something went wrong.");
        return;
      }
      onDone();
    } catch {
      setError("Network error. Please try again.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="min-h-screen bg-gradient-to-br from-slate-50 to-slate-100 flex items-center justify-center p-4">
      <div className="bg-white rounded-2xl shadow-lg border p-8 w-full max-w-sm space-y-6">
        <img src={logo} alt="Unique Homecare" className="h-14 mx-auto object-contain" />
        <div className="text-center">
          <h1 className="text-xl font-bold text-foreground">Set your PIN</h1>
          <p className="text-sm text-muted-foreground mt-1">Choose a new PIN — you'll use this every time you sign in.</p>
        </div>
        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="new-pin">New PIN</Label>
            <Input
              id="new-pin"
              type="password"
              autoComplete="new-password"
              placeholder="At least 4 characters"
              value={pin}
              onChange={(e) => setPin(e.target.value)}
              required
              autoFocus
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="confirm-pin">Confirm PIN</Label>
            <Input
              id="confirm-pin"
              type="password"
              autoComplete="new-password"
              value={confirm}
              onChange={(e) => setConfirm(e.target.value)}
              required
            />
          </div>
          {error && <p className="text-sm text-destructive">{error}</p>}
          <Button type="submit" className="w-full" size="lg" disabled={submitting}>
            {submitting ? "Saving…" : "Save PIN & continue"}
          </Button>
        </form>
      </div>
    </div>
  );
}

function LoginScreen({ refetch }: { refetch: () => void }) {
  const [staffCode, setStaffCode] = useState("");
  const [pin, setPin] = useState("");
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [needsSetup, setNeedsSetup] = useState(false);
  const [mustChangePIN, setMustChangePIN] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    setSubmitting(true);
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 15_000);
    try {
      const res = await fetch("/api/auth/login", {
        method: "POST",
        credentials: "include",
        redirect: "manual",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ staffCode, password: pin }),
        signal: controller.signal,
      });
      if (res.type === "opaqueredirect" || res.status === 0 || (res.status === 401 && res.headers.get("content-type")?.includes("text/html"))) {
        setError("Grok Bot sign-in expired. Sign in again, then retry.");
        return;
      }
      if (res.status === 403) { setNeedsSetup(true); return; }
      const raw = await res.text();
      let body: { error?: string; mustChangePIN?: boolean } = {};
      try { body = JSON.parse(raw) as typeof body; } catch { body = {}; }
      if (res.status === 401 && body.error === "sign_in_required") {
        setError("Grok Bot sign-in expired. Sign in again, then retry.");
        return;
      }
      if (!res.ok) {
        setError(body.error ?? `Sign-in failed (HTTP ${res.status}). ${raw.trim().slice(0, 180) || "No reason returned."}`);
        return;
      }
      if (body.mustChangePIN) { setMustChangePIN(true); return; }
      refetch();
    } catch (error) {
      setError(error instanceof DOMException && error.name === "AbortError"
        ? "Sign-in did not answer within 15 seconds. Check the connection and try again."
        : "Network error. Please try again.");
    } finally {
      window.clearTimeout(timer);
      setSubmitting(false);
    }
  }

  if (needsSetup) return <SetupAdmin />;
  if (mustChangePIN) return <ChangePINScreen onDone={() => { setMustChangePIN(false); refetch(); }} />;

  return (
    <div className="min-h-screen bg-gradient-to-br from-slate-50 to-slate-100 flex items-center justify-center p-4">
      <div className="bg-white rounded-2xl shadow-lg border p-8 w-full max-w-sm space-y-6">
        <img src={logo} alt="Unique Homecare" className="h-14 mx-auto object-contain" />
        <div className="text-center">
          <h1 className="text-xl font-bold text-foreground">CQC Compliance</h1>
          <p className="text-sm text-muted-foreground mt-1">Sign in to access the compliance portal</p>
        </div>
        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="staff-code">Staff code</Label>
            <Input
              id="staff-code"
              autoComplete="username"
              value={staffCode}
              onChange={(e) => setStaffCode(e.target.value.toUpperCase())}
              placeholder="e.g. UH-123"
              required
              autoFocus
            />
          </div>
          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <Label htmlFor="pin">PIN</Label>
              <Link href="/forgot-pin" className="text-xs font-medium text-primary hover:underline">
                Forgot PIN?
              </Link>
            </div>
            <Input
              id="pin"
              type="password"
              autoComplete="current-password"
              value={pin}
              onChange={(e) => setPin(e.target.value)}
              required
            />
          </div>
          {error && <p className="text-sm text-destructive">{error}</p>}
          <Button type="submit" className="w-full" size="lg" disabled={submitting}>
            {submitting ? "Signing in…" : "Sign In"}
          </Button>
        </form>
        <p className="text-xs text-muted-foreground text-center">
          New here? Use the staff code and one-time PIN from your manager, then create your own PIN.
        </p>
        <p className="text-xs text-muted-foreground text-center">
          Forgotten your PIN or staff code? Staff should ask their manager for help. Managers can use their own staff code or contact the service administrator.
        </p>
      </div>
    </div>
  );
}

function useNeedsSetup() {
  const [needsSetup, setNeedsSetup] = useState<boolean | null>(null);
  useEffect(() => {
    fetch("/api/auth/needs-setup", { credentials: "include" })
      .then((r) => r.json() as Promise<{ needsSetup: boolean }>)
      .then((d) => setNeedsSetup(d.needsSetup))
      .catch(() => setNeedsSetup(false));
  }, []);
  return needsSetup;
}

function ManagerOnlyNotice() {
  return (
    <main className="mx-auto max-w-xl p-6">
      <div className="rounded-xl border bg-card p-6 text-center space-y-2">
        <h1 className="text-lg font-semibold">Manager access only</h1>
        <p className="text-sm text-muted-foreground">
          This section is restricted to managers. Use the Staff Portal or Care plans from the sidebar.
        </p>
      </div>
    </main>
  );
}

function Router() {
  const { isLoading, isAuthenticated, refetch, user } = useAuth();
  const needsSetup = useNeedsSetup();

  if (isLoading || needsSetup === null) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary" />
      </div>
    );
  }

  return (
    <Switch>
      <Route path="/privacy" component={PrivacyPolicy} />{/* KLO93PRIVACY */}
      <Route path="/privacy/" component={PrivacyPolicy} />
      {/* Public routes — no auth required */}
      <Route path="/staff-respond/:token" component={StaffRespond} />
      <Route path="/wellbeing-respond/:token" component={WellbeingRespond} />
      <Route path="/staff-survey-respond/:token" component={StaffSurveyPublicRespond} />
      <Route path="/family-respond/:token" component={FamilyRespond} />
      <Route path="/client-form/:token" component={SharedClientForm} />
      <Route path="/client-form/:token/:formKey" component={SharedClientForm} />
      <Route path="/accept-invite/:token" component={AcceptInvite} />
      <Route path="/recruitment/apply" component={RecruitmentApply} />
      <Route path="/recruitment/reference" component={RecruitmentReference} />
      <Route path="/forgot-pin" component={ForgotPin} />
      <Route path="/owner-bootstrap" component={OwnerBootstrap} />
      <Route path="/reset-pin/:token" component={ResetPin} />

      {/* All other routes require login */}
      <Route>
        {isAuthenticated ? (
          <AppLayout>
            <Switch>
              <Route path="/" component={user?.role === "admin" ? Dashboard : StaffDashboard} />
              <Route path="/safeguarding" component={Safeguarding} />
              <Route path="/staff-portal" component={StaffPortal} />
              <Route path="/staff-portal/hr" component={StaffHr} />
              <Route path="/staff-portal/health/:id" component={HealthForm} />
              <Route path="/kloes" component={user?.role === "admin" ? KloeBrowser : ManagerOnlyNotice} />
              <Route path="/kloes/:id" component={user?.role === "admin" ? KloeDetail : ManagerOnlyNotice} />
              <Route path="/questionnaires" component={user?.role === "admin" ? QuestionnairesOverview : ManagerOnlyNotice} />
              <Route path="/service-review" component={ServiceReview} />
              <Route path="/questionnaires/:id" component={user?.role === "admin" ? QuestionnaireForm : ManagerOnlyNotice} />
              <Route path="/staff-surveys" component={StaffSurveys} />
              <Route path="/staff-surveys/:id" component={StaffSurveyForm} />
              <Route path="/family-surveys" component={FamilySurveys} />
              <Route path="/evidence" component={user?.role === "admin" ? EvidenceLibrary : ManagerOnlyNotice} />
              <Route path="/documents" component={Documents} />
              <Route path="/clients" component={CareClients} />
              <Route path="/clients/:id" component={ClientDetail} />
              <Route path="/actions" component={user?.role === "admin" ? ActionPlan : ManagerOnlyNotice} />
              <Route path="/data-review" component={user?.role === "admin" ? DataReview : ManagerOnlyNotice} />
              <Route path="/missing-information" component={user?.role === "admin" ? MissingInformation : ManagerOnlyNotice} />
              <Route path="/audits" component={AuditLog} />
              {user?.role === "admin" && <Route path="/monthly-audits" component={MonthlyAudits} />}
              <Route path="/visit-spot-checks" component={VisitSpotChecks} />
              <Route path="/visit-spot-checks/:id" component={VisitSpotChecks} />
              <Route path="/feedback" component={FeedbackLog} />
              {user?.role === "admin" && <Route path="/improvements" component={ContinuousImprovement} />}
              {user?.role === "admin" && <Route path="/responsive-care" component={ResponsiveCare} />}
              {user?.role === "admin" && <Route path="/client-profiles" component={Clients} />}
              {user?.role === "admin" && <Route path="/client-profiles/:id" component={ClientProfile} />}
              <Route path="/staff-management" component={StaffManagement} />
              {user?.role === "admin" && <Route path="/incidents" component={Incidents} />}{/* KLO93 */}
              {user?.role === "admin" && <Route path="/expiry-radar" component={ExpiryRadar} />}
              {user?.role === "admin" && <Route path="/evidence-binder" component={EvidenceBinder} />}
              {user?.role === "admin" && <Route path="/action-tracker" component={ActionTracker} />}
              <Route path="/admin/import-replit" component={user?.role === "admin" ? ImportReplit : ManagerOnlyNotice} />
              <Route path="/admin/import" component={user?.role === "admin" ? ImportReplit : ManagerOnlyNotice} />
              <Route component={NotFound} />
            </Switch>
          </AppLayout>
        ) : needsSetup ? (
          <SetupAdmin />
        ) : (
          <LoginScreen refetch={refetch} />
        )}
      </Route>
    </Switch>
  );
}

function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <TooltipProvider>
        <WouterRouter base={import.meta.env.BASE_URL.replace(/\/$/, "")}>
          <Router />
        </WouterRouter>
        <Toaster />
      </TooltipProvider>
    </QueryClientProvider>
  );
}

export default App;
