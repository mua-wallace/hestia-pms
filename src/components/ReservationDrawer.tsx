"use client";
import { useEffect, useState } from "react";
import type { Desk } from "./FrontDesk";
import { HkPill, Sent } from "./FrontDesk";
import { api, fmtDate } from "./live";
import { money, sourceLabel, SOURCES } from "./money";

export type DeskReservation = {
  id: number;
  reference: string;
  room: string | null;
  type_code: string;
  arrival: string;
  departure: string;
  eta: string | null;
  etd: string | null;
  adults: number;
  kids: number;
  status: "confirmed" | "checked_in" | "checked_out" | "cancelled" | "no_show";
  front_office: string | null;
  requests: string | null;
  channel: string;
  source_reference: string | null;
  total_price: number | null;
  currency: string | null;
  payment_note: string | null;
  version: number;
  guests: { id: number; full_name: string; email: string | null; phone: string | null }[];
  list: "arrivals" | "in_house" | "departures" | "upcoming" | "closed";
  delivery: { state: string; last_error: string | null; attempts: number; delivered_at: string | null } | null;
};

type Previous = {
  matched_by: "email" | "phone" | "name" | null;
  stays: { id: number; reference: string; room: string | null; arrival: string; departure: string; status: string; channel: string; total_price: number | null; currency: string | null; requests: string | null }[];
  nights: number;
  spent: number | null;
  cancelled: number;
};
type Detail = { history: { at: string; who: string; what: string }[]; hestia: unknown; previous: Previous };

