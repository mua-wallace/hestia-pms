"use client";
import { useEffect, useState } from "react";
import type { Desk } from "./FrontDesk";
import { api } from "./live";
import { money, SOURCES, type Quote } from "./money";

const plus = (d: string, n: number) => {
  const x = new Date(`${d}T00:00:00Z`);
  x.setUTCDate(x.getUTCDate() + n);
  return x.toISOString().slice(0, 10);
};

/** A booking taken at the desk (walk-in or phone): a room type, or one room. */
export function NewBooking({ desk, onClose, onDone }: { desk: Desk; onClose: () => void; onDone: (reference: string) => void }) {
  const [f, setF] = useState({
    arrival: desk.clock.today,
    departure: plus(desk.clock.today, 2),
    room: "",
    type_code: desk.types[0]?.code ?? "",
    adults: "2",
    kids: "0",
    eta: "",
    etd: "",
    name: "",
    email: "",
    phone: "",
    requests: "",
    checkIn: false,
    source: "front_desk",
    source_reference: "",
    price: "",
    payment_note: "",
  });
  const [priceTouched, setPriceTouched] = useState(false);
  const [quote, setQuote] = useState<Quote | null>(null);
  const quoteType = f.room ? (desk.rooms.find((x) => x.number === f.room)?.type_code ?? f.type_code) : f.type_code;

  useEffect(() => {
    let gone = false;
    if (!f.arrival || !f.departure || f.departure <= f.arrival) return setQuote(null);
    api<{ quote: Quote | null }>(`/api/quote?type=${quoteType}&arrival=${f.arrival}&departure=${f.departure}`)
      .then((r) => !gone && setQuote(r.quote))
      .catch(() => !gone && setQuote(null));
    return () => {
      gone = true;
    };
  }, [quoteType, f.arrival, f.departure]);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) =>
    setF({ ...f, [k]: e.target.type === "checkbox" ? (e.target as HTMLInputElement).checked : e.target.value });

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      const r = await api<{ id: number; reference: string }>("/api/reservations", {
        method: "POST",
        json: {
          arrival: f.arrival,
          departure: f.departure,
          room: f.room || null,
          type_code: f.type_code,
          adults: Number(f.adults),
          kids: Number(f.kids),
          eta: f.eta || null,
          etd: f.etd || null,
          requests: f.requests || null,
          guests: [{ full_name: f.name, email: f.email || null, phone: f.phone || null }],
          source: f.source,
          source_reference: f.source_reference || null,
          payment_note: f.payment_note || null,
          ...(priceTouched ? { total_price: f.price.trim() || null } : {}),
        },
      });
      if (f.checkIn && f.arrival === desk.clock.today) await api(`/api/reservations/${r.id}/move`, { method: "POST", json: { to: "checked_in" } });
      onDone(r.reference);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="overlay" onClick={onClose}>
      <form className="modal" onClick={(e) => e.stopPropagation()} onSubmit={submit} aria-label="New booking">
        <div className="row">
          <h2 className="grow" style={{ margin: 0 }}>
            New booking
          </h2>
          <button type="button" className="btn" onClick={onClose} aria-label="Close">
            ✕
          </button>
        </div>
        {error && <div className="error">{error}</div>}
        <div className="grid2">
          <label className="field">
            Arrival
            <input className="input" type="date" required min={desk.clock.today} value={f.arrival} onChange={set("arrival")} />
          </label>
          <label className="field">
            Departure
            <input className="input" type="date" required value={f.departure} onChange={set("departure")} />
          </label>
          <label className="field">
            Room type
            <select className="input" value={f.type_code} onChange={set("type_code")} disabled={Boolean(f.room)}>
              {desk.types.map((t) => (
                <option key={t.code} value={t.code}>
                  {t.name}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            Or a given room
            <select className="input" value={f.room} onChange={set("room")}>
              <option value="">First free room of the type</option>
              {desk.rooms.map((x) => (
                <option key={x.number} value={x.number}>
                  {x.number} · {x.type_name}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            ETA
            <input className="input" type="time" value={f.eta} onChange={set("eta")} />
          </label>
          <label className="field">
            ETD
            <input className="input" type="time" value={f.etd} onChange={set("etd")} />
          </label>
          <label className="field">
            Adults
            <input className="input" type="number" min={1} max={6} value={f.adults} onChange={set("adults")} />
          </label>
          <label className="field">
            Children
            <input className="input" type="number" min={0} max={4} value={f.kids} onChange={set("kids")} />
          </label>
          <label className="field">
            Guest name
            <input className="input" required value={f.name} onChange={set("name")} />
          </label>
          <label className="field">
            Email
            <input className="input" type="email" value={f.email} onChange={set("email")} />
          </label>
          <label className="field">
            Phone
            <input className="input" value={f.phone} onChange={set("phone")} />
          </label>
          <label className="field">
            Special requests
            <input className="input" value={f.requests} onChange={set("requests")} />
          </label>
          <label className="field">
            Booked via
            <select className="input" value={f.source} onChange={set("source")}>
              {SOURCES.filter(([k]) => k !== "website").map(([k, label]) => (
                <option key={k} value={k}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            Their booking number (optional)
            <input className="input" value={f.source_reference} onChange={set("source_reference")} placeholder={f.source === "booking_com" ? "e.g. 4432118902" : ""} />
          </label>
          <label className="field">
            Price for the stay ({desk.hotel.currency})
            <input
              className="input"
              inputMode="decimal"
              value={priceTouched ? f.price : (quote?.total?.toString() ?? "")}
              placeholder={quote && quote.total === null ? "No rate set" : ""}
              onChange={(e) => {
                setPriceTouched(true);
                setF({ ...f, price: e.target.value });
              }}
            />
          </label>
          <label className="field">
            Payment note
            <input className="input" value={f.payment_note} onChange={set("payment_note")} placeholder="e.g. Pays at check-out" />
          </label>
        </div>
        {quote && (
          <div className="muted small">
            {quote.nights} night{quote.nights === 1 ? "" : "s"} at the rates: {money(quote.total, quote.currency)}
            {priceTouched && (
              <>
                {" · "}
                <button type="button" className="btn sm" onClick={() => setPriceTouched(false)}>
                  Use the rates
                </button>
              </>
            )}
          </div>
        )}
        {quote?.problem && <div className="warn">{quote.problem}. The booking page wouldn&apos;t sell this; you can still book it here.</div>}
        {f.arrival === desk.clock.today && (
          <label className="row small">
            <input type="checkbox" checked={f.checkIn} onChange={set("checkIn")} /> Walk-in: check the guest in now
          </label>
        )}
        <div className="row">
          <button className="btn primary" disabled={saving}>
            {saving ? "Booking…" : "Book and send to Hestia"}
          </button>
          <span className="muted small">Hestia gets the booking the moment it is saved.</span>
        </div>
      </form>
    </div>
  );
}
