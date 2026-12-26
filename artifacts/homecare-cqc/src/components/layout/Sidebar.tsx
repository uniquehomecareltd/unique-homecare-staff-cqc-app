import { Link, useLocation } from "wouter";
import { cn } from "@/lib/utils";
import { useAuth } from "@workspace/replit-auth-web";
import { InstallAppButton } from "@/components/InstallAppButton"; // KLO93
import {
  LayoutDashboard,
  CheckSquare,
  Files,
  FileText,
  ClipboardList,
  ClipboardCheck,
  ShieldCheck,
  LogOut,
  Users,
  Heart,
  ExternalLink,
  UserCog,
  MessageSquare,
  Lightbulb,
  HeartHandshake,
  CalendarCheck,
  ClipboardPenLine,
  Contact,
  FolderLock,
  ShieldAlert,
  Radar,
  BookOpen,
  ListChecks,
} from "lucide-react";

const navItems = [
  { name: "Dashboard", href: "/", icon: LayoutDashboard },
  { name: "KLOEs", href: "/kloes", icon: ShieldCheck },
  { name: "CQC Self-Assessment", href: "/questionnaires", icon: ClipboardCheck },
  { name: "Staff Development", href: "/staff-surveys", icon: Users },
  { name: "Family Feedback", href: "/family-surveys", icon: Heart },
  { name: "Evidence Library", href: "/evidence", icon: Files },
  { name: "Documents", href: "/documents", icon: FileText },
  { name: "Client Care Plans", href: "/clients", icon: HeartHandshake },
  { name: "Action Plan", href: "/actions", icon: CheckSquare },
  { name: "Feedback Log", href: "/feedback", icon: MessageSquare },
];

