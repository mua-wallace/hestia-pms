"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api, fmtDate, fmtStamp, useLive } from "./live";
import { ReservationDrawer, type DeskReservation } from "./ReservationDrawer";
import { NewBooking } from "./NewBooking";
import { deskList } from "@/lib/status";
import { HK_LABEL, roomReady, sourceLabel, type Housekeeping } from "./money";
import { GuestSearch } from "./GuestSearch";
import { manages, useStaff } from "./StaffContext";
import { PageHeader, PageLoading } from "./PageHeader";

export type Desk = {
  clock: { today: string; time: string; turndownFrom: string; checkOutBy: string };
  hotel: { name: string; time_zone: string; currency: string; connected: boolean };
  rooms: {
    number: string;
    type_code: string;
    type_name: string;
    floor: string | null;
    max_guests: number;
    housekeeping: Housekeeping;
    out_of_order: boolean;
    ooo_reason: string | null;
    status_at: string | null;
    status_by: string | null;
  }[];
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
  // A stay outside the desk's dates (found by searching).
  const [extra, setExtra] = useState<DeskReservation | null>(null);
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
  const fetchExtra = useCallback(async (id: number) => {
    const d = await api<{ reservation: Omit<DeskReservation, "list" | "delivery">; }>(`/api/reservations/${id}`);
    const today = (desk?.clock.today ?? new Date().toISOString().slice(0, 10));
    setExtra({ ...d.reservation, list: deskList(d.reservation, today), delivery: null } as DeskReservation);
  }, [desk?.clock.today]);
  const live = useLive((e) => {
    void load();
    if (extra && e.kind === "reservation" && e.id === extra.id) void fetchExtra(extra.id);
  });
  const openAny = async (id: number) => {
    if (!desk?.reservations.some((r) => r.id === id)) await fetchExtra(id).catch((e) => say((e as Error).message));
    setOpen(id);
  };
  const assign = async () => {
    try {
      const { moves } = await api<{ moves: { reference: string; from: string; to: string }[] }>("/api/assign-arrivals", { method: "POST" });
      say(moves.length ? moves.map((m) => `${m.reference}: ${m.from} → ${m.to}`).join(" · ") : "Every arrival already has the best free room.");
    } catch (e) {
      say((e as Error).message);
    }
  };
  const setRoomStatus = async (room: Desk["rooms"][number], value: string) => {
    let patch: Record<string, unknown>;
    if (value === "OOO") {
      const reason = prompt(`Why is room ${room.number} out of order?`);
      if (!reason?.trim()) return;
      patch = { out_of_order: true, reason: reason.trim() };
    } else patch = { housekeeping: value, out_of_order: false };
    try {
      await api(`/api/rooms/${encodeURIComponent(room.number)}`, { method: "PATCH", json: patch });
      void load();
    } catch (e) {
      say((e as Error).message);
    }
  };

  const say = (m: string) => {
    setToast(m);
    setTimeout(() => setToast(null), 3000);
  };

  const move = async (r: DeskReservation, to: string, label: string) => {
    if ((to === "cancelled" || to === "no_show") && !confirm(`${label} ${r.reference} (${r.guests[0]?.full_name})?`)) return;
    const room = desk?.rooms.find((x) => x.number === r.room);
    if (to === "checked_in" && room && !roomReady(room)) {
      const state = room.out_of_order ? `out of order (${room.ooo_reason})` : HK_LABEL[room.housekeeping].toLowerCase();
      if (!confirm(`Room ${room.number} is ${state}. Check ${r.guests[0]?.full_name} in anyway?`)) return;
    }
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

  if (!desk) return <PageLoading />;
  const rows = desk.reservations.filter((r) => r.list === tab).sort((a, b) => (a.room ?? "").localeCompare(b.room ?? ""));
  const selected = desk.reservations.find((r) => r.id === open) ?? (extra?.id === open ? extra : null);
  const roomOf = (n: string | null) => desk.rooms.find((x) => x.number === n);
  const waiting = desk.reservations.filter((r) => r.list === "arrivals" && r.status === "confirmed" && r.arrival === desk.clock.today).length;

  return (
    <>
      <main className="page">
        <PageHeader
          title="Front desk"
          description={
            <span className="row" style={{ gap: 8 }}>
              <span className="live-chip" title={live ? "Updates arrive the moment they happen" : "Reconnecting…"}>
                <span className={`dot ${live ? "on" : "off"}`} /> {live ? "Live" : "Reconnecting"} · {fmtDate(desk.clock.today)} {desk.clock.time}
              </span>
              <span>
                Turndown from {desk.clock.turndownFrom} · check-out by {desk.clock.checkOutBy}
              </span>
            </span>
          }
          actions={
            <>
              <div style={{ width: 320, maxWidth: "100%" }}>
                <GuestSearch onPick={(id) => void openAny(id)} />
              </div>
              <button className="btn primary" onClick={() => setCreating(true)}>
                + New booking
              </button>
            </>
          }
        />
        {!desk.hotel.connected && (
          <div className="warn row">
            <span className="grow">Not connected to Hestia yet: changes wait in the outbox and go once it is connected.</span>
            {manages(current.role) && (
              <a className="btn sm" href="/hestia">
                Connect Hestia
              </a>
            )}
          </div>
        )}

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

          {tab === "arrivals" && waiting > 0 && (
            <div className="row" style={{ padding: "10px 12px", borderBottom: "1px solid var(--line)" }}>
              <span className="muted small grow">Rooms are given out best first: Inspected, then Cleaned. Out of order rooms are skipped.</span>
              <button className="btn sm" onClick={assign}>
                Assign best rooms
              </button>
            </div>
          )}
          {tab === "rooms" ? (
            <RoomPlan desk={desk} onOpen={setOpen} onStatus={setRoomStatus} />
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
                      <b>{r.room ?? "—"}</b> {(r.status === "confirmed" || r.status === "checked_in") && <HkPill room={roomOf(r.room)} />}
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

      {selected && <ReservationDrawer desk={desk} reservation={selected} onClose={() => setOpen(null)} onMove={move} onOpen={(id) => void openAny(id)} say={say} />}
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

export function HkPill({ room }: { room?: Desk["rooms"][number] }) {
  if (!room) return null;
  if (room.out_of_order) return <span className="pill hk OOO" title={room.ooo_reason ?? ""}>Out of order</span>;
  return (
    <span className={`pill hk ${room.housekeeping}`} title={room.status_by ? `${room.status_by}, ${new Date(room.status_at ?? "").toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}` : undefined}>
      {HK_LABEL[room.housekeeping]}
    </span>
  );
}

function RoomPlan({ desk, onOpen, onStatus }: { desk: Desk; onOpen: (id: number) => void; onStatus: (room: Desk["rooms"][number], value: string) => void }) {
  const today = desk.clock.today;
  return (
    <div className="rooms">
      {desk.rooms.map((room) => {
        const stays = desk.reservations.filter((r) => r.room === room.number && r.list !== "closed" && r.list !== "upcoming" && r.arrival <= today && r.departure >= today);
        const lead = stays.find((s) => s.status === "checked_in") ?? stays.find((s) => s.arrival === today) ?? stays[0];
        const both = stays.some((s) => s.arrival === today) && stays.some((s) => s.departure === today);
        return (
          <div key={room.number} className={`room${lead ? "" : " free"}${room.out_of_order ? " ooo" : ""}`}>
            <div className="row" style={{ justifyContent: "space-between", flexWrap: "nowrap" }}>
              <b>{room.number}</b>
              <HkPill room={room} />
            </div>
            <span className="small muted">{room.type_name}</span>
            {lead ? (
              <button className="room-guest" onClick={() => onOpen(lead.id)}>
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
            ) : (
              <span className="small">{room.out_of_order ? `Out of order: ${room.ooo_reason}` : "Vacant"}</span>
            )}
            <select className="input hk-select" value={room.out_of_order ? "OOO" : room.housekeeping} onChange={(e) => onStatus(room, e.target.value)} aria-label={`Room ${room.number} status`}>
              {(Object.keys(HK_LABEL) as Housekeeping[]).map((k) => (
                <option key={k} value={k}>
                  {HK_LABEL[k]}
                </option>
              ))}
              <option value="OOO">Out of order…</option>
            </select>
          </div>
        );
      })}
    </div>
  );
}
