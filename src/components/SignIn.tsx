"use client";
import { useState } from "react";
import { browserSupabase } from "@/lib/supabaseBrowser";
import { PasswordChecklist, PasswordField, passwordChecks } from "./PasswordField";

type Mode = "in" | "up" | "forgot";
type Sent = { kind: "confirm" | "reset"; email: string } | null;

const friendly = (m: string) =>
  m === "Invalid login credentials"
    ? "That email and password don't match. Check them, or reset your password."
    : m === "Email not confirmed"
      ? "Confirm your email first: open the link we sent you."
      : /rate limit|too many/i.test(m)
        ? "Too many tries. Wait a minute, then try again."
        : /already registered|already been registered/i.test(m)
          ? "There's already an account with this email. Sign in instead."
          : m;

/** Staff sign in, create an account, or reset a forgotten password. */
export function SignIn({ next, error: initial, mode: firstMode = "in" }: { next: string; error: string | null; mode?: "in" | "up" }) {
  const [mode, setMode] = useState<Mode>(firstMode);
  const [f, setF] = useState({ name: "", email: "", password: "" });
  const [error, setError] = useState<string | null>(initial);
  const [unconfirmed, setUnconfirmed] = useState(false);
  const [sent, setSent] = useState<Sent>(null);
  const [busy, setBusy] = useState(false);
  const [resent, setResent] = useState(false);

  const origin = () => window.location.origin;
  const go = (m: Mode) => {
    setMode(m);
    setError(null);
    setUnconfirmed(false);
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setUnconfirmed(false);
    const sb = browserSupabase();
    const email = f.email.trim();
    try {
      if (mode === "in") {
        const { error } = await sb.auth.signInWithPassword({ email, password: f.password });
        if (error) {
          if (error.message === "Email not confirmed") setUnconfirmed(true);
          throw error;
        }
        await sb.rpc("pms_accept_invites");
        window.location.href = next;
        return;
      }
      if (mode === "forgot") {
        const { error } = await sb.auth.resetPasswordForEmail(email, { redirectTo: `${origin()}/auth/callback?next=/reset-password` });
        if (error) throw error;
        setSent({ kind: "reset", email });
        return;
      }
      if (!passwordChecks(f.password).every((c) => c.ok)) throw new Error("Choose a password with at least 8 characters, using letters and a number or symbol.");
      const { data, error } = await sb.auth.signUp({
        email,
        password: f.password,
        options: { data: { full_name: f.name.trim() }, emailRedirectTo: `${origin()}/auth/callback` },
      });
      if (error) throw error;
      if (data.session) {
        await sb.rpc("pms_accept_invites");
        window.location.href = next;
        return;
      }
      setSent({ kind: "confirm", email });
    } catch (err) {
      setError(friendly((err as Error).message));
    } finally {
      setBusy(false);
    }
  };

  const resend = async (email: string) => {
    setError(null);
    setResent(false);
    const { error } = await browserSupabase().auth.resend({ type: "signup", email, options: { emailRedirectTo: `${origin()}/auth/callback` } });
    if (error) setError(friendly(error.message));
    else setResent(true);
  };

  if (sent) {
    return (
      <div className="au-card">
        <div className="au-mail" aria-hidden>
          <svg width="28" height="28" viewBox="0 0 24 24">
            <rect x="3" y="5" width="18" height="14" rx="2.5" fill="none" stroke="currentColor" strokeWidth="1.6" />
            <path d="M4 7l8 6 8-6" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </div>
        <h1>Check your email</h1>
        <p className="au-sub">
          {sent.kind === "confirm" ? "We sent a confirmation link to " : "If there's an account for "}
          <b>{sent.email}</b>
          {sent.kind === "confirm" ? ". Open it to finish creating your account." : ", we sent it a link to choose a new password."}
        </p>
        <p className="au-hint">The link works once and expires after an hour. Check your spam folder if it isn&apos;t there in a minute.</p>
        <div aria-live="polite">
          {error && <div className="au-alert error">{error}</div>}
          {resent && <div className="au-alert ok">Sent again.</div>}
        </div>
        <div className="au-row">
          {sent.kind === "confirm" && (
            <button type="button" className="au-btn secondary" onClick={() => resend(sent.email)}>
              Resend the email
            </button>
          )}
          <button
            type="button"
            className="au-link"
            onClick={() => {
              setSent(null);
              setResent(false);
              go("in");
            }}
          >
            Back to sign in
          </button>
        </div>
      </div>
    );
  }

  const title = mode === "in" ? "Welcome back" : mode === "up" ? "Create your account" : "Reset your password";
  const sub =
    mode === "in"
      ? "Sign in to your front desk."
      : mode === "up"
        ? "Start with your own hotel, or join the one that invited you."
        : "Enter your account's email and we'll send you a link to choose a new one.";

  return (
    <div className="au-card">
      {mode !== "forgot" && (
        <div className="au-switch" role="tablist" aria-label="Sign in or create an account">
          <button type="button" role="tab" aria-selected={mode === "in"} onClick={() => go("in")}>
            Sign in
          </button>
          <button type="button" role="tab" aria-selected={mode === "up"} onClick={() => go("up")}>
            Create account
          </button>
        </div>
      )}
      <h1>{title}</h1>
      <p className="au-sub">{sub}</p>

      <div aria-live="assertive">
        {error && (
          <div className="au-alert error" role="alert">
            {error}
            {unconfirmed && (
              <button type="button" className="au-inline" onClick={() => resend(f.email.trim())}>
                Resend the confirmation email
              </button>
            )}
          </div>
        )}
        {resent && !sent && <div className="au-alert ok">Confirmation email sent again.</div>}
      </div>

      <form onSubmit={submit} className="au-form" noValidate={false}>
        {mode === "up" && (
          <div className="au-field">
            <label htmlFor="au-name">Full name</label>
            <input id="au-name" className="au-input" required autoComplete="name" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />
          </div>
        )}
        <div className="au-field">
          <label htmlFor="au-email">Work email</label>
          <input
            id="au-email"
            className="au-input"
            required
            type="email"
            inputMode="email"
            autoComplete={mode === "up" ? "email" : "username"}
            autoCapitalize="none"
            spellCheck={false}
            autoFocus
            placeholder="you@yourhotel.com"
            value={f.email}
            onChange={(e) => setF({ ...f, email: e.target.value })}
          />
        </div>
        {mode !== "forgot" && (
          <PasswordField
            label="Password"
            value={f.password}
            onChange={(password) => setF({ ...f, password })}
            autoComplete={mode === "in" ? "current-password" : "new-password"}
            describedBy={mode === "up" ? "au-checks" : undefined}
            aside={
              mode === "in" ? (
                <button type="button" className="au-link small" onClick={() => go("forgot")}>
                  Forgot password?
                </button>
              ) : undefined
            }
          />
        )}
        {mode === "up" && <PasswordChecklist value={f.password} id="au-checks" />}

        <button className="au-btn" disabled={busy} aria-busy={busy}>
          {busy && <span className="au-spin" aria-hidden />}
          {mode === "in" ? "Sign in" : mode === "up" ? "Create account" : "Send the reset link"}
        </button>
      </form>

      {mode === "forgot" ? (
        <p className="au-alt">
          Remembered it?{" "}
          <button type="button" className="au-link" onClick={() => go("in")}>
            Back to sign in
          </button>
        </p>
      ) : (
        <p className="au-note">
          {mode === "in"
            ? "Invited to a hotel? Create an account with the email the invitation went to, and you join it straight away."
            : "By creating an account you can set up a hotel. Use the email your hotel invited to join it straight away."}
        </p>
      )}
    </div>
  );
}
