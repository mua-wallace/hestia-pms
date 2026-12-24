"use client";
import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import { api } from "./live";
import { PageHeader, PageLoading } from "./PageHeader";

/*
 * Rooms, the way Hestia's back office sets them up: room types, then floors,
 * then rooms one at a time or in ranges (101–120). Same names, same order.
 */

type Photo = { path: string; url: string };
type RoomType = { code: string; name: string; max_guests: number; base_price: number | null; rooms: number; stays: boolean; photos: Photo[] };
type Floor = { name: string; rooms: number };
type Room = { number: string; type_code: string; floor: string | null; out_of_order: boolean; stays: boolean };
type Setup = { types: RoomType[]; floors: Floor[]; rooms: Room[]; channex: boolean; hestia: boolean };
type Tab = "rooms" | "floors" | "types";
type Msg = { ok: boolean; text: string } | null;

const NUMBER_HELP = "Letters, digits and dashes, up to 10. For example 101 or A12.";
const CODE_HELP = "Letters, digits and dashes, up to 10. For example DBL or ST2K.";

export function RoomSetup() {
  const [s, setS] = useState<Setup | null>(null);
  const [tab, setTab] = useState<Tab>("rooms");
  const [msg, setMsg] = useState<Msg>(null);
  const [drawer, setDrawer] = useState<null | "range" | "room" | { type: RoomType | null }>(null);
  const [floorFilter, setFloorFilter] = useState("");
  const [typeFilter, setTypeFilter] = useState("");
  const [picked, setPicked] = useState<Set<string>>(new Set());

  useEffect(() => {
    api<Setup>("/api/room-setup").then(setS, (e) => setMsg({ ok: false, text: (e as Error).message }));
  }, []);

  /** Runs an action; the answer is the page's data again (and the action's result). */
  const act: Act = async (action, extra, done, onError) => {
    if (!onError) setMsg(null);
    try {
      const x = await api<Setup & { result: never }>("/api/room-setup", { method: "POST", json: { action, ...extra } });
      setS(x);
      if (done) setMsg({ ok: true, text: done(x.result) });
      return true;
    } catch (e) {
      // In a drawer the message shows there; on the page, above the tabs.
      if (onError) onError((e as Error).message);
      else setMsg({ ok: false, text: (e as Error).message });
      return false;
    }
  };

  if (!s) return <PageLoading />;

  const steps: { tab: Tab; n: number; title: string; count: string; done: boolean }[] = [
    { tab: "types", n: 1, title: "Room types", count: plural(s.types.length, "type"), done: s.types.length > 0 },
    { tab: "floors", n: 2, title: "Floors", count: plural(s.floors.length, "floor"), done: s.floors.length > 0 },
    { tab: "rooms", n: 3, title: "Rooms", count: plural(s.rooms.length, "room"), done: s.rooms.length > 0 },
  ];
  const allDone = steps.every((x) => x.done);

  return (
    <>
      <main className="page rs">
        <PageHeader
          title="Rooms"
          description="Room types, floors and rooms: what the room plan, the rates and the channels are built on."
          actions={
            s.hestia && (
              <Link href="/hestia" className="btn">
                Copy rooms from Hestia
              </Link>
            )
          }
        />

        {!allDone && (
          <ol className="rs-steps" aria-label="Set up your rooms">
            {steps.map((x) => (
              <li key={x.tab}>
                <button type="button" className={`rs-step${x.done ? " done" : ""}${tab === x.tab ? " here" : ""}`} onClick={() => setTab(x.tab)}>
                  <span className="rs-step-n" aria-hidden>
                    {x.done ? "✓" : x.n}
                  </span>
                  <span>
                    <b>{x.title}</b>
                    <span className="muted small">{x.done ? x.count : x.tab === "types" ? "Each room has a type" : x.tab === "floors" ? "Group rooms by floor" : "One at a time, or a range"}</span>
                  </span>
                </button>
              </li>
            ))}
          </ol>
        )}

        {s.channex && (
          <div className="rs-note">
            This hotel is on Channex. After adding or removing rooms, press <b>Update room types in Channex</b> on <Link href="/channels">Channels</Link> so the room counts match.
          </div>
        )}
        <div aria-live="polite">{msg && <div className={msg.ok ? "ok" : "error"}>{msg.text}</div>}</div>

        <div className="card">
          <div className="tabs" role="tablist" aria-label="Room setup">
            {(
              [
                ["rooms", `Rooms · ${s.rooms.length}`],
                ["floors", `Floors · ${s.floors.length}`],
                ["types", `Room types · ${s.types.length}`],
              ] as [Tab, string][]
            ).map(([k, label]) => (
              <button key={k} type="button" role="tab" aria-selected={tab === k} onClick={() => setTab(k)}>
                {label}
              </button>
            ))}
          </div>

          {tab === "rooms" && (
            <RoomsTab
              s={s}
              floorFilter={floorFilter}
              typeFilter={typeFilter}
              setFloorFilter={setFloorFilter}
              setTypeFilter={setTypeFilter}
              picked={picked}
              setPicked={setPicked}
              onRange={() => setDrawer("range")}
              onRoom={() => setDrawer("room")}
              act={act}
            />
          )}
          {tab === "floors" && (
            <FloorsTab
              s={s}
              act={act}
              onShowRooms={(name) => {
                setFloorFilter(name);
                setTypeFilter("");
                setTab("rooms");
              }}
            />
          )}
          {tab === "types" && <TypesTab s={s} act={act} onEdit={(type) => setDrawer({ type })} />}
        </div>
      </main>

      {drawer === "range" && <RangeDrawer s={s} act={act} onData={setS} onClose={() => setDrawer(null)} />}
      {drawer === "room" && <RoomDrawer s={s} act={act} onData={setS} onClose={() => setDrawer(null)} />}
      {drawer && typeof drawer === "object" && (
        <TypeDrawer
          type={drawer.type}
          act={act}
          onClose={() => setDrawer(null)}
          onPhotos={(code, photos) => setS((x) => x && { ...x, types: x.types.map((t) => (t.code === code ? { ...t, photos } : t)) })}
        />
      )}
    </>
  );
}

