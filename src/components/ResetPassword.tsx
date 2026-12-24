"use client";
import { useState } from "react";
import { browserSupabase } from "@/lib/supabaseBrowser";
import { PasswordChecklist, PasswordField, passwordChecks } from "./PasswordField";

/** After the reset link: choose the new password (the link signed the person in). */
export function ResetPassword({ email }: { email: string }) {
  const [p, setP] = useState({ a: "", b: "" });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!passwordChecks(p.a).every((c) => c.ok)) return setError("Choose a password with at least 8 characters, using letters and a number or symbol.");
    if (p.a !== p.b) return setError("The two passwords aren't the same.");
    setBusy(true);
    const { error } = await browserSupabase().auth.updateUser({ password: p.a });
    setBusy(false);
    if (error) return setError(/different from the old/i.test(error.message) ? "Choose a password you haven't used here before." : error.message);
    setDone(true);
    setTimeout(() => (window.location.href = "/front-desk"), 1500);
  };

  if (done)
    return (
      <div className="au-card">
        <div className="au-mail ok" aria-hidden>
          ✓
        </div>
        <h1>Password changed</h1>
        <p className="au-sub">Taking you to the front desk…</p>
      </div>
    );

  return (
    <div className="au-card">
      <h1>Choose a new password</h1>
      <p className="au-sub">
        For <b>{email}</b>.
      </p>
      <div aria-live="assertive">
        {error && (
          <div className="au-alert error" role="alert">
            {error}
          </div>
        )}
      </div>
      <form onSubmit={submit} className="au-form">
        <input type="email" autoComplete="username" value={email} readOnly hidden />
        <PasswordField label="New password" value={p.a} onChange={(a) => setP({ ...p, a })} autoComplete="new-password" describedBy="au-checks" autoFocus />
        <PasswordChecklist value={p.a} id="au-checks" />
        <PasswordField label="Confirm the new password" value={p.b} onChange={(b) => setP({ ...p, b })} autoComplete="new-password" />
        <button className="au-btn" disabled={busy} aria-busy={busy}>
          {busy && <span className="au-spin" aria-hidden />}
          Save the new password
        </button>
      </form>
    </div>
  );
}
