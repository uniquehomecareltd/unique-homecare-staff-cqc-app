#!/usr/bin/env python3
"""
KLO-93: add installable app (PWA) + Incidents log, Expiry Radar, Evidence Binder and Action Tracker
to Homecare Kloe CQC, plus a public /privacy page for the staff app. Run inside the Replit Workspace Shell from the app root:
    python3 apply_klo93.py --check     # dry run, writes nothing
    python3 apply_klo93.py             # apply (creates <file>.bak-klo93 backups first)
    pnpm run typecheck && pnpm run build
Then publish once.
- £0 Replit Agent cost. Idempotent (marker KLO93). Aborts before writing if any anchor is missing.
- Never drops/alters existing tables, never changes PINs, never signs off audits.
"""
import argparse, os, shutil, sys

MARKER = "KLO93"
HERE = os.path.dirname(os.path.abspath(__file__))
NEW_FILES = [
    "artifacts/homecare-cqc/public/manifest.webmanifest",
    "artifacts/homecare-cqc/public/sw.js",
    "artifacts/homecare-cqc/public/icon-192.png",
    "artifacts/homecare-cqc/public/icon-512.png",
    "artifacts/homecare-cqc/public/icon-512-maskable.png",
    "artifacts/homecare-cqc/public/apple-touch-icon.png",
    "lib/db/src/schema/incidents-log.ts",
    "artifacts/api-server/src/routes/klo93-features.ts",
    "artifacts/homecare-cqc/src/lib/klo93.ts",
    "artifacts/homecare-cqc/src/components/InstallAppButton.tsx",
    "artifacts/homecare-cqc/src/pages/Incidents.tsx",
    "artifacts/homecare-cqc/src/pages/ExpiryRadar.tsx",
    "artifacts/homecare-cqc/src/pages/EvidenceBinder.tsx",
    "artifacts/homecare-cqc/src/pages/ActionTracker.tsx",
    "artifacts/homecare-cqc/public/privacy.html",
    "artifacts/homecare-cqc/public/privacy/index.html",
    "artifacts/homecare-cqc/src/pages/PrivacyPolicy.tsx",
    "artifacts/api-server/src/privacyPolicyHtml.ts",
]

def insert_before(text, anchor, addition, label):
    if text.count(anchor) != 1:
        sys.exit(f"PATCH ABORTED: anchor for {label} matched {text.count(anchor)} times")
    return text.replace(anchor, addition + anchor)

def insert_after(text, anchor, addition, label):
    if text.count(anchor) != 1:
        sys.exit(f"PATCH ABORTED: anchor for {label} matched {text.count(anchor)} times")
    return text.replace(anchor, anchor + addition)

def edit_index_html(t):
    t = insert_before(t, "</head>", '''    <!-- KLO93 installable app -->
    <link rel="manifest" href="/manifest.webmanifest" />
    <meta name="theme-color" content="#15b786" />
    <meta name="mobile-web-app-capable" content="yes" />
    <meta name="apple-mobile-web-app-capable" content="yes" />
    <meta name="apple-mobile-web-app-status-bar-style" content="default" />
    <meta name="apple-mobile-web-app-title" content="Unique Care" />
    <meta name="application-name" content="Unique Homecare" />
    <link rel="apple-touch-icon" href="/apple-touch-icon.png" />
''', "index.html head")
    return t

def edit_main(t):
    return t.rstrip("\n") + '''

// KLO93: register the installable-app service worker (network passthrough, no caching).
if ("serviceWorker" in navigator && import.meta.env.PROD) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("/sw.js").catch(() => undefined);
  });
}
'''

def edit_schema_index(t):
    return t.rstrip("\n") + '\nexport * from "./incidents-log"; // KLO93\n'

def edit_routes_index(t):
    t = insert_after(t, 'import managerReadinessRouter from "./manager-readiness";\n',
                     'import klo93FeaturesRouter from "./klo93-features"; // KLO93\n', "routes import")
    return insert_before(t, "export default router;", "router.use(klo93FeaturesRouter); // KLO93\n\n", "routes mount")

def edit_app(t):
    t = insert_after(t, 'import Safeguarding from "@/pages/Safeguarding";\n',
        'import Incidents from "@/pages/Incidents"; // KLO93\nimport ExpiryRadar from "@/pages/ExpiryRadar";\nimport EvidenceBinder from "@/pages/EvidenceBinder";\nimport ActionTracker from "@/pages/ActionTracker";\n', "App imports")
    return insert_before(t, '              <Route component={NotFound} />',
        '              {user?.role === "admin" && <Route path="/incidents" component={Incidents} />}{/* KLO93 */}\n'
        '              {user?.role === "admin" && <Route path="/expiry-radar" component={ExpiryRadar} />}\n'
        '              {user?.role === "admin" && <Route path="/evidence-binder" component={EvidenceBinder} />}\n'
        '              {user?.role === "admin" && <Route path="/action-tracker" component={ActionTracker} />}\n', "App routes")