type Act = <T>(action: string, extra: Record<string, unknown>, done?: (result: T) => string, onError?: (message: string) => void) => Promise<boolean>;

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
const numSort = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true });

// ---------------------------------------------------------------------------
// Rooms

function RoomsTab(props: {
  s: Setup;
  floorFilter: string;
  typeFilter: string;
  setFloorFilter: (v: string) => void;
  setTypeFilter: (v: string) => void;
  picked: Set<string>;
  setPicked: (v: Set<string>) => void;
  onRange: () => void;
  onRoom: () => void;
  act: Act;
}) {
  const { s, picked, setPicked, act } = props;
  const [bulkType, setBulkType] = useState("");
  const [bulkFloor, setBulkFloor] = useState("");
  const needType = s.types.length === 0;
  const needFloor = s.floors.length === 0;
  const blocked = needType ? "Add a room type first." : needFloor ? "Add a floor first." : null;
  const typeName = (code: string) => s.types.find((t) => t.code === code)?.name ?? code;

  const shown = s.rooms.filter((r) => (!props.floorFilter || r.floor === props.floorFilter) && (!props.typeFilter || r.type_code === props.typeFilter));
  const groups = [
    ...s.floors.map((f) => ({ name: f.name, rooms: shown.filter((r) => r.floor === f.name).sort((a, b) => numSort(a.number, b.number)) })),
    { name: "", rooms: shown.filter((r) => !r.floor).sort((a, b) => numSort(a.number, b.number)) },
  ].filter((g) => g.rooms.length > 0);

  const toggle = (n: string) => {
    const next = new Set(picked);
    if (next.has(n)) next.delete(n);
    else next.add(n);
    setPicked(next);
  };
  const toggleAll = (numbers: string[]) => {
    const next = new Set(picked);
    const all = numbers.every((n) => next.has(n));
    for (const n of numbers) if (all) next.delete(n);
    else next.add(n);
    setPicked(next);
  };
  const chosen = [...picked].filter((n) => s.rooms.some((r) => r.number === n));

  return (
    <div className="pad" style={{ display: "grid", gap: 14 }}>
      <div className="row">
        <select className="input" style={{ width: "auto" }} value={props.floorFilter} onChange={(e) => props.setFloorFilter(e.target.value)} aria-label="Floor">
          <option value="">All floors</option>
          {s.floors.map((f) => (
            <option key={f.name} value={f.name}>
              {f.name}
            </option>
          ))}
        </select>
        <select className="input" style={{ width: "auto" }} value={props.typeFilter} onChange={(e) => props.setTypeFilter(e.target.value)} aria-label="Room type">
          <option value="">All types</option>
          {s.types.map((t) => (
            <option key={t.code} value={t.code}>
              {t.name}
            </option>
          ))}
        </select>
        <span className="grow" />
        {blocked && <span className="muted small">{blocked}</span>}
        <button className="btn" disabled={!!blocked} onClick={props.onRoom}>
          Add room
        </button>
        <button className="btn primary" disabled={!!blocked} onClick={props.onRange}>
          Add a range
        </button>
      </div>

      {s.rooms.length === 0 ? (
        <div className="empty">
          <b style={{ display: "block", color: "var(--ink)", fontSize: 15, marginBottom: 4 }}>No rooms yet</b>
          {blocked ?? "Add rooms one at a time, or a whole floor at once with a range."}
        </div>
      ) : groups.length === 0 ? (
        <div className="empty">No rooms match these filters.</div>
      ) : (
        groups.map((g) => (
          <section key={g.name || "none"} className="rs-floor">
            <header>
              <h3>
                {g.name || "No floor"} <span className="muted">· {plural(g.rooms.length, "room")}</span>
              </h3>
              <button type="button" className="btn sm" onClick={() => toggleAll(g.rooms.map((r) => r.number))}>
                {g.rooms.every((r) => picked.has(r.number)) ? "Clear" : "Select all"}
              </button>
            </header>
            <div className="rs-chips">
              {g.rooms.map((r) => (
                <button
                  key={r.number}
                  type="button"
                  className={`rs-chip${picked.has(r.number) ? " on" : ""}${r.out_of_order ? " ooo" : ""}`}
                  aria-pressed={picked.has(r.number)}
                  onClick={() => toggle(r.number)}
                  title={`${r.number} · ${typeName(r.type_code)}${r.out_of_order ? " · out of order" : ""}`}
                >
                  <b>{r.number}</b>
                  <span>{r.type_code}</span>
                </button>
              ))}
            </div>
          </section>
        ))
      )}

      {chosen.length > 0 && (
        <div className="rs-bulk" role="region" aria-label="Change selected rooms">
          <b>{plural(chosen.length, "room")} selected</b>
          <select className="input" value={bulkType} onChange={(e) => setBulkType(e.target.value)} aria-label="New type">
            <option value="">Change type…</option>
            {s.types.map((t) => (
              <option key={t.code} value={t.code}>
                {t.name} ({t.code})
              </option>
            ))}
          </select>
          <select className="input" value={bulkFloor} onChange={(e) => setBulkFloor(e.target.value)} aria-label="New floor">
            <option value="">Change floor…</option>
            {s.floors.map((f) => (
              <option key={f.name} value={f.name}>
                {f.name}
              </option>
            ))}
          </select>
          <button
            className="btn primary"
            disabled={!bulkType && !bulkFloor}
            onClick={async () => {
              if (await act<number>("update_rooms", { numbers: chosen, type_code: bulkType, floor: bulkFloor }, (n) => `Updated ${plural(n, "room")}.`)) {
                setBulkType("");
                setBulkFloor("");
                setPicked(new Set());
              }
            }}
          >
            Apply
          </button>
          <button
            className="btn danger"
            onClick={async () => {
              if (!confirm(`Delete ${plural(chosen.length, "room")}? Rooms that have had stays can't be deleted. This can't be undone.`)) return;
              if (await act<number>("delete_rooms", { numbers: chosen }, (n) => `Deleted ${plural(n, "room")}.`)) setPicked(new Set());
            }}
          >
            Delete
          </button>
          <button className="btn" onClick={() => setPicked(new Set())}>
            Clear
          </button>
        </div>
      )}
    </div>
  );
}

