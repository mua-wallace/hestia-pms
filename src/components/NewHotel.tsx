"use client";
import { useState } from "react";
import { api } from "./live";

const ZONES = ["Europe/Zurich", "Europe/London", "Europe/Paris", "Europe/Berlin", "Europe/Rome", "Europe/Madrid", "Europe/Lisbon", "Africa/Lagos", "Africa/Nairobi", "Africa/Johannesburg", "America/New_York", "Asia/Dubai"];

/** Create a hotel: you become its owner. It starts with three room types; rooms are added on Connection & rooms. */
export function NewHotel({ first, email }: { first: boolean; email: string }) {
  const [name, setName] = useState("");
  const [zone, setZone] = useState(() => {
    const z = Intl.DateTimeFormat().resolvedOptions().timeZone;
    return z || "Europe/Zurich";
  });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const create = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api("/api/property", { method: "POST", json: { name, time_zone: zone } });
      window.location.href = "/connection";
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  };

  return (
    <main className="auth">
      <div className="logo-big">
        Hestia PMS <span>TEST</span>
      </div>
      <form className="card pad" style={{ display: "grid", gap: 12 }} onSubmit={create}>
        <h1>{first ? "Create your hotel" : "Add a hotel"}</h1>
        {first && (
          <p className="muted" style={{ margin: 0 }}>
            You are signed in as {email} and not on the staff of any hotel yet. If your hotel invited you, ask them to check the email they used. Otherwise create one: you will be its owner.
          </p>
        )}
        {error && <div className="error">{error}</div>}
        <label className="field">
          Hotel name
          <input className="input" required maxLength={80} value={name} onChange={(e) => setName(e.target.value)} />
        </label>
        <label className="field">
          Time zone
          <input className="input" list="zones" required value={zone} onChange={(e) => setZone(e.target.value)} />
          <datalist id="zones">
            {ZONES.map((z) => (
              <option key={z} value={z} />
            ))}
          </datalist>
        </label>
        <div className="row">
          <button className="btn primary" disabled={busy}>
            {busy ? "Creating…" : "Create hotel"}
          </button>
          {!first && (
            <a className="btn" href="/front-desk">
              Cancel
            </a>
          )}
        </div>
      </form>
      {first && (
        <form action="/auth/sign-out" method="post" style={{ textAlign: "center" }}>
          <button className="btn sm">Sign out</button>
        </form>
      )}
    </main>
  );
}
