import { useState, useEffect } from "react";
import { useRoute, useLocation } from "wouter";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import logo from "/unique-homecare-logo.png";

export default function AcceptInvite() {
  const [, params] = useRoute("/accept-invite/:token");
  const token = params?.token ?? "";
  const [, navigate] = useLocation();

  const [inviteInfo, setInviteInfo] = useState<{ email: string; name: string; staffCode: string } | null>(null);
  const [loadError, setLoadError] = useState("");
  const [name, setName] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!token) return;
    fetch(`/api/auth/invite/${token}`, { credentials: "include" })
      .then(async (res) => {
        if (!res.ok) {
          const body = await res.json().catch(() => ({}));
          setLoadError((body as { error?: string }).error ?? "This invite link is invalid or has expired.");
          return;
        }
        const data = await res.json() as { email: string; name: string; staffCode: string };
        setInviteInfo(data);
        setName(data.name);
      })
      .catch(() => setLoadError("Could not load invite. Please check your link."));
  }, [token]);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError("");

    if (password.length < 4) {
      setError("PIN must be at least 4 characters.");
      return;
    }
    if (password !== confirm) {
      setError("PINs do not match.");
      return;
    }

    setSubmitting(true);
    try {
      const res = await fetch("/api/auth/accept-invite", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token, name, password }),
      });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        setError((body as { error?: string }).error ?? "Something went wrong.");
        return;
      }
      // Full reload so the session cookie is picked up by the auth check
      window.location.href = "/";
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

        {loadError ? (
          <div className="text-center space-y-4">
            <div>
              <h1 className="text-xl font-bold">Invite link used</h1>
              <p className="text-sm text-muted-foreground mt-1">
                This invite link has already been used or has expired.
              </p>
            </div>
            <p className="text-sm text-muted-foreground">
              If you've already created your account, you can sign in directly.
            </p>
            <a
              href="/"
              className="inline-block w-full text-center rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90 transition-colors"
            >
              Go to sign in
            </a>
            <p className="text-xs text-muted-foreground">
              If you haven't set up your account yet, ask your manager to send a new invite link.
            </p>
          </div>
        ) : !inviteInfo ? (
          <div className="flex justify-center">
            <div className="animate-spin rounded-full h-6 w-6 border-b-2 border-primary" />
          </div>
        ) : (
          <>
            <div className="text-center">
              <h1 className="text-xl font-bold">Create your account</h1>
              <p className="text-sm text-muted-foreground mt-1">
                You've been invited to join the CQC Compliance portal.
              </p>
              <p className="text-sm font-medium mt-2">{inviteInfo.email}</p>
              <p className="text-xs text-muted-foreground mt-2">Your staff code</p>
              <p className="font-mono text-sm font-semibold">{inviteInfo.staffCode}</p>
            </div>

            <form onSubmit={handleSubmit} className="space-y-4">
              <div className="space-y-1.5">
                <Label htmlFor="name">Your name</Label>
                <Input
                  id="name"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  required
                  autoFocus
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="password">Choose a PIN</Label>
                <Input
                  id="password"
                  type="password"
                  placeholder="At least 4 characters"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  required
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="confirm">Confirm PIN</Label>
                <Input
                  id="confirm"
                  type="password"
                  value={confirm}
                  onChange={(e) => setConfirm(e.target.value)}
                  required
                />
              </div>
              {error && (
                <p className="text-sm text-destructive">{error}</p>
              )}
              <Button type="submit" className="w-full" disabled={submitting}>
                {submitting ? "Creating account…" : "Create account & sign in"}
              </Button>
            </form>
          </>
        )}
      </div>
    </div>
  );
}
