"use client";
import { useState } from "react";
import { browserSupabase } from "@/lib/supabaseBrowser";

/** Staff sign in with email and password; a new person creates an account (and confirms their email). */
export function SignIn({ next, error: initial }: { next: string; error: string | null }) {
  const [mode, setMode] = useState<"in" | "up">("in");
  const [f, setF] = useState({ name: "", email: "", password: "" });
  const [error, setError] = useState<string | null>(initial);
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const sb = browserSupabase();
    try {
      if (mode === "in") {
        const { error } = await sb.auth.signInWithPassword({ email: f.email.trim(), password: f.password });
        if (error) throw error;
        await sb.rpc("pms_accept_invites");
        window.location.href = next;
        return;
      }
      if (f.password.length < 8) throw new Error("Use at least 8 characters for the password.");
      const { data, error } = await sb.auth.signUp({
        email: f.email.trim(),
        password: f.password,
        options: { data: { full_name: f.name.trim() }, emailRedirectTo: `${window.location.origin}/auth/callback` },
      });
      if (error) throw error;
      if (data.session) {
        await sb.rpc("pms_accept_invites");
        window.location.href = next;
        return;
      }
      setSent(true);
    } catch (err) {
      const m = (err as Error).message;
      setError(m === "Invalid login credentials" ? "Wrong email or password." : m === "Email not confirmed" ? "Confirm your email first: open the link we sent you." : m);
    } finally {
      setBusy(false);
    }
  };

  return (
    <main className="auth">
      <div className="logo-big">
        Hestia PMS <span>TEST</span>
      </div>
      <form className="card pad" style={{ display: "grid", gap: 12 }} onSubmit={submit}>
        <div className="tabs" role="tablist" style={{ padding: 0, marginBottom: 4 }}>
          <button type="button" role="tab" aria-selected={mode === "in"} onClick={() => setMode("in")}>
            Sign in
          </button>
          <button type="button" role="tab" aria-selected={mode === "up"} onClick={() => setMode("up")}>
            Create an account
          </button>
        </div>
        {sent ? (
          <div className="ok">
            We sent a confirmation link to <b>{f.email}</b>. Open it to finish, then you can create your hotel or join the one that invited you.
          </div>
        ) : (
          <>
            {error && <div className="error">{error}</div>}
            {mode === "up" && (
              <label className="field">
                Your name
                <input className="input" required autoComplete="name" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />
              </label>
            )}
            <label className="field">
              Email
              <input className="input" required type="email" autoComplete="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} />
            </label>
            <label className="field">
              Password
              <input
                className="input"
                required
                type="password"
                autoComplete={mode === "in" ? "current-password" : "new-password"}
                value={f.password}
                onChange={(e) => setF({ ...f, password: e.target.value })}
              />
            </label>
            <button className="btn primary" disabled={busy}>
              {busy ? "One moment…" : mode === "in" ? "Sign in" : "Create account"}
            </button>
            <p className="muted small" style={{ margin: 0 }}>
              {mode === "in" ? "Invited to a hotel? Create an account with the email the invitation went to." : "Use the email your hotel invited, and you join it straight away."}
            </p>
          </>
        )}
      </form>
    </main>
  );
}
