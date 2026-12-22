"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api, fmtDate, fmtStamp, useLive } from "./live";
import { ReservationDrawer, type DeskReservation } from "./ReservationDrawer";
import { NewBooking } from "./NewBooking";
import { sourceLabel } from "./money";
import { manages, useStaff } from "./StaffContext";
import { TopBar } from "./TopBar";

export type Desk = {
  clock: { today: string; time: string; turndownFrom: string; checkOutBy: string };
  hotel: { name: string; time_zone: string; currency: string; connected: boolean };
  rooms: { number: string; type_code: string; type_name: string; floor: string | null; max_guests: number }[];
  types: { code: string; name: string; max_guests: number; base_price: number | null; base_min_stay: number }[];
  reservations: DeskReservation[];
};

type Tab = "arrivals" | "in_house" | "departures" | "upcoming" | "closed" | "rooms";
const TABS: [Tab, string][] = [
  ["arrivals", "Arrivals"],
  ["in_house", "In house"],
  ["departures", "Departures"],
  ["upcoming", "Upcoming"],
  ["closed", "Cancelled & no-show"],
  ["rooms", "Room plan"],
];
const STATUS_LABEL: Record<string, string> = { confirmed: "Expected", checked_in: "In house", checked_out: "Checked out", cancelled: "Cancelled", no_show: "No-show" };
const nights = (a: string, d: string) => Math.round((Date.parse(d) - Date.parse(a)) / 86_400_000);

