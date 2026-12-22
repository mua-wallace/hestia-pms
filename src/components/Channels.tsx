"use client";
import { useEffect, useState } from "react";
import { api } from "./live";
import { TopBar } from "./TopBar";

type ChannexType = { code: string; name: string; rooms: number; room_type_id: string | null; rate_plan_id: string | null };
type Revision = {
  id: string;
  status: "new" | "modified" | "cancelled";
  ota_name: string | null;
  ota_code: string | null;
  arrival: string | null;
  departure: string | null;
  rooms: number;
  amount: string | null;
  currency: string | null;
  state: "applied" | "failed";
  error: string | null;
  attempts: number;
  received_at: string;
  references: string[] | null;
};
type Status = {
  configured: boolean;
  staging: boolean;
  app: string | null;
  channex_property_id: string | null;
  connected_at: string | null;
  pushed_at: string | null;
  full_at: string | null;
  retry_at: string | null;
  error: string | null;
  waiting: number;
  types: ChannexType[];
  revisions: Revision[];
};
type Connected = { property_id: string; created: string[]; updated: string[]; skipped: string[] };

const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" }) : "—");

/** Step 7: Booking.com, Expedia and Airbnb through Channex. */
export function Channels() {
  const [s, setS] = useState<Status | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const load = () => api<Status>("/api/channex").then(setS, (e) => setMsg({ ok: false, text: (e as Error).message }));
    void load();
    // Pushes and bookings happen in the background: keep the page current.
    const timer = setInterval(() => api<Status>("/api/channex").then(setS, () => {}), 15000);
    return () => clearInterval(timer);
  }, []);

  const act = async (action: string, done: (x: Status & { connected?: Connected }) => string) => {
    setMsg(null);
    setBusy(true);
    try {
      const x = await api<Status & { connected?: Connected }>("/api/channex", { method: "POST", json: { action } });
      setS(x);
      setMsg({ ok: true, text: done(x) });
    } catch (e) {
      setMsg({ ok: false, text: (e as Error).message });
      api<Status>("/api/channex").then(setS, () => {});
    } finally {
      setBusy(false);
    }
  };

  const connectedText = (x: { connected?: Connected }) => {
    const c = x.connected;
    if (!c) return "Done.";
    const parts = [];
    if (c.created.length) parts.push(`created ${c.created.join(", ")}`);
    if (c.updated.length) parts.push(`updated ${c.updated.join(", ")}`);
    let text = `Channex is up to date${parts.length ? `: ${parts.join("; ")}` : ""}. Prices and availability for the next 500 days are on their way.`;
    if (c.skipped.length) text += ` Skipped ${c.skipped.join(", ")}: no rooms of that type.`;
    return text;
  };

  if (!s) return <TopBar />;
  const linked = !!s.channex_property_id;
  const where = s.staging ? "Channex staging (test)" : "Channex";

  return (
    <>
      <TopBar />
      <main className="page" style={{ display: "grid", gap: 16, maxWidth: 980 }}>
        <h1>Channels</h1>
        <p className="muted" style={{ margin: 0 }}>
          Booking.com, Expedia and Airbnb through Channex: the PMS sends each room type&apos;s availability, price and minimum stay, and takes in the bookings,
          changes and cancellations the channels make.
        </p>
        {msg && <div className={msg.ok ? "ok" : "error"}>{msg.text}</div>}

        {!s.configured ? (
          <section className="card pad" style={{ display: "grid", gap: 8 }}>
            <h2>Not set up on this server</h2>
            <p className="muted" style={{ margin: 0 }}>
              Whoever runs this PMS sets <span className="mono">CHANNEX_API_KEY</span> (and, for production, <span className="mono">CHANNEX_API_URL</span>) and restarts it.
            </p>
            {linked && <p className="muted small" style={{ margin: 0 }}>This hotel is linked to Channex property {s.channex_property_id}, but nothing is sent while the key is missing.</p>}
          </section>
        ) : !linked ? (
          <section className="card pad" style={{ display: "grid", gap: 10 }}>
            <h2>Connect to {where}</h2>
            <p className="muted" style={{ margin: 0 }}>
              Makes this hotel in Channex with one room type and one rate plan for each of your room types that has rooms, then sends 500 days of prices and
              availability. Nothing goes to Booking.com, Expedia or Airbnb until you connect them in Channex.
            </p>
            <div className="row">
              <button className="btn primary" disabled={busy} onClick={() => act("connect", connectedText)}>
                {busy ? "Connecting…" : "Connect"}
              </button>
            </div>
          </section>
        ) : (
          <section className="card pad" style={{ display: "grid", gap: 12 }}>
            <div className="row">
              <span className={`dot ${s.error ? "off" : "on"}`} />
              <h2 style={{ margin: 0 }}>Connected to {where}</h2>
            </div>
            <div className="grid3 small">
              <div>
                <div className="muted">Channex property</div>
                <div className="mono">{s.channex_property_id}</div>
              </div>
              <div>
                <div className="muted">Last sent</div>
                <div>{when(s.pushed_at)}</div>
              </div>
              <div>
                <div className="muted">Waiting to send</div>
                <div>{s.waiting === 0 ? "Nothing" : `${s.waiting} change${s.waiting === 1 ? "" : "s"}`}</div>
              </div>
            </div>
            {s.error && (
              <div className="error">
                Channex refused the last send: {s.error}
                {s.retry_at && ` Trying again at ${when(s.retry_at)}.`}
              </div>
            )}

            <table className="list">
              <thead>
                <tr>
                  <th>Room type</th>
                  <th>Rooms</th>
                  <th>Channex room type</th>
                  <th>Channex rate plan</th>
                </tr>
              </thead>
              <tbody>
                {s.types.map((t) => (
                  <tr key={t.code}>
                    <td>
                      <b>{t.code}</b> {t.name}
                    </td>
                    <td>{t.rooms}</td>
                    <td className="mono">{t.room_type_id ?? <span className="muted">{t.rooms ? "not yet in Channex" : "no rooms: not sold"}</span>}</td>
                    <td className="mono">{t.rate_plan_id ?? "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>

            <div className="row">
              <button className="btn" disabled={busy} onClick={() => act("connect", connectedText)}>
                Update room types in Channex
              </button>
              <button
                className="btn"
                disabled={busy}
                onClick={() => act("full_sync", () => "Everything for the next 500 days is being sent again.")}
                title="Channex allows this at most once an hour; changes are sent on their own."
              >
                Send everything again
              </button>
              <button
                className="btn danger"
                disabled={busy}
                onClick={() =>
                  confirm("Disconnect from Channex? The PMS stops sending prices and taking in bookings. The hotel stays in Channex; close it there if you are done with it.") &&
                  act("disconnect", () => "Disconnected. Stop selling on the channels in Channex too.")
                }
              >
                Disconnect
              </button>
            </div>
            {s.full_at && <p className="muted small" style={{ margin: 0 }}>Everything last sent {when(s.full_at)}.</p>}

            <div className="muted small">
              Connect Booking.com, Expedia and Airbnb in Channex
              {s.app && (
                <>
                  {" "}
                  (
                  <a href={s.app} target="_blank" rel="noreferrer">
                    open Channex
                  </a>
                  )
                </>
              )}
              : Channels → Create, then map each channel room and rate to the room types above.
            </div>
          </section>
        )}

        {linked && (
          <section className="card">
            <div className="pad" style={{ paddingBottom: 0 }}>
              <h2>Bookings from the channels</h2>
            </div>
            {s.revisions.length === 0 ? (
              <div className="empty">No bookings yet. New ones show here within a minute.</div>
            ) : (
              <table className="list">
                <thead>
                  <tr>
                    <th>Received</th>
                    <th>Channel</th>
                    <th>Change</th>
                    <th>Stay</th>
                    <th>Here</th>
                  </tr>
                </thead>
                <tbody>
                  {s.revisions.map((r) => (
                    <tr key={r.id}>
                      <td className="small">{when(r.received_at)}</td>
                      <td>
                        {r.ota_name ?? "—"}
                        {r.ota_code && <div className="mono muted">{r.ota_code}</div>}
                      </td>
                      <td>
                        <span className={`pill ${r.status === "cancelled" ? "cancelled" : r.status === "new" ? "checked_in" : "confirmed"}`}>{r.status}</span>
                      </td>
                      <td className="small">
                        {r.arrival} → {r.departure}
                        <div className="muted">
                          {r.rooms} room{r.rooms === 1 ? "" : "s"}
                          {r.amount && ` · ${r.amount} ${r.currency ?? ""}`}
                        </div>
                      </td>
                      <td className="small">
                        {r.state === "applied" ? (
                          <span className="sent delivered">✓ {(r.references ?? []).join(", ") || "applied"}</span>
                        ) : (
                          <span className="sent failed" title={r.error ?? ""}>
                            ✕ {r.error} {r.attempts > 1 && `(tried ${r.attempts}×)`}
                          </span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </section>
        )}
      </main>
    </>
  );
}
