import { useState } from "react";
import { Link } from "wouter";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import logo from "/unique-homecare-logo.png";

export default function OwnerBootstrap() {
  const [secret, setSecret] = useState("");
  const [error, setError] = useState("");
  const [result, setResult] = useState<{ staffCode: string; oneTimePin: string } | null>(null);
  const [submitting, setSubmitting] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    setSubmitting(true);
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 15_000);
    try {
      const res = await fetch("/api/auth/owner-bootstrap", {
        method: "POST",
        credentials: "include",
        redirect: "manual",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ secret }),
        signal: controller.signal,
      });
      if (res.type === "opaqueredirect" || res.status === 0 || res.status === 401) {
        setError("Grok Bot sign-in expired. Sign in again, then retry owner setup.");
        return;
      }
      const raw = await res.text();
      let body: { error?: string; stage?: string; staffCode?: string; oneTimePin?: string } | null = null;
      try { body = JSON.parse(raw) as typeof body; } catch { body = null; }
      if (!res.ok || !body?.staffCode || !body.oneTimePin) {
        const reason = body?.error
          ? `${body.error}${body.stage ? ` (${body.stage})` : ""}`
          : `Owner bootstrap failed (HTTP ${res.status}). ${raw.trim().slice(0, 240) || "The server returned an empty response."}`;
        setError(reason);
        return;
      }
      setResult({ staffCode: body.staffCode, oneTimePin: body.oneTimePin });
    } catch (error) {
      setError(error instanceof DOMException && error.name === "AbortError"
        ? "Owner setup did not answer within 15 seconds. Check the connection and try again."
        : "Network error. Please try again.");
    } finally {
      window.clearTimeout(timer);
      setSubmitting(false);
    }
  }

  return (
    <div className="min-h-screen bg-gradient-to-br from-slate-50 to-slate-100 flex items-center justify-center p-4">
      <div className="bg-white rounded-2xl shadow-lg border p-8 w-full max-w-sm space-y-6">
        <img src={logo} alt="Unique Homecare" className="h-14 mx-auto object-contain" />
        {result ? (
          <div className="space-y-3 text-center">
            <h1 className="text-xl font-bold">Manager account created</h1>
            <p className="text-sm text-muted-foreground">Write these down now. The PIN is shown only this once.</p>
            <p className="text-sm">Staff code: <strong className="font-mono">{result.staffCode}</strong></p>
            <p className="text-sm">One-time PIN: <strong className="font-mono">{result.oneTimePin}</strong></p>
            <p className="text-sm text-muted-foreground">Sign in with these, then choose a new PIN.</p>
            <Link href="/" className="w-full inline-block text-center rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground">Go to sign in</Link>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-4">
            <div className="text-center">
              <h1 className="text-xl font-bold">Owner bootstrap</h1>
              <p className="text-sm text-muted-foreground mt-1">This gives Michelle Thompson a one-time manager PIN. If her seeded manager record already exists, only that record is updated.</p>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="secret">Owner bootstrap secret</Label>
              <Input id="secret" type="password" value={secret} onChange={(e) => setSecret(e.target.value)} required autoFocus />
            </div>
            {error && <p className="text-sm text-destructive">{error}</p>}
            <Button type="submit" className="w-full" disabled={submitting}>{submitting ? "Creating…" : "Create manager account"}</Button>
            <div className="text-center">
              <Link href="/" className="text-sm font-medium text-primary hover:underline">Back to sign in</Link>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