export function FrontDesk() {
  const { current } = useStaff();
  const [desk, setDesk] = useState<Desk | null>(null);
  const [tab, setTab] = useState<Tab>("arrivals");
  const [open, setOpen] = useState<number | null>(null);
  const [creating, setCreating] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [busy, setBusy] = useState<number | null>(null);
  const versions = useRef(new Map<number, number>());
  const [flash, setFlash] = useState<Set<number>>(new Set());

  const load = useCallback(async () => {
    const d = await api<Desk>("/api/desk");
    const changed = new Set<number>();
    for (const r of d.reservations) {
      const before = versions.current.get(r.id);
      if (before !== undefined && before !== r.version) changed.add(r.id);
      if (before === undefined && versions.current.size > 0) changed.add(r.id);
      versions.current.set(r.id, r.version);
    }
    if (changed.size) {
      setFlash(changed);
      setTimeout(() => setFlash(new Set()), 2500);
    }
    setDesk(d);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);
  const live = useLive(() => void load());

  const say = (m: string) => {
    setToast(m);
    setTimeout(() => setToast(null), 3000);
  };

  const move = async (r: DeskReservation, to: string, label: string) => {
    if ((to === "cancelled" || to === "no_show") && !confirm(`${label} ${r.reference} (${r.guests[0]?.full_name})?`)) return;
    setBusy(r.id);
    try {
      await api(`/api/reservations/${r.id}/move`, { method: "POST", json: { to } });
      say(`${label}: room ${r.room}, ${r.guests[0]?.full_name}. Sent to Hestia.`);
    } catch (e) {
      say((e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const counts = useMemo(() => {
    const c = { arrivals: 0, in_house: 0, departures: 0, upcoming: 0, closed: 0, stayover: 0, turndown: 0, arrived: 0, left: 0 };
    for (const r of desk?.reservations ?? []) {
      c[r.list]++;
      if (r.front_office === "Stayover") c.stayover++;
      if (r.front_office === "Turndown") c.turndown++;
      if (r.list === "departures" && r.status === "checked_out") c.left++;
    }
    return c;
  }, [desk]);

  if (!desk) return <TopBar current="/front-desk" />;
  const rows = desk.reservations.filter((r) => r.list === tab).sort((a, b) => (a.room ?? "").localeCompare(b.room ?? ""));
  const selected = desk.reservations.find((r) => r.id === open) ?? null;

  return (
    <>
      <TopBar
        current="/front-desk"
        right={
          <>
            <span title={live ? "Updates arrive the moment they happen" : "Reconnecting…"}>
              <span className={`dot ${live ? "on" : "off"}`} /> {live ? "Live" : "Reconnecting"}
            </span>
            <span>
              {fmtDate(desk.clock.today)} {desk.clock.time}
            </span>
          </>
        }
      />
      <main className="page">
        <div className="row">
          <h1 className="grow">Front desk</h1>
          {!desk.hotel.connected &&
            (manages(current.role) ? (
              <a className="pill confirmed" href="/connection">
                Not connected to Hestia yet: changes wait in the outbox
              </a>
            ) : (
              <span className="pill confirmed">Not connected to Hestia yet: changes wait in the outbox</span>
            ))}
          <span className="muted small">
            Turndown from {desk.clock.turndownFrom} · check-out by {desk.clock.checkOutBy}
          </span>
          <button className="btn primary" onClick={() => setCreating(true)}>
            + New booking
          </button>
        </div>

        <div className="stats">
          <button className="card stat" aria-pressed={tab === "arrivals"} onClick={() => setTab("arrivals")}>
            <b>{counts.arrivals}</b> Arrivals to come
          </button>
          <button className="card stat" aria-pressed={tab === "in_house"} onClick={() => setTab("in_house")}>
            <b>{counts.in_house}</b> In house <span className="muted small">· {counts.stayover} stayover · {counts.turndown} turndown</span>
          </button>
          <button className="card stat" aria-pressed={tab === "departures"} onClick={() => setTab("departures")}>
            <b>{counts.departures - counts.left}</b> Departures to go <span className="muted small">· {counts.left} left</span>
          </button>
          <button className="card stat" aria-pressed={tab === "upcoming"} onClick={() => setTab("upcoming")}>
            <b>{counts.upcoming}</b> Upcoming (30 days)
          </button>
          <button className="card stat" aria-pressed={tab === "rooms"} onClick={() => setTab("rooms")}>
            <b>
              {new Set(desk.reservations.filter((r) => r.status === "checked_in").map((r) => r.room)).size}/{desk.rooms.length}
            </b>{" "}
            Rooms occupied
          </button>
        </div>

        <section className="card">
          <div className="tabs" role="tablist">
            {TABS.map(([id, label]) => (
              <button key={id} role="tab" aria-selected={tab === id} onClick={() => setTab(id)}>
                {label}
                {id !== "rooms" ? ` (${counts[id]})` : ""}
              </button>
            ))}
          </div>

          {tab === "rooms" ? (
            <RoomPlan desk={desk} onOpen={setOpen} />
          ) : rows.length === 0 ? (
            <div className="empty">Nothing here.</div>
          ) : (
            <table className="list">
              <thead>
                <tr>
                  <th>Room</th>
                  <th>Guest</th>
                  <th>Stay</th>
                  <th>ETA / ETD</th>
                  <th>Status</th>
                  <th>Housekeeping</th>
                  <th>In Hestia</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id} className={flash.has(r.id) ? "flash" : undefined}>
                    <td>
                      <b>{r.room ?? "—"}</b>
                      <div className="muted small">{desk.types.find((t) => t.code === r.type_code)?.name}</div>
                    </td>
                    <td>
                      <button className="btn sm" style={{ border: 0, padding: 0, background: "none", fontWeight: 600 }} onClick={() => setOpen(r.id)}>
                        {r.guests[0]?.full_name ?? "—"}
                      </button>
                      {r.guests.length > 1 && <span className="muted small"> +{r.guests.length - 1}</span>}
                      <div className="muted small">
                        {r.reference} · {sourceLabel(r.channel)} · {r.adults}A{r.kids ? ` ${r.kids}C` : ""}
                      </div>
                    </td>
                    <td>
                      {fmtDate(r.arrival)} → {fmtDate(r.departure)}
                      <div className="muted small">{nights(r.arrival, r.departure)} nights</div>
                    </td>
                    <td>
                      {r.eta ?? "—"} / {r.etd ?? "—"}
                    </td>
                    <td>
                      <span className={`pill ${r.status}`}>{STATUS_LABEL[r.status]}</span>
                    </td>
                    <td>{r.front_office ? <span className={`pill ${r.front_office}`}>{r.front_office}</span> : <span className="muted">—</span>}</td>
                    <td>
                      <Sent d={r.delivery} />
                    </td>
                    <td style={{ textAlign: "right" }}>
                      <div className="row" style={{ justifyContent: "flex-end", flexWrap: "nowrap" }}>
                        {r.status === "confirmed" && r.arrival <= desk.clock.today && (
                          <button className="btn go sm" disabled={busy === r.id} onClick={() => move(r, "checked_in", "Checked in")}>
                            Check in
                          </button>
                        )}
                        {r.status === "checked_in" && (
                          <button className="btn sm" disabled={busy === r.id} onClick={() => move(r, "checked_out", "Checked out")}>
                            Check out{r.departure > desk.clock.today ? " early" : ""}
                          </button>
                        )}
                        <button className="btn sm" onClick={() => setOpen(r.id)}>
                          Open
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>
      </main>

      {selected && <ReservationDrawer desk={desk} reservation={selected} onClose={() => setOpen(null)} onMove={move} say={say} />}
      {creating && (
        <NewBooking
          desk={desk}
          onClose={() => setCreating(false)}
          onDone={(ref) => {
            setCreating(false);
            say(`Booked ${ref}. Sent to Hestia.`);
          }}
        />
      )}
      {toast && <div className="toast" role="status">{toast}</div>}
    </>
  );
}

export function Sent({ d }: { d: DeskReservation["delivery"] }) {
  if (!d) return <span className="muted small">—</span>;
  if (d.state === "delivered") return <span className="sent delivered" title={`Delivered ${fmtStamp(d.delivered_at)}`}>✓ Sent {fmtStamp(d.delivered_at)}</span>;
  if (d.state === "failed") return <span className="sent failed" title={d.last_error ?? ""}>✕ Failed</span>;
  if (d.state === "superseded") return <span className="sent delivered">✓</span>;
  return (
    <span className="sent pending" title={d.last_error ?? "Sending"}>
      ⏳ {d.attempts > 0 ? `Retrying (${d.attempts})` : d.last_error ? "Waiting" : "Sending"}
    </span>
  );
}

function RoomPlan({ desk, onOpen }: { desk: Desk; onOpen: (id: number) => void }) {
  const today = desk.clock.today;
  return (
    <div className="rooms">
      {desk.rooms.map((room) => {
        const stays = desk.reservations.filter((r) => r.room === room.number && r.list !== "closed" && r.list !== "upcoming" && r.arrival <= today && r.departure >= today);
        const lead = stays.find((s) => s.status === "checked_in") ?? stays.find((s) => s.arrival === today) ?? stays[0];
        const both = stays.some((s) => s.arrival === today) && stays.some((s) => s.departure === today);
        if (!lead)
          return (
            <div key={room.number} className="room free">
              <b>{room.number}</b>
              <span className="small">{room.type_name}</span>
              <span className="small">Vacant</span>
            </div>
          );
        return (
          <button key={room.number} className="room" onClick={() => onOpen(lead.id)}>
            <b>{room.number}</b>
            <span className="small muted">{room.type_name}</span>
            <span className="small">{lead.guests[0]?.full_name}</span>
            <span className="row" style={{ gap: 4 }}>
              {both ? (
                <>
                  <span className="pill Arrival">Arrival</span>
                  <span className="pill Departure">Departure</span>
                </>
              ) : lead.front_office ? (
                <span className={`pill ${lead.front_office}`}>{lead.front_office}</span>
              ) : null}
              <span className={`pill ${lead.status}`}>{lead.status === "checked_in" ? "In" : lead.status === "checked_out" ? "Out" : "Due"}</span>
            </span>
          </button>
        );
      })}
    </div>
  );
}
