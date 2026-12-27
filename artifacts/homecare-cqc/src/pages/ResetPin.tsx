import { useState } from "react";
import { Link, useRoute } from "wouter";
import { useResetPinWithToken } from "@workspace/api-client-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import logo from "/unique-homecare-logo.png";

export default function ResetPin() {
  const [, params] = useRoute("/reset-pin/:token");
  const token = params?.token ?? "";
  
  const [pin, setPin] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState("");
  const [success, setSuccess] = useState(false);
  
  const resetPin = useResetPinWithToken();

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError("");

    if (pin.length < 4 || pin.length > 8) {
      setError("PIN must be between 4 and 8 digits.");
      return;
    }
    if (!/^\d+$/.test(pin)) {
      setError("PIN must contain only digits.");
      return;
    }
    if (pin === "0000") {
      setError("You cannot use 0000 as your PIN. Please choose a secure one.");
      return;
    }
    if (pin !== confirm) {
      setError("PINs do not match.");
      return;
    }

    try {
      await resetPin.mutateAsync({ data: { token, pin } });
      setSuccess(true);
    } catch (err: any) {
      setError(err?.error || "This recovery link is invalid or has expired. Please request a new one.");
    }
  }

  return (
    <div className="min-h-screen bg-gradient-to-br from-slate-50 to-slate-100 flex items-center justify-center p-4">
      <div className="bg-white rounded-2xl shadow-lg border p-8 w-full max-w-sm space-y-6">
        <img src={logo} alt="Unique Homecare" className="h-14 mx-auto object-contain" />
        
        {success ? (
          <div className="text-center space-y-4">
            <h1 className="text-xl font-bold text-foreground">PIN reset complete</h1>
            <p className="text-sm text-muted-foreground mt-1">
              Your new PIN has been saved successfully.
            </p>
            <div className="pt-4">
              <Link href="/" className="w-full inline-block text-center rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90 transition-colors">
                Sign in with new PIN
              </Link>
            </div>
          </div>
        ) : (
          <>
            <div className="text-center">
              <h1 className="text-xl font-bold text-foreground">Reset your PIN</h1>
              <p className="text-sm text-muted-foreground mt-1">
                Choose a new 4 to 8 digit PIN.
              </p>
            </div>
            <form onSubmit={handleSubmit} className="space-y-4">
              <div className="space-y-1.5">
                <Label htmlFor="new-pin">New PIN</Label>
                <Input
                  id="new-pin"
                  type="password"
                  autoComplete="new-password"
                  placeholder="4-8 digits"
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
              
              <Button type="submit" className="w-full" size="lg" disabled={resetPin.isPending}>
                {resetPin.isPending ? "Saving…" : "Save new PIN"}
              </Button>
            </form>
          </>
        )}
      </div>
    </div>
  );
}
