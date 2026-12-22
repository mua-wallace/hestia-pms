"use client";
import { useCallback, useEffect, useState } from "react";
import { api, fmtStamp, useLive } from "./live";
import { TopBar } from "./TopBar";

type Delivery = {
  id: string;
  reference: string;
  event: string;
  reason: string;
  state: "pending" | "delivered" | "failed" | "superseded";
  attempts: number;
  next_at: string;
  last_status: number | null;
  last_error: string | null;
  last_response: string | null;
  created_at: string;
  delivered_at: string | null;
};

const STATE: Record<Delivery["state"], [string, string]> = {
  delivered: ["Delivered", "checked_in"],
  pending: ["Waiting", "confirmed"],
  failed: ["Failed", "cancelled"],
  superseded: ["Replaced by a newer change", "checked_out"],
};

/** Every webhook the PMS has sent or will send, live. */
export function Webhooks() {
  const [rows, setRows] = useState<Delivery[]>([]);
  const [open, setOpen] = useState<string | null>(null);
  const [payload, setPayload] = useState<unknown>(null);
  const load = useCallback(() => api<Delivery[]>("/api/deliveries").then(setRows), []);
  useEffect(() => {
    void load();
  }, [load]);
  const live = useLive((e) => (e.kind === "delivery" || e.kind === "reservation") && void load());

  useEffect(() => {
    setPayload(null);
    if (open) api(`/api/deliveries/${open}`).then(setPayload);
  }, [open]);

  const sent = rows.filter((r) => r.state === "delivered").length;
  const failed = rows.filter((r) => r.state === "failed").length;
  const waiting = rows.filter((r) => r.state === "pending").length;

  return (
    <>
      <TopBar
        current="/webhooks"
        right={
          <span>
            <span className={`dot ${live ? "on" : "off"}`} /> {live ? "Live" : "Reconnecting"}
          </span>
        }
      />
      <main className="page" style={{ display: "grid", gap: 14 }}>
        <div className="row">
          <h1 className="grow">Webhooks to Hestia</h1>
          <span className="pill checked_in">{sent} delivered</span>
          <span className="pill confirmed">{waiting} waiting</span>
          <span className="pill cancelled">{failed} failed</span>
        </div>
        <p className="muted" style={{ margin: 0 }}>
          Each change to a stay is sent to Hestia, signed, the moment it is saved. If Hestia doesn&apos;t answer, the PMS tries again after 5 s, 15 s, 1 min, 5 min, 15 min, 30 min and 1 h. Each event carries the whole stay, so a newer change
          replaces one that hasn&apos;t gone yet.
        </p>
        <section className="card">
          {rows.length === 0 ? (
            <div className="empty">No webhooks yet. Make a booking.</div>
          ) : (
            <table className="list">
              <thead>
                <tr>
                  <th>Time</th>
                  <th>Stay</th>
                  <th>Event</th>
                  <th>What changed</th>
                  <th>State</th>
                  <th>Tries</th>
                  <th>Hestia&apos;s answer</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {rows.map((d) => (
                  <tr key={d.id}>
                    <td className="mono">{fmtStamp(d.created_at)}</td>
                    <td>{d.reference}</td>
                    <td className="mono">{d.event}</td>
                    <td>{d.reason}</td>
                    <td>
                      <span className={`pill ${STATE[d.state][1]}`}>{STATE[d.state][0]}</span>
                      {d.state === "pending" && d.attempts > 0 && <div className="muted small">next try {fmtStamp(d.next_at)}</div>}
                    </td>
                    <td>{d.attempts}</td>
                    <td className="small" style={{ maxWidth: 320 }}>
                      {d.last_status ? <b>{d.last_status}</b> : null} {d.last_error ?? d.last_response ?? ""}
                    </td>
                    <td style={{ whiteSpace: "nowrap", textAlign: "right" }}>
                      {d.state === "failed" && (
                        <button className="btn sm" onClick={() => api(`/api/deliveries/${d.id}`, { method: "POST" })}>
                          Try again
                        </button>
                      )}{" "}
                      <button className="btn sm" onClick={() => setOpen(open === d.id ? null : d.id)}>
                        {open === d.id ? "Hide" : "Body"}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>
        {open && (
          <section className="card pad">
            <h3>Body of delivery {open}</h3>
            <pre className="code">{JSON.stringify(payload, null, 2)}</pre>
          </section>
        )}
      </main>
    </>
  );
}