/** The numbers a range makes, like the back office's preview. */
function rangeNumbers(from: number, to: number, prefix: string, suffix: string): string[] {
  if (!Number.isInteger(from) || !Number.isInteger(to) || from < 0 || to < from || to - from >= 500) return [];
  return Array.from({ length: to - from + 1 }, (_, i) => `${prefix}${from + i}${suffix}`.toUpperCase());
}

function FloorPicker({ s, value, onChange, onNew }: { s: Setup; value: string; onChange: (v: string) => void; onNew: (name: string) => Promise<boolean> }) {
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState("");
  if (adding)
    return (
      <div className="row" style={{ flexWrap: "nowrap" }}>
        <input className="input" autoFocus placeholder="e.g. 1st floor" value={name} onChange={(e) => setName(e.target.value)} maxLength={40} />
        <button
          type="button"
          className="btn primary"
          onClick={async () => {
            if (await onNew(name)) {
              onChange(name.trim().replace(/\s+/g, " "));
              setAdding(false);
              setName("");
            }
          }}
        >
          Add floor
        </button>
        <button type="button" className="btn" onClick={() => setAdding(false)}>
          Cancel
        </button>
      </div>
    );
  return (
    <select className="input" value={value} onChange={(e) => (e.target.value === "__new" ? setAdding(true) : onChange(e.target.value))} required>
      <option value="">Choose a floor</option>
      {s.floors.map((f) => (
        <option key={f.name} value={f.name}>
          {f.name}
        </option>
      ))}
      <option value="__new">+ New floor…</option>
    </select>
  );
}

