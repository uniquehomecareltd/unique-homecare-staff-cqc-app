import { useEffect, useState } from "react";
import { SECTION_DEFS } from "@/lib/client-profile";

type SharedProfile = {
  id: string; name: string; preferredName: string | null;
  sections: Record<string, string>; version: number; updatedAt: string;
  documents: { id: string; fileName: string; fileSize: number; uploadedAt: string }[];
};
export function SharedReviewedProfile({ careClientId, identity }: { careClientId: number; identity: string }) {
  const [profile, setProfile] = useState<SharedProfile | null>(null);
  const [state, setState] = useState<"loading" | "absent" | "error" | "ready">("loading");
  const [error, setError] = useState("");
  useEffect(() => {
    let active = true;
    let controller: AbortController | null = null;
    async function reload() {
      controller?.abort();
      controller = new AbortController();
      setProfile(null); setState("loading");
      try {
        const response = await fetch(`/api/clients/${careClientId}/reviewed-profile`, {
          credentials: "include", cache: "no-store", signal: controller.signal,
        });
        if (!active) return;
        if (response.status === 404) { setState("absent"); return; }
        if (!response.ok) {
          const body = await response.json().catch(() => ({})) as { error?: string };
          throw new Error(body.error ?? `Could not load reviewed profile (${response.status})`);
        }
        const data = await response.json() as SharedProfile;
        if (active) { setProfile(data); setState("ready"); }
      } catch (e) {
        if (active && !controller?.signal.aborted) { setError((e as Error).message); setState("error"); }
      }
    }
    function visibility() {
      if (document.visibilityState !== "visible") { controller?.abort(); setProfile(null); setState("loading"); }
      else void reload();
    }
    void reload();
    const refresh = window.setInterval(() => {
      if (document.visibilityState === "visible") void reload();
    }, 30_000);
    window.addEventListener("focus", reload);
    document.addEventListener("visibilitychange", visibility);
    return () => {
      active = false; controller?.abort();
      window.clearInterval(refresh);
      window.removeEventListener("focus", reload);
      document.removeEventListener("visibilitychange", visibility);
    };
  }, [careClientId, identity]);
  return <section className="rounded-lg border bg-card p-5 space-y-4" aria-label="Reviewed client profile">
    <h2 className="text-lg font-semibold">Reviewed client profile</h2>
    {state === "loading" && <p className="text-sm">Checking current access…</p>}
    {state === "absent" && <p className="text-sm text-muted-foreground">No current reviewed profile is shared with you for this client. Ask a manager to review and link the profile.</p>}
    {state === "error" && <p role="alert" className="text-sm text-destructive">{error}</p>}
    {state === "ready" && profile && <>
      <p className="text-xs text-muted-foreground">Manager reviewed · Version {profile.version} · Updated {new Date(profile.updatedAt).toLocaleString()}. Check the current records before making care, medication or risk decisions; this is not clinical authorisation.</p>
      {SECTION_DEFS.map(({ key, label }) => <div key={key} className="border-t pt-3">
        <h3 className="font-medium">{label}</h3>
        <p className="whitespace-pre-wrap text-sm">{profile.sections[key] || "Not recorded"}</p>
      </div>)}
      <div className="border-t pt-3 space-y-2">
        <h3 className="font-medium">Original care documents (malware-clean only)</h3>
        {profile.documents.map((doc) => <p key={doc.id} className="text-sm">
          <a className="text-primary underline" href={`/api/clients/${careClientId}/reviewed-profile/source-documents/${doc.id}/download`}>Download {doc.fileName}</a>
          <span className="text-muted-foreground"> · {new Date(doc.uploadedAt).toLocaleDateString()} · {Math.round(doc.fileSize / 1024)} KB</span>
        </p>)}
        {!profile.documents.length && <p className="text-sm text-muted-foreground">No malware-clean originals available.</p>}
      </div>
    </>}
  </section>;
}