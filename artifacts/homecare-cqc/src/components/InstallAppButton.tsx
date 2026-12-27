// KLO93: "Install as App" guide for staff on phones and tablets.
import { useEffect, useState } from "react";
import { Download, Share, PlusSquare, X, MoreVertical } from "lucide-react";

type BIPEvent = Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: string }> };
const DISMISS_KEY = "klo93-install-dismissed";

function isStandalone() {
  return window.matchMedia?.("(display-mode: standalone)").matches || (navigator as unknown as { standalone?: boolean }).standalone === true;
}
function isIOS() {
  const ua = navigator.userAgent;
  return /iPad|iPhone|iPod/.test(ua) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
}

export function InstallAppButton() {
  const [deferred, setDeferred] = useState<BIPEvent | null>(null);
  const [open, setOpen] = useState(false);
  const [hidden, setHidden] = useState(true);

  useEffect(() => {
    if (isStandalone()) return;
    try { if (localStorage.getItem(DISMISS_KEY) === "1") return; } catch { /* ignore */ }
    setHidden(false);
    const handler = (e: Event) => { e.preventDefault(); setDeferred(e as BIPEvent); };
    window.addEventListener("beforeinstallprompt", handler);
    return () => window.removeEventListener("beforeinstallprompt", handler);
  }, []);

  if (hidden) return null;
  const ios = isIOS();

  const onClick = async () => {
    if (deferred) {
      await deferred.prompt();
      const choice = await deferred.userChoice;
      if (choice.outcome === "accepted") setHidden(true);
      setDeferred(null);
      return;
    }
    setOpen(true);
  };

  return (
    <div className="px-1 pb-2" data-testid="install-app">
      <button
        type="button"
        onClick={onClick}
        className="flex w-full items-center gap-3 rounded-md bg-sidebar-primary/90 px-3 py-2 text-sm font-semibold text-white hover:bg-sidebar-primary transition-colors"
      >
        <Download className="w-5 h-5" />
        Install as App
      </button>
      <button
        type="button"
        onClick={() => { setHidden(true); try { localStorage.setItem(DISMISS_KEY, "1"); } catch { /* ignore */ } }}
        className="mt-1 w-full text-center text-xs text-sidebar-foreground/50 hover:text-sidebar-foreground"
      >
        Not now
      </button>

      {open && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/50 p-4" role="dialog" aria-modal="true" aria-label="Install Unique Homecare as an app">
          <div className="w-full max-w-sm rounded-xl bg-white p-5 text-slate-900 shadow-xl">
            <div className="flex items-start justify-between gap-3">
              <h2 className="text-lg font-bold">Put Unique Homecare on your phone</h2>
              <button type="button" onClick={() => setOpen(false)} aria-label="Close" className="rounded p-1 hover:bg-slate-100"><X className="w-5 h-5" /></button>
            </div>
            <p className="mt-1 text-sm text-slate-600">It takes less than a minute. Then just tap the Unique Homecare icon to open it.</p>
            {ios ? (
              <ol className="mt-4 space-y-3 text-base">
                <li className="flex gap-3"><span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-emerald-600 font-bold text-white">1</span>
                  <span>Open this page in <b>Safari</b>. Tap the <b>Share</b> button <Share className="inline w-5 h-5 align-text-bottom" /> (a square with an arrow pointing up, at the bottom of the screen on iPhone, or at the top on iPad).</span></li>
                <li className="flex gap-3"><span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-emerald-600 font-bold text-white">2</span>
                  <span>Scroll down and tap <b>Add to Home Screen</b> <PlusSquare className="inline w-5 h-5 align-text-bottom" />, then tap <b>Add</b>.</span></li>
              </ol>
            ) : (
              <ol className="mt-4 space-y-3 text-base">
                <li className="flex gap-3"><span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-emerald-600 font-bold text-white">1</span>
                  <span>Open this page in <b>Chrome</b>. Tap the <b>three dots</b> <MoreVertical className="inline w-5 h-5 align-text-bottom" /> in the top right corner.</span></li>
                <li className="flex gap-3"><span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-emerald-600 font-bold text-white">2</span>
                  <span>Tap <b>Install app</b> or <b>Add to Home screen</b>, then tap <b>Install</b>.</span></li>
              </ol>
            )}
            <p className="mt-4 text-xs text-slate-500">On a computer, look for the install icon at the right-hand end of the address bar.</p>
            <button type="button" onClick={() => setOpen(false)} className="mt-4 w-full rounded-md bg-emerald-600 px-4 py-2 font-semibold text-white hover:bg-emerald-700">Got it</button>
          </div>
        </div>
      )}
    </div>
  );
}