function TypePicker({ s, value, onChange }: { s: Setup; value: string; onChange: (v: string) => void }) {
  return (
    <select className="input" value={value} onChange={(e) => onChange(e.target.value)} required>
      <option value="">Choose a type</option>
      {s.types.map((t) => (
        <option key={t.code} value={t.code}>
          {t.name} ({t.code})
        </option>
      ))}
    </select>
  );
}

function Drawer({ title, intro, onClose, children }: { title: string; intro?: string; onClose: () => void; children: React.ReactNode }) {
  useEffect(() => {
    const esc = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [onClose]);
  return (
    <div className="overlay" onClick={onClose}>
      <aside className="drawer" role="dialog" aria-modal="true" aria-label={title} onClick={(e) => e.stopPropagation()}>
        <div className="row" style={{ alignItems: "flex-start" }}>
          <div className="grow">
            <h2 style={{ margin: 0 }}>{title}</h2>
            {intro && (
              <p className="muted" style={{ margin: "6px 0 0" }}>
                {intro}
              </p>
            )}
          </div>
          <button className="btn" onClick={onClose} aria-label="Close">
            ✕
          </button>
        </div>
        {children}
      </aside>
    </div>
  );
}

function RangeDrawer({ s, act, onData, onClose }: { s: Setup; act: Act; onData: (x: Setup) => void; onClose: () => void }) {
  const [r, setR] = useState({ from: "101", to: "110", prefix: "", suffix: "", floor: s.floors[0]?.name ?? "", type_code: s.types[0]?.code ?? "" });
  const [err, setErr] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const numbers = useMemo(() => rangeNumbers(Number(r.from), Number(r.to), r.prefix.trim(), r.suffix.trim()), [r]);
  const existing = new Set(s.rooms.map((x) => x.number));
  const fresh = numbers.filter((n) => !existing.has(n));
  const preview = numbers.length <= 10 ? numbers.join(", ") : `${numbers.slice(0, 6).join(", ")} … ${numbers.slice(-2).join(", ")}`;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr(null);
    setDone(null);
    try {
      const x = await api<Setup & { result: { created: number; skipped: string[] } }>("/api/room-setup", {
        method: "POST",
        json: { action: "add_range", range: { from: Number(r.from), to: Number(r.to), prefix: r.prefix, suffix: r.suffix, floor: r.floor, type_code: r.type_code } },
      });
      onData(x);
      const { created, skipped } = x.result;
      setDone(`Created ${plural(created, "room")}.${skipped.length ? ` Skipped ${skipped.length} that already exist: ${skipped.slice(0, 12).join(", ")}${skipped.length > 12 ? "…" : ""}.` : ""}`);
    } catch (e2) {
      setErr((e2 as Error).message);
    }
  };

  return (
    <Drawer title="Add a range of rooms" intro="Create many rooms on one floor, of one type. Numbers that already exist are skipped." onClose={onClose}>
      <form onSubmit={submit} style={{ display: "grid", gap: 14 }}>
        <div className="grid2">
          <label className="field">
            From
            <input className="input" inputMode="numeric" required value={r.from} onChange={(e) => setR({ ...r, from: e.target.value.replace(/\D/g, "") })} />
          </label>
          <label className="field">
            To
            <input className="input" inputMode="numeric" required value={r.to} onChange={(e) => setR({ ...r, to: e.target.value.replace(/\D/g, "") })} />
          </label>
          <label className="field">
            Prefix <span className="muted small">(optional)</span>
            <input className="input" placeholder="e.g. A" maxLength={6} value={r.prefix} onChange={(e) => setR({ ...r, prefix: e.target.value.replace(/[^a-zA-Z0-9-]/g, "") })} />
          </label>
          <label className="field">
            Suffix <span className="muted small">(optional)</span>
            <input className="input" placeholder="e.g. B" maxLength={6} value={r.suffix} onChange={(e) => setR({ ...r, suffix: e.target.value.replace(/[^a-zA-Z0-9-]/g, "") })} />
          </label>
        </div>
        <label className="field">
          Floor
          <FloorPicker s={s} value={r.floor} onChange={(floor) => setR((x) => ({ ...x, floor }))} onNew={(name) => act("add_floor", { name }, undefined, setErr)} />
        </label>
        <label className="field">
          Type
          <TypePicker s={s} value={r.type_code} onChange={(type_code) => setR({ ...r, type_code })} />
          <span className="muted small" style={{ fontWeight: 400 }}>
            Prices and minimum stays come from the type (Rates).
          </span>
        </label>
        <div className="rs-preview">
          {numbers.length === 0 ? (
            <span className="muted">Give whole numbers, with To at least From (at most 500).</span>
          ) : (
            <>
              <b>
                Creates {plural(fresh.length, "room")}
                {fresh.length < numbers.length ? ` (${numbers.length - fresh.length} already exist)` : ""}
              </b>
              <span className="mono">{preview}</span>
            </>
          )}
        </div>
        {err && <div className="error">{err}</div>}
        {done && <div className="ok">{done}</div>}
        <div className="row">
          <button className="btn primary" disabled={fresh.length === 0 || !r.floor || !r.type_code}>
            Create {plural(fresh.length, "room")}
          </button>
          <button type="button" className="btn" onClick={onClose}>
            {done ? "Done" : "Cancel"}
          </button>
        </div>
      </form>
    </Drawer>
  );
}