export function ReservationDrawer({
  desk,
  reservation: r,
  onClose,
  onMove,
  onOpen,
  say,
}: {
  desk: Desk;
  reservation: DeskReservation;
  onClose: () => void;
  onMove: (r: DeskReservation, to: string, label: string) => Promise<void>;
  onOpen: (id: number) => void;
  say: (m: string) => void;
}) {
  const [detail, setDetail] = useState<Detail | null>(null);
  const [form, setForm] = useState(() => toForm(r));
  const [editing, setEditing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [showJson, setShowJson] = useState(false);
  const open = r.status === "confirmed" || r.status === "checked_in";

  useEffect(() => {
    api<Detail>(`/api/reservations/${r.id}`).then(setDetail).catch(() => setDetail(null));
    if (!editing) setForm(toForm(r));
    // Reload when the stay changes (here or anywhere else).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [r.id, r.version, r.delivery?.state]);

  useEffect(() => {
    const esc = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [onClose]);

  const save = async () => {
    setSaving(true);
    setError(null);
    try {
      await api(`/api/reservations/${r.id}`, {
        method: "PATCH",
        json: {
          version: r.version,
          room: form.room,
          arrival: form.arrival,
          departure: form.departure,
          eta: form.eta,
          etd: form.etd,
          adults: Number(form.adults),
          kids: Number(form.kids),
          requests: form.requests,
          source: form.source,
          source_reference: form.source_reference,
          payment_note: form.payment_note,
          total_price: form.price.trim() || null,
          ...(form.reprice ? { reprice: true } : {}),
          guests: [{ full_name: form.name, email: form.email, phone: form.phone }, ...form.others.split("\n").map((n) => ({ full_name: n })).filter((g) => g.full_name.trim())],
        },
      });
      setEditing(false);
      say(`Saved ${r.reference}.`);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSaving(false);
    }
  };

  const set = (k: keyof ReturnType<typeof toForm>) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) =>
    setForm({ ...form, [k]: e.target.type === "checkbox" ? (e.target as HTMLInputElement).checked : e.target.value });
  const currency = r.currency ?? desk.hotel.currency;

  return (
    <div className="overlay" onClick={onClose}>
      <aside className="drawer" onClick={(e) => e.stopPropagation()} aria-label={`Reservation ${r.reference}`}>
        <div className="row">
          <div className="grow">
            <h2 style={{ margin: 0 }}>{r.guests[0]?.full_name}</h2>
            <div className="muted small">
              {r.reference} · room {r.room} · {fmtDate(r.arrival)} → {fmtDate(r.departure)}
            </div>
          </div>
          <button className="btn" onClick={onClose} aria-label="Close">
            ✕
          </button>
        </div>
        <div className="row">
          <span className={`pill ${r.status}`}>{r.status.replace("_", " ")}</span>
          {r.front_office && <span className={`pill ${r.front_office}`}>{r.front_office}</span>}
          <Sent d={r.delivery} />
        </div>

        <div className="row">
          {r.status === "confirmed" && r.arrival <= desk.clock.today && (
            <button className="btn go" onClick={() => onMove(r, "checked_in", "Checked in")}>
              Check in
            </button>
          )}
          {r.status === "checked_in" && (
            <button className="btn" onClick={() => onMove(r, "checked_out", "Checked out")}>
              Check out{r.departure > desk.clock.today ? " early" : ""}
            </button>
          )}
          {open && !editing && (
            <button className="btn" onClick={() => setEditing(true)}>
              Change
            </button>
          )}
          {r.status === "confirmed" && !editing && (
            <button
              className="btn"
              title="Move to the readiest free room of the same type (Inspected first)"
              onClick={async () => {
                try {
                  const m = await api<{ changed: boolean; from: string; to: string }>(`/api/reservations/${r.id}/best-room`, { method: "POST" });
                  say(m.changed ? `Moved ${r.reference} from room ${m.from} to ${m.to}. Sent to Hestia.` : `Room ${m.from} is already the best free room.`);
                } catch (e) {
                  say((e as Error).message);
                }
              }}
            >
              Best room
            </button>
          )}
          {r.status === "confirmed" && (
            <button className="btn danger" onClick={() => onMove(r, "cancelled", "Cancelled")}>
              Cancel booking
            </button>
          )}
          {r.status === "confirmed" && r.arrival <= desk.clock.today && (
            <button className="btn danger" onClick={() => onMove(r, "no_show", "No-show")}>
              No-show
            </button>
          )}
          <button
            className="btn"
            onClick={async () => {
              await api(`/api/reservations/${r.id}/resend`, { method: "POST" });
              say("Sent to Hestia again.");
            }}
          >
            Send to Hestia again
          </button>
        </div>

        {editing ? (
          <section className="card pad" style={{ display: "grid", gap: 12 }}>
            {error && <div className="error">{error}</div>}
            <div className="grid2">
              <label className="field">
                Arrival
                <input className="input" type="date" value={form.arrival} onChange={set("arrival")} disabled={r.status === "checked_in"} />
              </label>
              <label className="field">
                Departure
                <input className="input" type="date" value={form.departure} onChange={set("departure")} />
              </label>
              <label className="field">
                ETA (arrival time)
                <input className="input" type="time" value={form.eta} onChange={set("eta")} />
              </label>
              <label className="field">
                ETD (departure time)
                <input className="input" type="time" value={form.etd} onChange={set("etd")} />
              </label>
              <label className="field">
                Room
                <select className="input" value={form.room} onChange={set("room")}>
                  {desk.rooms.map((x) => (
                    <option key={x.number} value={x.number}>
                      {x.number} · {x.type_name}
                    </option>
                  ))}
                </select>
              </label>
              <div className="grid2">
                <label className="field">
                  Adults
                  <input className="input" type="number" min={1} max={6} value={form.adults} onChange={set("adults")} />
                </label>
                <label className="field">
                  Children
                  <input className="input" type="number" min={0} max={4} value={form.kids} onChange={set("kids")} />
                </label>
              </div>
              <label className="field">
                Main guest
                <input className="input" value={form.name} onChange={set("name")} />
              </label>
              <label className="field">
                Email
                <input className="input" type="email" value={form.email} onChange={set("email")} />
              </label>
              <label className="field">
                Phone
                <input className="input" value={form.phone} onChange={set("phone")} />
              </label>
              <label className="field">
                Other guests (one per line)
                <textarea className="input" rows={2} value={form.others} onChange={set("others")} />
              </label>
            </div>
            <label className="field">
              Special requests
              <textarea className="input" rows={2} value={form.requests} onChange={set("requests")} />
            </label>
            <div className="grid2">
              <label className="field">
                Booked via
                <select className="input" value={form.source} onChange={set("source")}>
                  {SOURCES.map(([k, label]) => (
                    <option key={k} value={k}>
                      {label}
                    </option>
                  ))}
                </select>
              </label>
              <label className="field">
                Their booking number
                <input className="input" value={form.source_reference} onChange={set("source_reference")} />
              </label>
              <label className="field">
                Price for the stay ({currency})
                <input className="input" inputMode="decimal" value={form.price} onChange={set("price")} disabled={form.reprice} />
              </label>
              <label className="field">
                Payment note
                <input className="input" value={form.payment_note} onChange={set("payment_note")} />
              </label>
            </div>
            <label className="row small">
              <input type="checkbox" checked={form.reprice} onChange={set("reprice")} /> Work the price out again from the rates (for the new dates or room)
            </label>
            <div className="row">
              <button className="btn primary" onClick={save} disabled={saving}>
                {saving ? "Saving…" : "Save and send to Hestia"}
              </button>
              <button
                className="btn"
                onClick={() => {
                  setEditing(false);
                  setForm(toForm(r));
                  setError(null);
                }}
              >
                Cancel
              </button>
            </div>
          </section>
        ) : (
          <section className="card pad grid2">
            <div>
              <div className="muted small">Room</div>
              <div>
                {r.room} · {desk.types.find((t) => t.code === r.type_code)?.name ?? r.type_code} <HkPill room={desk.rooms.find((x) => x.number === r.room)} />
              </div>
            </div>
            <Fact k="Party" v={`${r.adults} adult${r.adults > 1 ? "s" : ""}${r.kids ? `, ${r.kids} child${r.kids > 1 ? "ren" : ""}` : ""}`} />
            <Fact k="ETA" v={r.eta ?? "—"} />
            <Fact k="ETD" v={r.etd ?? "—"} />
            <Fact k="Guests" v={r.guests.map((g) => g.full_name).join(", ")} />
            <Fact k="Contact" v={[r.guests[0]?.email, r.guests[0]?.phone].filter(Boolean).join(" · ") || "—"} />
            <Fact k="Booked via" v={sourceLabel(r.channel) + (r.source_reference ? ` · ${r.source_reference}` : "")} />
            <Fact k="Price" v={money(r.total_price, currency)} />
            <Fact k="Payment" v={r.payment_note ?? "—"} />
            <Fact k="Requests" v={r.requests ?? "—"} />
          </section>
        )}

        {detail?.previous && (
          <section>
            <h3>Other stays of this guest</h3>
            {detail.previous.stays.length === 0 ? (
              <div className="muted small">
                {detail.previous.matched_by ? `First stay: no other stay with the same ${detail.previous.matched_by}.` : "Add an email or phone to find earlier stays."}
              </div>
            ) : (
              <div className="prev">
                <div className="muted small">
                  {detail.previous.stays.length} other stay{detail.previous.stays.length === 1 ? "" : "s"} (same {detail.previous.matched_by}) · {detail.previous.nights} night
                  {detail.previous.nights === 1 ? "" : "s"} stayed
                  {detail.previous.spent != null ? ` · ${money(detail.previous.spent, r.currency ?? desk.hotel.currency)}` : ""}
                  {detail.previous.cancelled ? ` · ${detail.previous.cancelled} cancelled or no-show` : ""}
                </div>
                {detail.previous.stays.map((p) => (
                  <button key={p.id} onClick={() => onOpen(p.id)}>
                    <span>
                      <b>
                        {fmtDate(p.arrival)} → {fmtDate(p.departure)}
                      </b>{" "}
                      · room {p.room ?? "—"}
                    </span>
                    <span className={`pill ${p.status}`}>{p.status.replace("_", " ")}</span>
                    <span className="muted small">
                      {p.reference} · {sourceLabel(p.channel)}
                      {p.total_price != null ? ` · ${money(p.total_price, p.currency)}` : ""}
                    </span>
                    <span className="muted small">{p.requests ?? ""}</span>
                  </button>
                ))}
              </div>
            )}
          </section>
        )}

        <section>
          <h3>History</h3>
          <div className="hist">
            {detail?.history.map((h, i) => (
              <div key={i}>
                <span className="muted">{new Date(h.at).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}</span>
                <span>
                  <b>{h.who}</b> · {h.what}
                </span>
              </div>
            ))}
          </div>
        </section>
        <section>
          <button className="btn sm" onClick={() => setShowJson(!showJson)}>
            {showJson ? "Hide" : "Show"} what Hestia receives
          </button>
          {showJson && <pre className="code" style={{ marginTop: 8 }}>{JSON.stringify(detail?.hestia, null, 2)}</pre>}
        </section>
      </aside>
    </div>
  );
}

function Fact({ k, v }: { k: string; v: string }) {
  return (
    <div>
      <div className="muted small">{k}</div>
      <div>{v}</div>
    </div>
  );
}

function toForm(r: DeskReservation) {
  return {
    room: r.room ?? "",
    arrival: r.arrival,
    departure: r.departure,
    eta: r.eta ?? "",
    etd: r.etd ?? "",
    adults: String(r.adults),
    kids: String(r.kids),
    requests: r.requests ?? "",
    name: r.guests[0]?.full_name ?? "",
    email: r.guests[0]?.email ?? "",
    phone: r.guests[0]?.phone ?? "",
    others: r.guests
      .slice(1)
      .map((g) => g.full_name)
      .join("\n"),
    source: r.channel,
    source_reference: r.source_reference ?? "",
    price: r.total_price === null ? "" : String(r.total_price),
    payment_note: r.payment_note ?? "",
    reprice: false,
  };
}