export function Sidebar({ onNavigate }: { onNavigate?: () => void }) {
  const [location] = useLocation();
  const { logout, user } = useAuth();

  return (
    <div className="flex h-full w-64 flex-col bg-sidebar border-r border-sidebar-border text-sidebar-foreground">
      <div className="flex h-16 shrink-0 items-center px-5 border-b border-sidebar-border bg-sidebar/80">
        <img
          src="/unique-homecare-logo-transparent.png"
          alt="Unique Homecare"
          className="h-9 w-auto object-contain"
        />
      </div>
      
      <div className="flex-1 overflow-y-auto py-6 px-4">
        <div className="mb-2 px-2 text-xs font-semibold uppercase tracking-wider text-sidebar-foreground/50">
          CQC Compliance
        </div>
        <nav className="flex flex-col gap-1">
          {navItems
            .filter((item) => user?.role === "admin" || !["/kloes", "/questionnaires", "/evidence", "/actions"].includes(item.href))
            .map((item) => {
            const isActive = location === item.href || (item.href !== "/" && location.startsWith(item.href));
            const Icon = item.icon;
            
            return (
              <Link key={item.href} href={item.href} onClick={onNavigate} className={cn(
                "flex items-center gap-3 rounded-md px-3 py-2 text-sm font-medium transition-colors",
                isActive 
                  ? "bg-sidebar-accent text-sidebar-accent-foreground" 
                  : "text-sidebar-foreground/80 hover:bg-sidebar-accent/50 hover:text-sidebar-foreground"
              )}>
                <Icon className={cn("w-5 h-5", isActive ? "text-sidebar-primary-foreground" : "text-sidebar-foreground/50")} />
                {item.name}
              </Link>
            );
          })}
          {(user?.role === "admin" || user?.isVisitMentor) && (
            <Link href="/visit-spot-checks" onClick={onNavigate} data-testid="link-visit-spot-checks"
              className={cn("flex items-center gap-3 rounded-md px-3 py-2 text-sm font-medium",
                location.startsWith("/visit-spot-checks") ? "bg-sidebar-accent text-sidebar-accent-foreground" : "text-sidebar-foreground/80 hover:bg-sidebar-accent/50")}>
              <ClipboardPenLine className="w-5 h-5" /> Visit Spot Checks
            </Link>
          )}
          <Link href="/staff-portal" onClick={onNavigate} data-testid="link-staff-portal"
            className={cn("flex items-center gap-3 rounded-md px-3 py-2 text-sm font-medium",
              location.startsWith("/staff-portal") ? "bg-sidebar-accent text-sidebar-accent-foreground" : "text-sidebar-foreground/80 hover:bg-sidebar-accent/50")}>
            <FolderLock className="w-5 h-5" /> Staff Portal
          </Link>
          <Link href="/safeguarding" onClick={onNavigate} data-testid="link-safeguarding"
            className={cn("flex items-center gap-3 rounded-md px-3 py-2 text-sm font-medium",
              location.startsWith("/safeguarding") ? "bg-sidebar-accent text-sidebar-accent-foreground" : "text-sidebar-foreground/80 hover:bg-sidebar-accent/50")}>
            <ShieldAlert className="w-5 h-5" /> Safeguarding
          </Link>
          <Link href="/clients" onClick={onNavigate}
            className={cn("flex items-center gap-3 rounded-md px-3 py-2 text-sm font-medium",
              location.startsWith("/clients") ? "bg-sidebar-accent text-sidebar-accent-foreground" : "text-sidebar-foreground/80 hover:bg-sidebar-accent/50")}>
            <Contact className="w-5 h-5" /> Care plans
          </Link>
          {user?.role === "admin" && (
            <>
              <div className="mt-4 mb-2 px-2 text-xs font-semibold uppercase tracking-wider text-sidebar-foreground/50">
                Admin
              </div>
              <Link href="/service-review" onClick={onNavigate}
                className="flex items-center gap-3 rounded-md px-3 py-2 text-sm font-medium text-sidebar-foreground/80 hover:bg-sidebar-accent/50">
                <ShieldCheck className="w-5 h-5" /> Whole-service AI review
              </Link>
              <Link href="/audits" onClick={onNavigate}
                className="flex items-center gap-3 rounded-md px-3 py-2 text-sm font-medium text-sidebar-foreground/80 hover:bg-sidebar-accent/50">
                <ClipboardList className="w-5 h-5" /> Inspection workspace
              </Link>
              <Link
                href="/data-review"
                onClick={onNavigate}
                className={cn(
                  "flex items-center gap-3 rounded-md px-3 py-2 text-sm font-medium transition-colors",
                  location === "/data-review"
                    ? "bg-sidebar-accent text-sidebar-accent-foreground"
                    : "text-sidebar-foreground/80 hover:bg-sidebar-accent/50 hover:text-sidebar-foreground"
                )}
              >
                <ShieldAlert className={cn("w-5 h-5", location === "/data-review" ? "text-sidebar-primary-foreground" : "text-sidebar-foreground/50")} />
                Data Review
              </Link>
              <Link
                href="/missing-information"
                onClick={onNavigate}
                className={cn(
                  "flex items-center gap-3 rounded-md px-3 py-2 text-sm font-medium transition-colors",
                  location === "/missing-information"
                    ? "bg-sidebar-accent text-sidebar-accent-foreground"
                    : "text-sidebar-foreground/80 hover:bg-sidebar-accent/50 hover:text-sidebar-foreground"
                )}
              >
                <ClipboardCheck className={cn("w-5 h-5", location === "/missing-information" ? "text-sidebar-primary-foreground" : "text-sidebar-foreground/50")} />
                Missing Information
              </Link>
              <Link
                href="/client-profiles"
                onClick={onNavigate}
                data-testid="link-clients"
                className={cn(
                  "flex items-center gap-3 rounded-md px-3 py-2 text-sm font-medium transition-colors",
                  location.startsWith("/client-profiles")
                    ? "bg-sidebar-accent text-sidebar-accent-foreground"
                    : "text-sidebar-foreground/80 hover:bg-sidebar-accent/50 hover:text-sidebar-foreground"
                )}
              >
                <Contact className={cn("w-5 h-5", location.startsWith("/client-profiles") ? "text-sidebar-primary-foreground" : "text-sidebar-foreground/50")} />
                Client profiles
              </Link>
              <Link
                href="/monthly-audits"
                onClick={onNavigate}
                className={cn(
                  "flex items-center gap-3 rounded-md px-3 py-2 text-sm font-medium transition-colors",
                  location === "/monthly-audits"
                    ? "bg-sidebar-accent text-sidebar-accent-foreground"
                    : "text-sidebar-foreground/80 hover:bg-sidebar-accent/50 hover:text-sidebar-foreground"
                )}
              >
                <CalendarCheck className={cn("w-5 h-5", location === "/monthly-audits" ? "text-sidebar-primary-foreground" : "text-sidebar-foreground/50")} />
                Monthly Audits
              </Link>
              <Link
                href="/improvements"
                onClick={onNavigate}
                className={cn(
                  "flex items-center gap-3 rounded-md px-3 py-2 text-sm font-medium transition-colors",
                  location === "/improvements"
                    ? "bg-sidebar-accent text-sidebar-accent-foreground"
                    : "text-sidebar-foreground/80 hover:bg-sidebar-accent/50 hover:text-sidebar-foreground"
                )}
              >
                <Lightbulb className={cn("w-5 h-5", location === "/improvements" ? "text-sidebar-primary-foreground" : "text-sidebar-foreground/50")} />
                Continuous Improvement
              </Link>
              <Link
                href="/responsive-care"
                onClick={onNavigate}
                className={cn(
                  "flex items-center gap-3 rounded-md px-3 py-2 text-sm font-medium transition-colors",
                  location === "/responsive-care"
                    ? "bg-sidebar-accent text-sidebar-accent-foreground"
                    : "text-sidebar-foreground/80 hover:bg-sidebar-accent/50 hover:text-sidebar-foreground"
                )}
              >
                <HeartHandshake className={cn("w-5 h-5", location === "/responsive-care" ? "text-sidebar-primary-foreground" : "text-sidebar-foreground/50")} />
                Responsive Care
              </Link>
          {user?.role === "admin" && (
            <>
              {/* KLO93 */}
              {[
                { href: "/incidents", label: "Incidents & Health Concerns", Icon: ShieldAlert },
                { href: "/expiry-radar", label: "Expiry Radar", Icon: Radar },
                { href: "/evidence-binder", label: "Evidence Binder", Icon: BookOpen },
                { href: "/action-tracker", label: "Action Tracker", Icon: ListChecks },
              ].map(({ href, label, Icon }) => (
                <Link key={href} href={href} onClick={onNavigate}
                  className={cn("flex items-center gap-3 rounded-md px-3 py-2 text-sm font-medium transition-colors",
                    location.startsWith(href) ? "bg-sidebar-accent text-sidebar-accent-foreground" : "text-sidebar-foreground/80 hover:bg-sidebar-accent/50 hover:text-sidebar-foreground")}>
                  <Icon className="w-5 h-5 text-sidebar-foreground/50" />
                  {label}
                </Link>
              ))}
            </>
          )}
              <Link
                href="/staff-management"
                onClick={onNavigate}
                className={cn(
                  "flex items-center gap-3 rounded-md px-3 py-2 text-sm font-medium transition-colors",
                  location === "/staff-management"
                    ? "bg-sidebar-accent text-sidebar-accent-foreground"
                    : "text-sidebar-foreground/80 hover:bg-sidebar-accent/50 hover:text-sidebar-foreground"
                )}
              >
                <UserCog className={cn("w-5 h-5", location === "/staff-management" ? "text-sidebar-primary-foreground" : "text-sidebar-foreground/50")} />
                Staff Management
              </Link>
            </>
          )}
        </nav>
      </div>

      <div className="p-4 border-t border-sidebar-border mt-auto space-y-1">
        <InstallAppButton />
        <a
          href="https://12017.axiscare.com/"
          target="_blank"
          rel="noopener noreferrer"
          onClick={onNavigate}
          className="flex w-full items-center gap-3 rounded-md px-3 py-2 text-sm font-medium text-sidebar-foreground/80 hover:bg-sidebar-accent/50 hover:text-sidebar-foreground transition-colors"
        >
          <ExternalLink className="w-5 h-5 text-sidebar-foreground/50" />
          Open AxisCare
        </a>
        {user && (
          <div className="px-3 py-2 text-xs text-sidebar-foreground/50 truncate">
            {user.firstName && user.lastName
              ? `${user.firstName} ${user.lastName}`
              : user.email ?? ""}
          </div>
        )}
        <button
          onClick={async () => {
            onNavigate?.();
            await logout();
            // Unmount user-scoped data and fetch the live profile on the login page.
            window.location.assign("/");
          }}
          className="flex w-full items-center gap-3 rounded-md px-3 py-2 text-sm font-medium text-sidebar-foreground/80 hover:bg-sidebar-accent/50 hover:text-sidebar-foreground transition-colors"
        >
          <LogOut className="w-5 h-5 text-sidebar-foreground/50" />
          Sign Out
        </button>
      </div>
    </div>
  );
}
