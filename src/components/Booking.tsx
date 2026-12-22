"use client";
import { useEffect, useState } from "react";
import { api, fmtDate } from "./live";

type Avail = { hotel: string; today: string; check_in_from: string; check_out_by: string; types: { code: string; name: string; max_guests: number; free: number | null }[] };
type Done = { reference: string; arrival: string; departure: string; guest: string; type_code: string };

const plus = (d: string, n: number) => {
  const x = new Date(`${d}T00:00:00Z`);
  x.setUTCDate(x.getUTCDate() + n);
  return x.toISOString().slice(0, 10);
};
const ARRIVAL_TIMES = ["", "12:00", "13:00", "14:00", "15:00", "16:00", "17:00", "18:00", "19:00", "20:00", "21:00", "22:00", "23:00"];

/** What a guest sees: dates, a room, their details. The booking goes straight to the front desk and to Hestia. */
export function Booking({ hotel }: { hotel: string }) {
  const [avail, setAvail] = useState<Avail | null>(null);
  const [q, setQ] = useState({ arrival: "", departure: "", adults: "2", kids: "0" });
  const [type, setType] = useState<string | null>(null);
  const [g, setG] = useState({ full_name: "", email: "", phone: "", eta: "", requests: "" });
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<Done | null>(null);
  const [sending, setSending] = useState(false);

  useEffect(() => {
    api<Avail>(`/api/availability?hotel=${encodeURIComponent(hotel)}`)
      .then((a) => {
        setAvail(a);
        setQ((x) => ({ ...x, arrival: a.today, departure: plus(a.today, 2) }));
      })
      .catch((e) => setError(e.message));
  }, [hotel]);

  useEffect(() => {
    if (!q.arrival || !q.departure) return;
    if (q.departure <= q.arrival) {
      setError("The departure must be after the arrival.");
      return;
    }
    setError(null);
    api<Avail>(`/api/availability?hotel=${encodeURIComponent(hotel)}&arrival=${q.arrival}&departure=${q.departure}`)
      .then(setAvail)
      .catch((e) => setError(e.message));
  }, [hotel, q.arrival, q.departure]);

  const book = async (e: React.FormEvent) => {
    e.preventDefault();
    setSending(true);
    setError(null);
    try {
      const r = await api<Done>("/api/book", {
        method: "POST",
        json: { hotel, ...q, adults: Number(q.adults), kids: Number(q.kids), type_code: type, eta: g.eta || null, requests: g.requests || null, guest: { full_name: g.full_name, email: g.email, phone: g.phone } },
      });
      setDone(r);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSending(false);
    }
  };

  const party = Number(q.adults) + Number(q.kids);
  const nights = q.arrival && q.departure ? Math.round((Date.parse(q.departure) - Date.parse(q.arrival)) / 86_400_000) : 0;

  return (
    <div style={{ minHeight: "100vh", background: "linear-gradient(180deg,#1f3b5c 0,#1f3b5c 220px,#f5f7fa 220px)" }}>
      <header style={{ color: "#fff", maxWidth: 880, margin: "0 auto", padding: "26px 20px 0" }}>
        <div className="small" style={{ letterSpacing: 2, textTransform: "uppercase", color: "#c8963e" }}>
          Book your stay · test booking site
        </div>
        <h1 style={{ fontSize: 30, margin: "6px 0 4px" }}>{avail?.hotel ?? " "}</h1>
        <div style={{ color: "#cfdbeb" }}>
          Check-in from {avail?.check_in_from} · check-out by {avail?.check_out_by}. Made-up hotel for testing: no payment is taken.
        </div>
      </header>
      <main style={{ maxWidth: 880, margin: "22px auto", padding: "0 20px 60px", display: "grid", gap: 16 }}>
        {done ? (
          <section className="card pad" style={{ display: "grid", gap: 10 }}>
            <div className="ok">Your booking is confirmed.</div>
            <h2 style={{ margin: 0 }}>Thank you, {done.guest}.</h2>
            <p style={{ margin: 0 }}>
              Booking reference <b>{done.reference}</b> · {fmtDate(done.arrival)} → {fmtDate(done.departure)} · {avail?.types.find((t) => t.code === done.type_code)?.name}
            </p>
            <p className="muted" style={{ margin: 0 }}>
              The front desk sees it now, and so does housekeeping in Hestia.
            </p>
            <div>
              <button
                className="btn"
                onClick={() => {
                  setDone(null);
                  setType(null);
                  setG({ full_name: "", email: "", phone: "", eta: "", requests: "" });
                }}
              >
                Make another booking
              </button>
            </div>
          </section>
        ) : (
          <>
            <section className="card pad grid3" style={{ gridTemplateColumns: "1fr 1fr 1fr 1fr" }}>
              <label className="field">
                Arrival
                <input className="input" type="date" min={avail?.today} value={q.arrival} onChange={(e) => setQ({ ...q, arrival: e.target.value, departure: q.departure <= e.target.value ? plus(e.target.value, 1) : q.departure })} />
              </label>
              <label className="field">
                Departure
                <input className="input" type="date" min={q.arrival ? plus(q.arrival, 1) : undefined} value={q.departure} onChange={(e) => setQ({ ...q, departure: e.target.value })} />
              </label>
              <label className="field">
                Adults
                <select className="input" value={q.adults} onChange={(e) => setQ({ ...q, adults: e.target.value })}>
                  {[1, 2, 3, 4].map((n) => (
                    <option key={n}>{n}</option>
                  ))}
                </select>
              </label>
              <label className="field">
                Children
                <select className="input" value={q.kids} onChange={(e) => setQ({ ...q, kids: e.target.value })}>
                  {[0, 1, 2, 3].map((n) => (
                    <option key={n}>{n}</option>
                  ))}
                </select>
              </label>
            </section>
            {error && <div className="error">{error}</div>}
            <section style={{ display: "grid", gap: 10 }}>
              <h2 style={{ margin: 0 }}>
                {nights} night{nights === 1 ? "" : "s"}: choose a room
              </h2>
              {avail?.types.map((t) => {
                const fits = party <= t.max_guests + 1;
                const sold = t.free === 0;
                return (
                  <label key={t.code} className="card pad row" style={{ cursor: sold || !fits ? "default" : "pointer", opacity: sold || !fits ? 0.55 : 1, borderColor: type === t.code ? "#2c5282" : undefined }}>
                    <input type="radio" name="type" disabled={sold || !fits} checked={type === t.code} onChange={() => setType(t.code)} />
                    <div className="grow">
                      <b>{t.name}</b>
                      <div className="muted small">Sleeps {t.max_guests}{t.max_guests >= 3 ? "" : " (plus a cot)"}</div>
                    </div>
                    <span className="small">{sold ? "Sold out" : !fits ? "Too small for your party" : t.free !== null ? `${t.free} left` : ""}</span>
                  </label>
                );
              })}
            </section>
            {type && (
              <form className="card pad" style={{ display: "grid", gap: 12 }} onSubmit={book}>
                <h2 style={{ margin: 0 }}>Your details</h2>
                <div className="grid2">
                  <label className="field">
                    Full name
                    <input className="input" required autoComplete="name" value={g.full_name} onChange={(e) => setG({ ...g, full_name: e.target.value })} />
                  </label>
                  <label className="field">
                    Email
                    <input className="input" required type="email" autoComplete="email" value={g.email} onChange={(e) => setG({ ...g, email: e.target.value })} />
                  </label>
                  <label className="field">
                    Phone (optional)
                    <input className="input" autoComplete="tel" value={g.phone} onChange={(e) => setG({ ...g, phone: e.target.value })} />
                  </label>
                  <label className="field">
                    When do you expect to arrive?
                    <select className="input" value={g.eta} onChange={(e) => setG({ ...g, eta: e.target.value })}>
                      {ARRIVAL_TIMES.map((t) => (
                        <option key={t} value={t}>
                          {t || "I don't know yet"}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>
                <label className="field">
                  Anything we should know? (optional)
                  <textarea className="input" rows={2} value={g.requests} onChange={(e) => setG({ ...g, requests: e.target.value })} />
                </label>
                <div className="row">
                  <button className="btn primary" disabled={sending}>
                    {sending ? "Booking…" : "Confirm booking"}
                  </button>
                  <span className="muted small">Use made-up details: this is a test hotel.</span>
                </div>
              </form>
            )}
          </>
        )}
      </main>
    </div>
  );
}
