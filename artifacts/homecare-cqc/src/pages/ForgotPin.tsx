import { useState } from "react";
import { Link } from "wouter";
import { useRequestPinRecovery } from "@workspace/api-client-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import logo from "/unique-homecare-logo.png";

export default function ForgotPin() {
  const [email, setEmail] = useState("");
  const [submitted, setSubmitted] = useState(false);
  const [error, setError] = useState("");
  const requestRecovery = useRequestPinRecovery();

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError("");

    if (!email) {
      setError("Please enter your email.");
      return;
    }

    try {
      await requestRecovery.mutateAsync({ data: { email } });
      setSubmitted(true);
    } catch (err: any) {
      setError(err?.error || "Network error. Please try again.");
    }
  }

  return (
    <div className="min-h-screen bg-gradient-to-br from-slate-50 to-slate-100 flex items-center justify-center p-4">
      <div className="bg-white rounded-2xl shadow-lg border p-8 w-full max-w-sm space-y-6">
        <img src={logo} alt="Unique Homecare" className="h-14 mx-auto object-contain" />
        
        {submitted ? (
          <div className="text-center space-y-4">
            <h1 className="text-xl font-bold text-foreground">Check your email</h1>
            <p className="text-sm text-muted-foreground mt-1">
              If an account exists for that email, a recovery link has been sent.
            </p>
            <div className="pt-4">
              <Link href="/" className="w-full inline-block text-center rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90 transition-colors">
                Back to sign in
              </Link>
            </div>
          </div>
        ) : (
          <>
            <div className="text-center">
              <h1 className="text-xl font-bold text-foreground">Forgot PIN?</h1>
              <p className="text-sm text-muted-foreground mt-1">
                Enter your email address and we'll send you a link to reset your PIN.
              </p>
            </div>
            <form onSubmit={handleSubmit} className="space-y-4">
              <div className="space-y-1.5">
                <Label htmlFor="email">Email address</Label>
                <Input
                  id="email"
                  type="email"
                  autoComplete="email"
                  placeholder="name@example.com"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  required
                  autoFocus
                />
              </div>
              
              {error && <p className="text-sm text-destructive">{error}</p>}
              
              <Button type="submit" className="w-full" size="lg" disabled={requestRecovery.isPending}>
                {requestRecovery.isPending ? "Sending…" : "Send recovery link"}
              </Button>
            </form>
            <div className="text-center mt-4">
              <Link href="/" className="text-sm font-medium text-primary hover:underline">
                Back to sign in
              </Link>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