function RoomDrawer({ s, act, onData, onClose }: { s: Setup; act: Act; onData: (x: Setup) => void; onClose: () => void }) {
  const [r, setR] = useState({ number: "", floor: s.floors[0]?.name ?? "", type_code: s.types[0]?.code ?? "" });
  const [err, setErr] = useState<string | null>(null);
  const [added, setAdded] = useState<string[]>([]);

  const save = async (again: boolean) => {
    setErr(null);
    try {
      onData(await api<Setup>("/api/room-setup", { method: "POST", json: { action: "add_room", room: r } }));
      if (again) {
        setAdded([...added, r.number.toUpperCase()]);
        const n = r.number.match(/^(.*?)(\d+)$/);
        setR({ ...r, number: n ? `${n[1]}${String(Number(n[2]) + 1).padStart(n[2].length, "0")}` : "" });
      } else onClose();
    } catch (e) {
      setErr((e as Error).message);
    }
  };

  return (
    <Drawer title="Add room" intro="A new room appears on the room plan at once." onClose={onClose}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void save(false);
        }}
        style={{ display: "grid", gap: 14 }}
      >
        <label className="field">
          Room number
          <input className="input" required autoFocus maxLength={10} value={r.number} onChange={(e) => setR({ ...r, number: e.target.value.replace(/[^a-zA-Z0-9-]/g, "") })} />
          <span className="muted small" style={{ fontWeight: 400 }}>
            {NUMBER_HELP}
          </span>
        </label>
        <label className="field">
          Floor
          <FloorPicker s={s} value={r.floor} onChange={(floor) => setR((x) => ({ ...x, floor }))} onNew={(name) => act("add_floor", { name }, undefined, setErr)} />
        </label>
        <label className="field">
          Type
          <TypePicker s={s} value={r.type_code} onChange={(type_code) => setR({ ...r, type_code })} />
        </label>
        {err && <div className="error">{err}</div>}
        {added.length > 0 && <div className="ok">Added {added.join(", ")}.</div>}
        <div className="row">
          <button className="btn primary" disabled={!r.number || !r.floor || !r.type_code}>
            Save room
          </button>
          <button type="button" className="btn" disabled={!r.number || !r.floor || !r.type_code} onClick={() => save(true)}>
            Save and add another
          </button>
        </div>
      </form>
    </Drawer>
  );
}

// ---------------------------------------------------------------------------
// Floors

