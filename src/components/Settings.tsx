"use client";
import { useEffect, useMemo, useState } from "react";
import { api } from "./live";
import { PageHeader, PageLoading } from "./PageHeader";

type Hotel = { hotel_name: string; slug: string; time_zone: string; currency: string; check_in_from: string; check_out_by: string; turndown_from: string };
const FIELDS = ["hotel_name", "time_zone", "currency", "check_in_from", "check_out_by", "turndown_from"] as const;
const CURRENCIES = ["CHF", "EUR", "USD", "GBP", "XAF", "XOF", "NGN", "ZAR", "KES", "AED", "CAD", "AUD", "JPY", "SEK", "NOK", "DKK", "PLN", "CZK"];

/** The hotel's details, its times and its booking page. */
export function Settings() {
  const [saved, setSaved] = useState<Hotel | null>(null);
  const [form, setForm] = useState<Hotel | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    api<Hotel>("/api/settings").then((x) => {
      setSaved(x);
      setForm(x);
    }, (e) => setMsg({ ok: false, text: (e as Error).message }));
  }, []);

  const zones = useMemo(() => {
    try {
      return (Intl as unknown as { supportedValuesOf: (k: string) => string[] }).supportedValuesOf("timeZone");
    } catch {
      return ["Europe/Zurich", "Europe/London", "Europe/Paris", "Africa/Douala", "Africa/Lagos", "America/New_York", "Asia/Dubai"];
    }
  }, []);

  if (!form || !saved) return <PageLoading />;
  const dirty = FIELDS.some((k) => (form[k] ?? "") !== (saved[k] ?? ""));
  const set = (k: keyof Hotel) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setForm({ ...form, [k]: e.target.value });
  const link = `${typeof window !== "undefined" ? window.location.origin : ""}/book/${saved.slug}`;

  const save = async () => {
    setBusy(true);
    setMsg(null);
    try {
      const x = await api<Hotel>("/api/settings", { method: "POST", json: Object.fromEntries(FIELDS.map((k) => [k, form[k]])) });
      setSaved(x);
      setForm(x);
      setMsg({ ok: true, text: "Saved. New times apply within 20 seconds." });
    } catch (e) {
      setMsg({ ok: false, text: (e as Error).message });
    } finally {
      setBusy(false);
    }
  };

  return (
    <main className="page narrow">
      <PageHeader title="Settings" description="Your hotel's details, the times the front desk works to, and the page guests book on." />
      <div aria-live="polite">{msg && <div className={msg.ok ? "ok" : "error"}>{msg.text}</div>}</div>

      <section className="set">
        <div className="set-intro">
          <h2>General</h2>
          <p>How the hotel is named for staff and guests, and the money and clock it works in.</p>
        </div>
        <div className="card set-body">
          <label className="field">
            Hotel name
            <input className="input" maxLength={80} value={form.hotel_name} onChange={set("hotel_name")} />
          </label>
          <div className="grid2">
            <label className="field">
              Time zone
              <select className="input" value={form.time_zone} onChange={set("time_zone")}>
                {!zones.includes(form.time_zone) && <option value={form.time_zone}>{form.time_zone}</option>}
                {zones.map((z) => (
                  <option key={z} value={z}>
                    {z.replace(/_/g, " ")}
                  </option>
                ))}
              </select>
              <span className="hint">Dates, arrivals and the turndown clock follow this zone.</span>
            </label>
            <label className="field">
              Currency
              <select className="input" value={form.currency} onChange={set("currency")}>
                {!CURRENCIES.includes(form.currency) && <option value={form.currency}>{form.currency}</option>}
                {CURRENCIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
              <span className="hint">Prices, bookings and channels use it.</span>
            </label>
          </div>
        </div>
      </section>

      <section className="set">
        <div className="set-intro">
          <h2>Arrival and departure</h2>
          <p>The times the front desk works to.</p>
        </div>
        <div className="card set-body">
          <div className="grid3">
            <label className="field">
              Check-in from
              <input className="input" type="time" value={form.check_in_from} onChange={set("check_in_from")} />
              <span className="hint">Guests can arrive from this time.</span>
            </label>
            <label className="field">
              Check-out by
              <input className="input" type="time" value={form.check_out_by} onChange={set("check_out_by")} />
              <span className="hint">Departures are due by this time.</span>
            </label>
            <label className="field">
              Turndown from
              <input className="input" type="time" value={form.turndown_from} onChange={set("turndown_from")} />
              <span className="hint">Stayovers become Turndown, and Hestia is told.</span>
            </label>
          </div>
        </div>
      </section>

      <section className="set">
        <div className="set-intro">
          <h2>Guest booking page</h2>
          <p>Your own page, with no commission. Guests pick dates and a room type; the room is given like any booking.</p>
        </div>
        <div className="card set-body">
          <label className="field">
            Link
            <div className="input-group">
              <input className="input mono" readOnly value={link} onFocus={(e) => e.currentTarget.select()} />
              <button
                type="button"
                className="btn"
                onClick={async () => {
                  await navigator.clipboard.writeText(link);
                  setCopied(true);
                  setTimeout(() => setCopied(false), 1600);
                }}
              >
                {copied ? "Copied" : "Copy"}
              </button>
              <a className="btn" href={`/book/${saved.slug}`} target="_blank" rel="noreferrer">
                Open
              </a>
            </div>
          </label>
        </div>
      </section>

      {dirty && (
        <div className="savebar" role="region" aria-label="Unsaved changes">
          <span>You have unsaved changes.</span>
          <button type="button" className="btn" onClick={() => setForm(saved)} disabled={busy}>
            Discard
          </button>
          <button type="button" className="btn primary" onClick={save} disabled={busy}>
            {busy ? "Saving…" : "Save changes"}
          </button>
        </div>
      )}
    </main>
  );
}