def edit_sidebar(t):
    t = insert_after(t, '  ShieldAlert,\n} from "lucide-react";', '', "noop") if False else t
    t = insert_before(t, '} from "lucide-react";', '  Radar,\n  BookOpen,\n  ListChecks,\n', "sidebar icons")
    t = insert_after(t, 'import { useAuth } from "@workspace/replit-auth-web";\n', 'import { InstallAppButton } from "@/components/InstallAppButton"; // KLO93\n', "sidebar import")
    links = '''          {user?.role === "admin" && (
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
'''
    t = insert_before(t, '              <Link\n                href="/staff-management"', links, "sidebar links")
    return insert_before(t, '        <a\n          href="https://12017.axiscare.com/"', '        <InstallAppButton />\n', "install button")


PRIVACY_MARKER = "KLO93PRIVACY"

def edit_app_privacy(t):
    t = insert_after(
        t,
        'import RecruitmentReference from "@/pages/RecruitmentReference";\n',
        'import PrivacyPolicy from "@/pages/PrivacyPolicy"; // KLO93PRIVACY\n',
        "privacy import",
    )
    return insert_before(
        t,
        "      {/* Public routes — no auth required */}",
        '      <Route path="/privacy" component={PrivacyPolicy} />{/* KLO93PRIVACY */}\n'
        '      <Route path="/privacy/" component={PrivacyPolicy} />\n',
        "privacy route",
    )

def edit_server_privacy(t):
    t = insert_after(
        t,
        'import { logger } from "./lib/logger";\n',
        'import { privacyPolicyHtml } from "./privacyPolicyHtml"; // KLO93PRIVACY\n',
        "server privacy import",
    )
    addition = (
        "\n// KLO93PRIVACY: public staff-app privacy policy, before the auth gate.\n"
        'app.get(["/privacy", "/privacy/"], (_req: Request, res: Response) => {\n'
        "  res.status(200).type(\"html\").send(privacyPolicyHtml);\n"
        "});\n\n"
    )
    return insert_before(t, "app.use(authMiddleware);", addition, "server privacy route")

PRIVACY_EDITS = {
    "artifacts/homecare-cqc/src/App.tsx": edit_app_privacy,
    "artifacts/api-server/src/app.ts": edit_server_privacy,
}

EDITS = {
    "artifacts/homecare-cqc/index.html": edit_index_html,
    "artifacts/homecare-cqc/src/main.tsx": edit_main,
    "lib/db/src/schema/index.ts": edit_schema_index,
    "artifacts/api-server/src/routes/index.ts": edit_routes_index,
    "artifacts/homecare-cqc/src/App.tsx": edit_app,
    "artifacts/homecare-cqc/src/components/layout/Sidebar.tsx": edit_sidebar,
}

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--check", action="store_true")
    ap.add_argument("--root", default=os.getcwd())
    a = ap.parse_args()
    planned = {}
    for rel, fn in EDITS.items():
        p = os.path.join(a.root, rel)
        t = open(p, encoding="utf-8").read()
        if MARKER in t:
            print("skip (already applied):", rel)
        else:
            t = fn(t)
            planned[rel] = t
            print("ok to patch:", rel)
        if rel in PRIVACY_EDITS:
            current = planned.get(rel, t)
            if PRIVACY_MARKER in current:
                print("skip (privacy already applied):", rel)
            else:
                planned[rel] = PRIVACY_EDITS[rel](current)
                print("ok to patch privacy:", rel)
    for rel, fn in PRIVACY_EDITS.items():
        if rel in EDITS:
            continue
        p = os.path.join(a.root, rel)
        t = open(p, encoding="utf-8").read()
        if PRIVACY_MARKER in t:
            print("skip (privacy already applied):", rel); continue
        planned[rel] = fn(t)
        print("ok to patch privacy:", rel)
    for rel in NEW_FILES:
        src_file = os.path.join(HERE, "patch", rel)
        if not os.path.exists(src_file): sys.exit("PATCH ABORTED: missing " + src_file)
    if a.check:
        print("Check passed. Nothing written."); return
    for rel, new in planned.items():
        p = os.path.join(a.root, rel)
        bak = p + ".bak-klo93"
        if not os.path.exists(bak): shutil.copy2(p, bak)
        open(p, "w", encoding="utf-8").write(new)
        print("patched:", rel)
    for rel in NEW_FILES:
        dst = os.path.join(a.root, rel)
        src_file = os.path.join(HERE, "patch", rel)
        if os.path.exists(dst):
            same = open(dst, "rb").read() == open(src_file, "rb").read()
            print(("exists, left alone:" if same else "exists with different content, left alone:"), rel)
            continue
        os.makedirs(os.path.dirname(dst), exist_ok=True)
        shutil.copy2(src_file, dst)
        print("added:", rel)

if __name__ == "__main__":
    main()