function FloorsTab({ s, act, onShowRooms }: { s: Setup; act: Act; onShowRooms: (name: string) => void }) {
  const [name, setName] = useState("");
  const [editing, setEditing] = useState<{ from: string; to: string } | null>(null);

  const move = (i: number, by: number) => {
    const names = s.floors.map((f) => f.name);
    const j = i + by;
    if (j < 0 || j >= names.length) return;
    [names[i], names[j]] = [names[j], names[i]];
    void act("reorder_floors", { names });
  };

  return (
    <div className="pad" style={{ display: "grid", gap: 12 }}>
      <p className="muted" style={{ margin: 0 }}>
        The order here is the order floors appear on this page and in lists.
      </p>
      {s.floors.length === 0 ? (
        <div className="empty">
          <b style={{ display: "block", color: "var(--ink)", fontSize: 15, marginBottom: 4 }}>No floors yet</b>
          Add the hotel&apos;s floors to group rooms on the room plan and in lists.
        </div>
      ) : (
        <ul className="rs-floors">
          {s.floors.map((f, i) => (
            <li key={f.name}>
              <span className="rs-order">
                <button type="button" className="btn sm" disabled={i === 0} onClick={() => move(i, -1)} aria-label={`Move ${f.name} up`}>
                  ↑
                </button>
                <button type="button" className="btn sm" disabled={i === s.floors.length - 1} onClick={() => move(i, 1)} aria-label={`Move ${f.name} down`}>
                  ↓
                </button>
              </span>
              {editing?.from === f.name ? (
                <form
                  className="row grow"
                  style={{ flexWrap: "nowrap" }}
                  onSubmit={async (e) => {
                    e.preventDefault();
                    if (await act("rename_floor", { from: f.name, to: editing.to })) setEditing(null);
                  }}
                >
                  <input className="input" autoFocus maxLength={40} value={editing.to} onChange={(e) => setEditing({ ...editing, to: e.target.value })} aria-label={`Rename ${f.name}`} />
                  <button className="btn primary">Save</button>
                  <button type="button" className="btn" onClick={() => setEditing(null)}>
                    Cancel
                  </button>
                </form>
              ) : (
                <>
                  <b className="grow">{f.name}</b>
                  <button type="button" className="btn sm" onClick={() => onShowRooms(f.name)}>
                    {plural(f.rooms, "room")}
                  </button>
                  <button type="button" className="btn sm" onClick={() => setEditing({ from: f.name, to: f.name })}>
                    Rename
                  </button>
                  <button
                    type="button"
                    className="btn sm danger"
                    disabled={f.rooms > 0}
                    title={f.rooms > 0 ? "Move its rooms first" : undefined}
                    onClick={() => confirm(`Delete ${f.name}? It has no rooms. This can't be undone.`) && act("delete_floor", { name: f.name }, () => `Deleted ${f.name}.`)}
                  >
                    Delete
                  </button>
                </>
              )}
            </li>
          ))}
        </ul>
      )}
      <form
        className="row"
        style={{ flexWrap: "nowrap" }}
        onSubmit={async (e) => {
          e.preventDefault();
          if (await act("add_floor", { name }, () => `Added ${name.trim()}.`)) setName("");
        }}
      >
        <input className="input" placeholder="New floor name, then Enter (e.g. 1st floor)" maxLength={40} value={name} onChange={(e) => setName(e.target.value)} aria-label="New floor name" />
        <button className="btn primary" disabled={!name.trim()}>
          Add floor
        </button>
      </form>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Room types

function TypesTab({ s, act, onEdit }: { s: Setup; act: Act; onEdit: (t: RoomType | null) => void }) {
  return (
    <div className="pad" style={{ display: "grid", gap: 12 }}>
      <div className="row">
        <p className="muted grow" style={{ margin: 0 }}>
          Each room has a type. Guests book a type; prices and minimum stays are set per type on <Link href="/rates">Rates</Link>, and each type is one room type in Channex.
        </p>
        <button className="btn primary" onClick={() => onEdit(null)}>
          Add room type
        </button>
      </div>
      {s.types.length === 0 ? (
        <div className="empty">
          <b style={{ display: "block", color: "var(--ink)", fontSize: 15, marginBottom: 4 }}>No room types yet</b>
          Add the hotel&apos;s first type.
        </div>
      ) : (
        <table className="list">
          <thead>
            <tr>
              <th style={{ width: 76 }}>Photo</th>
              <th>PMS code</th>
              <th>Name</th>
              <th>Most guests</th>
              <th>Rooms</th>
              <th>Base price</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {s.types.map((t) => (
              <tr key={t.code}>
                <td>
                  <button type="button" className="rs-thumb" onClick={() => onEdit(t)} title={t.photos.length ? `${plural(t.photos.length, "photo")}: edit` : "Add photos"}>
                    {t.photos[0] ? <img src={t.photos[0].url} alt="" loading="lazy" /> : <span>+ Photo</span>}
                    {t.photos.length > 1 && <em>{t.photos.length}</em>}
                  </button>
                </td>
                <td className="mono">
                  <b>{t.code}</b>
                </td>
                <td>{t.name}</td>
                <td>{t.max_guests}</td>
                <td>{t.rooms}</td>
                <td>{t.base_price != null ? Number(t.base_price).toFixed(2) : <span className="muted">Not set</span>}</td>
                <td style={{ textAlign: "right", whiteSpace: "nowrap" }}>
                  <button className="btn sm" onClick={() => onEdit(t)}>
                    Edit
                  </button>{" "}
                  <button
                    className="btn sm danger"
                    disabled={t.rooms > 0 || t.stays}
                    title={t.rooms > 0 ? "Rooms still use this type. Move them first." : t.stays ? "Stays use this type." : undefined}
                    onClick={() => confirm(`Delete room type ${t.name} (${t.code})?`) && act("delete_type", { code: t.code }, () => `Deleted ${t.name}.`)}
                  >
                    Delete
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}

function TypeDrawer({ type, act, onClose, onPhotos }: { type: RoomType | null; act: Act; onClose: () => void; onPhotos: (code: string, photos: Photo[]) => void }) {
  const [t, setT] = useState({ code: type?.code ?? "", name: type?.name ?? "", max_guests: String(type?.max_guests ?? 2) });
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <Drawer title={type ? `Edit ${type.name}` : "Add room type"} intro={type ? undefined : "Guests book a type, and the front desk gives the room."} onClose={onClose}>
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          setErr(null);
          setBusy(true);
          const ok = await act("save_type", { type: { ...t, max_guests: Number(t.max_guests), new: !type } }, () => (type ? `Saved ${t.name}.` : `Added ${t.name}.`), setErr);
          setBusy(false);
          if (ok) onClose();
        }}
        style={{ display: "grid", gap: 14 }}
      >
        <label className="field">
          PMS code
          <input
            className="input mono"
            required
            autoFocus={!type}
            disabled={!!type}
            maxLength={10}
            placeholder="e.g. DBL"
            value={t.code}
            onChange={(e) => setT({ ...t, code: e.target.value.toUpperCase().replace(/[^A-Z0-9-]/g, "") })}
          />
          <span className="muted small" style={{ fontWeight: 400 }}>
            {type ? "The code can't change: stays, rates and channels use it." : CODE_HELP}
          </span>
        </label>
        <label className="field">
          Name
          <input className="input" required autoFocus={!!type} maxLength={60} placeholder="e.g. Double Room" value={t.name} onChange={(e) => setT({ ...t, name: e.target.value })} />
        </label>
        <label className="field">
          Most guests
          <input className="input" type="number" min={1} max={12} required value={t.max_guests} onChange={(e) => setT({ ...t, max_guests: e.target.value })} />
        </label>
        {err && <div className="error">{err}</div>}
        {type ? (
          <PhotoManager code={type.code} initial={type.photos} onChange={(photos) => onPhotos(type.code, photos)} />
        ) : (
          <p className="hint" style={{ margin: 0 }}>
            Add photos after saving: guests see them on the booking page.
          </p>
        )}
        <div className="row">
          <button className="btn primary" disabled={busy}>
            {busy ? "Saving…" : type ? "Save changes" : "Add room type"}
          </button>
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
        </div>
      </form>
    </Drawer>
  );
}

// ---------------------------------------------------------------------------
// Photos

const MAX_PHOTOS = 8;

/** Large photos are made smaller in the browser first: 2000 px on the long side, JPEG. */
async function shrink(f: File): Promise<Blob> {
  if (f.size < 1_500_000 || !/^image\/(jpeg|png|webp)$/.test(f.type)) return f;
  try {
    const img = await createImageBitmap(f);
    const k = Math.min(1, 2000 / Math.max(img.width, img.height));
    const c = document.createElement("canvas");
    c.width = Math.round(img.width * k);
    c.height = Math.round(img.height * k);
    c.getContext("2d")!.drawImage(img, 0, 0, c.width, c.height);
    const out = await new Promise<Blob | null>((ok) => c.toBlob(ok, "image/jpeg", 0.85));
    return out && out.size < f.size ? out : f;
  } catch {
    return f;
  }
}

/** A room type's photos: add (drop or pick), put in order, choose the cover, remove. */
function PhotoManager({ code, initial, onChange }: { code: string; initial: Photo[]; onChange: (p: Photo[]) => void }) {
  const [photos, setPhotos] = useState(initial);
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [over, setOver] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  const done = (p: Photo[]) => {
    setPhotos(p);
    onChange(p);
  };

  const upload = async (list: FileList | File[]) => {
    const files = Array.from(list).slice(0, MAX_PHOTOS - photos.length);
    if (!files.length) return setErr(`A room type has ${MAX_PHOTOS} photos at most.`);
    setErr(null);
    // One request per photo: each stays small, and the progress is real.
    for (const [i, f] of files.entries()) {
      setBusy(`Uploading ${i + 1} of ${files.length}…`);
      const form = new FormData();
      form.append("code", code);
      form.append("file", await shrink(f), f.name);
      try {
        const res = await fetch("/api/room-photos", { method: "POST", body: form });
        const j = await res.json();
        if (!res.ok) throw new Error(j.error ?? "Upload failed.");
        done(j.photos);
      } catch (e) {
        setErr((e as Error).message.includes(f.name) ? (e as Error).message : `${f.name}: ${(e as Error).message}`);
        break;
      }
    }
    setBusy(null);
  };

  const save = async (paths: string[], label: string) => {
    setErr(null);
    setBusy(label);
    try {
      const j = await api<{ photos: Photo[] }>("/api/room-photos", { method: "PUT", json: { code, photos: paths } });
      done(j.photos);
    } catch (e) {
      setErr((e as Error).message);
    }
    setBusy(null);
  };
  const paths = photos.map((p) => p.path);
  const move = (i: number, to: number) => {
    const next = [...paths];
    const [x] = next.splice(i, 1);
    next.splice(to, 0, x!);
    void save(next, "Saving the order…");
  };

  return (
    <section className="ph-mgr" aria-label="Photos">
      <div className="ph-mgr-head">
        <b>Photos</b>
        <span className="hint">
          {photos.length}/{MAX_PHOTOS} · the first is the cover on the booking page
        </span>
      </div>
      {photos.length > 0 && (
        <ul className="ph-grid">
          {photos.map((p, i) => (
            <li key={p.path} className={i === 0 ? "cover" : ""}>
              <img src={p.url} alt={`Photo ${i + 1}`} />
              {i === 0 && <span className="ph-badge">Cover</span>}
              <div className="ph-tools">
                {i > 0 && (
                  <button type="button" title="Make this the cover" onClick={() => move(i, 0)} disabled={!!busy}>
                    ★
                  </button>
                )}
                {i > 0 && (
                  <button type="button" title="Move left" aria-label="Move left" onClick={() => move(i, i - 1)} disabled={!!busy}>
                    ←
                  </button>
                )}
                {i < photos.length - 1 && (
                  <button type="button" title="Move right" aria-label="Move right" onClick={() => move(i, i + 1)} disabled={!!busy}>
                    →
                  </button>
                )}
                <button
                  type="button"
                  title="Remove"
                  aria-label="Remove photo"
                  className="del"
                  disabled={!!busy}
                  onClick={() => confirm("Remove this photo?") && save(paths.filter((x) => x !== p.path), "Removing…")}
                >
                  ✕
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
      {photos.length < MAX_PHOTOS && (
        <button
          type="button"
          className={`ph-drop${over ? " over" : ""}`}
          disabled={!!busy}
          onClick={() => input.current?.click()}
          onDragOver={(e) => {
            e.preventDefault();
            setOver(true);
          }}
          onDragLeave={() => setOver(false)}
          onDrop={(e) => {
            e.preventDefault();
            setOver(false);
            void upload(e.dataTransfer.files);
          }}
        >
          <b>{busy ?? "Drop photos here, or click to choose"}</b>
          <span>JPEG, PNG or WebP · up to 5 MB each · large photos are made smaller for you</span>
        </button>
      )}
      {busy && photos.length >= MAX_PHOTOS && <p className="hint">{busy}</p>}
      <input
        ref={input}
        type="file"
        accept="image/jpeg,image/png,image/webp"
        multiple
        hidden
        onChange={(e) => {
          if (e.target.files) void upload(e.target.files);
          e.target.value = "";
        }}
      />
      {err && <div className="error">{err}</div>}
    </section>
  );
}
