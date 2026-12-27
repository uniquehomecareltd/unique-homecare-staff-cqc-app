import { Link } from "wouter";
import logo from "/unique-homecare-logo.png";

export default function ForgotPin() {
  return (
    <div className="min-h-screen bg-gradient-to-br from-slate-50 to-slate-100 flex items-center justify-center p-4">
      <div className="bg-white rounded-2xl shadow-lg border p-8 w-full max-w-sm space-y-6">
        <img src={logo} alt="Unique Homecare" className="h-14 mx-auto object-contain" />
        <div className="text-center space-y-4">
          <h1 className="text-xl font-bold text-foreground">Forgot PIN?</h1>
          <p className="text-sm text-muted-foreground mt-1">
            Ask your manager to reset your PIN in Staff Management. They will give you a one-time PIN, and you will choose a new one when you sign in.
          </p>
          <div className="pt-4">
            <Link href="/" className="w-full inline-block text-center rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90 transition-colors">
              Back to sign in
            </Link>
          </div>
        </div>
      </div>
    </div>
  );
}
