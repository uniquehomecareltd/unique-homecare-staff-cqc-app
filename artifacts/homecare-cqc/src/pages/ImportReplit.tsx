import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";

type ImportUiState = {
  tokenOk: boolean;
  dryRunReady: boolean;
  rowsLocked: boolean;
  filesLocked: boolean;
  counts: Record<string, number>;
  lastResult: string | null;
  expiresAt: string;
  error?: string;
};

async function readState(response: Response): Promise<ImportUiState> {
  const body = await response.json().catch(() => ({})) as ImportUiState & { error?: string };
  if (!response.ok) {
    throw new Error(body.error || body.lastResult || `Import request failed (${response.status}).`);
  }
  return body;
}

export default function ImportReplit() {
  const [state, setState] = useState<ImportUiState | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function refresh() {
    const response = await fetch("/api/admin/import-ui", { credentials: "include", cache: "no-store" });
    setState(await readState(response));
  }

  useEffect(() => {
    refresh().catch((err: unknown) => setError(err instanceof Error ? err.message : "Could not load the import page."));
  }, []);

  async function post(path: string, body?: FormData) {
    setBusy(true);
    setError("");
    try {
      const response = await fetch(path, { method: "POST", credentials: "include", body, cache: "no-store" });
      const next = await readState(response);
      setState(next);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Import request failed.");
      await refresh().catch(() => undefined);
    } finally {
      setBusy(false);
    }
  }

  const counts = state ? Object.entries(state.counts).map(([name, count]) => `${name}: ${count}`).join("\n") : "";

  return (
    <main className="mx-auto max-w-3xl space-y-4 p-6">
      <h1 className="text-2xl font-semibold">Replit data import</h1>
      <p className="text-sm text-muted-foreground">
        Signed-in manager only. Upload the token file, then the data file and document ZIPs. The token is never shown.
      </p>
      {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
      <section className="rounded-lg border p-4 space-y-2">
        <h2 className="font-semibold">Status</h2>
        <pre className="whitespace-pre-wrap text-sm">{state?.tokenOk
          ? `Rows locked: ${state.rowsLocked}\nFiles locked: ${state.filesLocked}\n${counts}`
          : "Upload the import token file to load current status counts."}</pre>
      </section>
      <form className="rounded-lg border p-4 space-y-2" onSubmit={(event) => {
        event.preventDefault();
        const file = new FormData(event.currentTarget);
        void post("/api/admin/import-ui/token", file);
      }}>
        <Label htmlFor="tokenFile">Import token file</Label>
        <input id="tokenFile" name="tokenFile" type="file" accept=".txt,text/plain" required />
        <Button type="submit" disabled={busy}>Check token</Button>
      </form>
      <form className="rounded-lg border p-4 space-y-2" onSubmit={(event) => {
        event.preventDefault();
        const submitter = (event.nativeEvent as SubmitEvent).submitter as HTMLButtonElement | null;
        const file = new FormData(event.currentTarget);
        file.set("action", submitter?.value === "import" ? "import" : "dry-run");
        void post("/api/admin/import-ui/data", file);
      }}>
        <Label htmlFor="dataFile">Data file</Label>
        <input id="dataFile" name="dataFile" type="file" accept=".json,application/json" required />
        <div className="flex gap-2">
          <Button type="submit" name="action" value="dry-run" disabled={busy || !state?.tokenOk || state.rowsLocked}>Check (dry run)</Button>
          <Button type="submit" name="action" value="import" disabled={busy || !state?.dryRunReady || state.rowsLocked}>Import for real</Button>
        </div>
      </form>
      <form className="rounded-lg border p-4 space-y-2" onSubmit={(event) => {
        event.preventDefault();
        void post("/api/admin/import-ui/zip", new FormData(event.currentTarget));
      }}>
        <Label htmlFor="zipFile">Documents ZIP</Label>
        <input id="zipFile" name="zipFile" type="file" accept=".zip,application/zip" required />
        <Button type="submit" disabled={busy || !state?.tokenOk || state.filesLocked}>Upload ZIP</Button>
      </form>
      <Button type="button" disabled={busy || !state?.tokenOk || state.filesLocked} onClick={() => void post("/api/admin/import-ui/files-done")}>
        Finish documents
      </Button>
      <section className="rounded-lg border p-4 space-y-2">
        <h2 className="font-semibold">Last result</h2>
        <pre className="whitespace-pre-wrap text-sm">{state?.lastResult ?? "No import action yet."}</pre>
      </section>
    </main>
  );
}
