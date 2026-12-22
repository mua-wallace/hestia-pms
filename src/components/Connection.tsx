"use client";
import { useEffect, useState } from "react";
import { previewCopy, type HestiaRoom } from "@/lib/hestiaRooms";
import { api } from "./live";
import { TopBar } from "./TopBar";

type Settings = { hotel_name: string; slug: string; time_zone: string; check_in_from: string; check_out_by: string; turndown_from: string; webhook_url: string; webhook_secret: string; api_key: string; currency: string; hestia: Hestia };
type Hestia = { hotel: string | null; connected_at: string | null; seen_at: string | null; rooms_at: string | null; rooms: HestiaRoom[] };
type Copied = { added: number; updated: number; removed: number; kept: string[]; skipped: string[]; types_added: string[] };
const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" }) : "");
type Room = { number: string; type_code: string; floor: string | null; type_name: string };
type RoomType = { code: string; name: string; max_guests: number };
type Rooms = { rooms: Room[]; types: RoomType[] };
const typeLines = (types: RoomType[]) => types.map((t) => `${t.code} ${t.max_guests} ${t.name}`).join("\n");
type Ping = { ok: boolean; status: number | null; ms: number; body: string };

export function Connection() {
  const [s, setS] = useState<Settings | null>(null);
  const [form, setForm] = useState<Partial<Settings>>({});
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [ping, setPing] = useState<Ping | null>(null);
  const [reveal, setReveal] = useState(false);
  const [rooms, setRooms] = useState<Rooms | null>(null);
  const [roomText, setRoomText] = useState("");
  const [typeText, setTypeText] = useState("");
  const [code, setCode] = useState<{ code: string; expires_at: string } | null>(null);

  const loadRooms = () =>
    api<Rooms>("/api/rooms").then((r) => {
      setRooms(r);
      setTypeText(typeLines(r.types));
      setRoomText(r.rooms.map((x) => `${x.number} ${x.type_code} ${x.floor ?? ""}`.trim()).join("\n"));
    });

  useEffect(() => {
    api<Settings>("/api/settings").then((x) => {
      setS(x);
      setForm(x);
    });
    void loadRooms();
  }, []);

  // While a code is shown, watch for Hestia using it.
  useEffect(() => {
    if (!code || s?.hestia.connected_at) return;
    const timer = setInterval(() => {
      api<Settings>("/api/settings").then((x) => {
        if (x.hestia.connected_at) {
          setS(x);
          setCode(null);
          setMsg({ ok: true, text: `Connected to ${x.hestia.hotel ?? "Hestia"}.` });
        }
      }, () => {});
    }, 3000);
    return () => clearInterval(timer);
  }, [code, s?.hestia.connected_at]);

  const newCode = async () => {
    setMsg(null);
    try {
      setCode(await api<{ code: string; expires_at: string }>("/api/settings", { method: "POST", json: { action: "connect_code" } }));
    } catch (e) {
      setMsg({ ok: false, text: (e as Error).message });
    }
  };

  const copyRooms = async () => {
    setMsg(null);
    try {
      const x = await api<Settings & { copied: Copied }>("/api/settings", { method: "POST", json: { action: "copy_hestia_rooms" } });
      setS(x);
      await loadRooms();
      const c = x.copied;
      const parts = [`${c.added} added`, `${c.updated} updated`, `${c.removed} removed`];
      if (c.types_added.length) parts.push(`new room types ${c.types_added.join(", ")}`);
      let text = `Copied Hestia's rooms: ${parts.join(", ")}.`;
      if (c.kept.length) text += ` Kept ${c.kept.join(", ")}: they have stays.`;
      if (c.skipped.length) text += ` Skipped ${c.skipped.map((n) => `"${n}"`).join(", ")}: not usable as room numbers, or listed twice.`;
      setMsg({ ok: true, text });
    } catch (e) {
      setMsg({ ok: false, text: (e as Error).message });
    }
  };

  const save = async (patch: Record<string, unknown>, done: string) => {
    setMsg(null);
    try {
      const x = await api<Settings>("/api/settings", { method: "POST", json: patch });
      setS(x);
      setForm(x);
      setMsg({ ok: true, text: done });
    } catch (e) {
      setMsg({ ok: false, text: (e as Error).message });
    }
  };

  const saveRooms = async () => {
    setMsg(null);
    try {
      const list = roomText
        .split("\n")
        .map((l) => l.trim())
        .filter(Boolean)
        .map((l) => {
          const [number, type_code, floor] = l.split(/[\s,;]+/);
          return { number, type_code, floor };
        });
      const r = await api<Rooms>("/api/rooms", { method: "PUT", json: { rooms: list } });
      setRooms(r);
      setMsg({ ok: true, text: `Saved ${r.rooms.length} rooms.` });
    } catch (e) {
      setMsg({ ok: false, text: (e as Error).message });
    }
  };

  const saveTypes = async () => {
    setMsg(null);
    try {
      const list = typeText
        .split("\n")
        .map((l) => l.trim())
        .filter(Boolean)
        .map((l) => {
          const [code, max, ...name] = l.split(/\s+/);
          return { code, max_guests: Number(max), name: name.join(" ") };
        });
      const r = await api<Rooms>("/api/rooms", { method: "PUT", json: { types: list } });
      setRooms(r);
      setTypeText(typeLines(r.types));
      setMsg({ ok: true, text: `Saved ${r.types.length} room types.` });
    } catch (e) {
      setMsg({ ok: false, text: (e as Error).message });
    }
  };

  if (!s) return <TopBar />;
  const origin = typeof window !== "undefined" ? window.location.origin : "";
  const f = (k: keyof Settings) => ({ value: (form[k] as string) ?? "", onChange: (e: React.ChangeEvent<HTMLInputElement>) => setForm({ ...form, [k]: e.target.value }) });

  return (
    <>
      <TopBar />
      <main className="page" style={{ display: "grid", gap: 16, maxWidth: 980 }}>
        <h1>Connection &amp; rooms</h1>
        {msg && <div className={msg.ok ? "ok" : "error"}>{msg.text}</div>}

        <HestiaLink
          s={s}
          code={code}
          onCode={newCode}
          onDisconnect={() =>
            confirm("Disconnect from Hestia? The PMS stops sending stays, and the API key and secret Hestia holds stop working.") &&
            save({ action: "hestia_disconnect" }, "Disconnected. Disconnect the PMS in Hestia too (Settings → Integrations).")
          }
        />

        {s.hestia.rooms_at && rooms && <HestiaRooms h={s.hestia} rooms={rooms} onCopy={copyRooms} />}

        <details className="card pad">
          <summary style={{ cursor: "pointer", fontWeight: 600 }}>Connect by hand (address, signing secret, API key)</summary>
          <div style={{ display: "grid", gap: 16, marginTop: 12 }}>
        <section style={{ display: "grid", gap: 12 }}>
          <h2>Hestia receives (webhooks)</h2>
          <label className="field">
            Hestia&apos;s webhook address
            <input className="input" placeholder="https://<back office>/api/pms/webhook/<hotel id>" {...f("webhook_url")} />
          </label>
          <div className="row">
            <button className="btn primary" onClick={() => save({ webhook_url: form.webhook_url ?? "" }, "Saved. Waiting changes are being sent.")}>
              Save address
            </button>
            <button
              className="btn"
              onClick={async () => {
                setPing(null);
                setPing(await api<Ping>("/api/settings", { method: "POST", json: { action: "test" } }).catch((e) => ({ ok: false, status: null, ms: 0, body: (e as Error).message })));
              }}
            >
              Send a test ping
            </button>
            {ping && (
              <span className={ping.ok ? "sent delivered" : "sent failed"}>
                {ping.ok ? "✓" : "✕"} {ping.status ?? "no answer"} in {ping.ms} ms {ping.body && `· ${ping.body}`}
              </span>
            )}
          </div>
          <label className="field">
            Signing secret (give it to Hestia when connecting)
            <div className="row" style={{ flexWrap: "nowrap" }}>
              <input className="input mono" readOnly value={reveal ? s.webhook_secret : "•".repeat(32)} />
              <button className="btn" onClick={() => setReveal(!reveal)}>
                {reveal ? "Hide" : "Show"}
              </button>
              <button className="btn" onClick={() => navigator.clipboard.writeText(s.webhook_secret)}>
                Copy
              </button>
              <button className="btn danger" onClick={() => confirm("Make a new secret? Hestia must be given the new one.") && save({ action: "new_secret" }, "New secret made. Give it to Hestia.")}>
                New
              </button>
            </div>
          </label>
          <p className="muted small" style={{ margin: 0 }}>
            Every webhook carries <span className="mono">Hestia-PMS-Signature: t=&lt;unix&gt;,v1=&lt;HMAC-SHA256 of &quot;t.body&quot;&gt;</span>. Hestia checks it and refuses anything older than 5 minutes.
          </p>
        </section>

        <section style={{ display: "grid", gap: 12 }}>
          <h2>Hestia reads (Sync now)</h2>
          <div className="grid2">
            <label className="field">
              Address
              <input className="input mono" readOnly value={`${origin}/api/v1/reservations`} />
            </label>
            <label className="field">
              API key
              <div className="row" style={{ flexWrap: "nowrap" }}>
                <input className="input mono" readOnly value={reveal ? s.api_key : "•".repeat(32)} />
                <button className="btn" onClick={() => navigator.clipboard.writeText(s.api_key)}>
                  Copy
                </button>
                <button className="btn danger" onClick={() => confirm("Make a new API key? Hestia must be given the new one.") && save({ action: "new_api_key" }, "New API key made.")}>
                  New
                </button>
              </div>
            </label>
          </div>
        </section>
          </div>
        </details>

        <section className="card pad" style={{ display: "grid", gap: 12 }}>
          <h2>Hotel</h2>
          <div className="grid3">
            <label className="field">
              Name
              <input className="input" {...f("hotel_name")} />
            </label>
            <label className="field">
              Time zone
              <input className="input" {...f("time_zone")} />
            </label>
            <label className="field">
              Currency
              <input className="input" maxLength={3} placeholder="CHF" {...f("currency")} />
            </label>
            <label className="field">
              Check-in from
              <input className="input" type="time" {...f("check_in_from")} />
            </label>
            <label className="field">
              Check-out by
              <input className="input" type="time" {...f("check_out_by")} />
            </label>
            <label className="field">
              Turndown from
              <input className="input" type="time" {...f("turndown_from")} />
            </label>
          </div>
          <p className="muted small" style={{ margin: 0 }}>
            At turndown time every stayover becomes Turndown and Hestia is told. Set it a minute ahead to watch it happen.
          </p>
          <div>
            <button
              className="btn primary"
              onClick={() =>
                save(
                  { hotel_name: form.hotel_name, time_zone: form.time_zone, currency: form.currency, check_in_from: form.check_in_from, check_out_by: form.check_out_by, turndown_from: form.turndown_from },
                  "Saved. The clock uses the new times within 20 seconds.",
                )
              }
            >
              Save hotel
            </button>
          </div>
        </section>

        <section className="card pad" style={{ display: "grid", gap: 12 }}>
          <h2>Guest booking page</h2>
          <div className="row" style={{ flexWrap: "nowrap" }}>
            <input className="input mono" readOnly value={`${origin}/book/${s.slug}`} />
            <button className="btn" onClick={() => navigator.clipboard.writeText(`${origin}/book/${s.slug}`)}>
              Copy
            </button>
            <a className="btn" href={`/book/${s.slug}`} target="_blank" rel="noreferrer">
              Open
            </a>
          </div>
          <p className="muted small" style={{ margin: 0 }}>
            Guests book a room type here; the front desk gives the room. Every booking goes to Hestia like any other.
          </p>
        </section>

        <section className="card pad" style={{ display: "grid", gap: 12 }}>
          <h2>Room types</h2>
          <p className="muted small" style={{ margin: 0 }}>
            One type per line: code, most guests, name. For example <span className="mono">DBL 2 Double Room</span>. A type with rooms or stays can&apos;t be removed.
          </p>
          <textarea className="input mono" rows={Math.max(4, (rooms?.types.length ?? 0) + 1)} value={typeText} onChange={(e) => setTypeText(e.target.value)} />
          <div>
            <button className="btn primary" onClick={saveTypes}>
              Save room types
            </button>
          </div>
        </section>

        <section className="card pad" style={{ display: "grid", gap: 12 }}>
          <h2>Rooms</h2>
          <p className="muted small" style={{ margin: 0 }}>
            One room per line: number, type, floor. The numbers must be the Hestia hotel&apos;s room numbers, or Hestia can&apos;t place the stays. Types: {rooms?.types.map((t) => `${t.code} (${t.name})`).join(", ")}.
          </p>
          <textarea className="input mono" rows={12} value={roomText} onChange={(e) => setRoomText(e.target.value)} />
          <div>
            <button className="btn primary" onClick={saveRooms}>
              Save rooms
            </button>
          </div>
        </section>
      </main>
    </>
  );
}

/** Connecting to Hestia in one step: a code to paste in Hestia's back office. */
function HestiaLink({ s, code, onCode, onDisconnect }: { s: Settings; code: { code: string; expires_at: string } | null; onCode: () => void; onDisconnect: () => void }) {
  const h = s.hestia;
  if (h.connected_at)
    return (
      <section className="card pad" style={{ display: "grid", gap: 10 }}>
        <h2>
          Hestia <span className="tag-ok">Connected</span>
        </h2>
        <p style={{ margin: 0 }}>
          Connected to <b>{h.hotel ?? "a Hestia hotel"}</b> since {when(h.connected_at)}. Stays go to Hestia the moment they change; Hestia sends room cleaning and out of order here.
        </p>
        {h.seen_at && <p className="muted small" style={{ margin: 0 }}>Last heard from Hestia {when(h.seen_at)}.</p>}
        <div>
          <button className="btn danger" onClick={onDisconnect}>
            Disconnect from Hestia
          </button>
        </div>
      </section>
    );
  return (
    <section className="card pad" style={{ display: "grid", gap: 10 }}>
      <h2>Connect to Hestia</h2>
      <p style={{ margin: 0 }}>
        Make a connection code, then in Hestia&apos;s back office go to <b>Settings → Integrations</b>, choose <b>Hestia PMS</b> and paste it. That&apos;s all: Hestia gets its keys, and the PMS learns where to send stays.
      </p>
      {code ? (
        <>
          <div className="row" style={{ flexWrap: "nowrap" }}>
            <input className="input mono" readOnly aria-label="Connection code" value={code.code} onFocus={(e) => e.currentTarget.select()} />
            <button className="btn primary" onClick={() => navigator.clipboard.writeText(code.code)}>
              Copy
            </button>
          </div>
          <p className="muted small" style={{ margin: 0 }}>
            Works once, until {when(code.expires_at)}. This page updates when Hestia has used it. <button className="link" onClick={onCode}>Make a new code</button>
          </p>
        </>
      ) : (
        <div>
          <button className="btn primary" onClick={onCode}>
            Make a connection code
          </button>
        </div>
      )}
    </section>
  );
}

/** Hestia's room list, and what copying it would change here. */
function HestiaRooms({ h, rooms, onCopy }: { h: Hestia; rooms: Rooms; onCopy: () => void }) {
  const p = previewCopy(h.rooms, rooms.rooms, rooms.types.map((t) => t.code));
  const list = (xs: string[]) => (xs.length > 12 ? `${xs.slice(0, 12).join(", ")} and ${xs.length - 12} more` : xs.join(", "));
  const nothing = !p.add.length && !p.change.length && !p.remove.length && !p.newTypes.length;
  return (
    <section className="card pad" style={{ display: "grid", gap: 10 }}>
      <h2>Rooms from Hestia</h2>
      <p style={{ margin: 0 }}>
        Hestia sent {h.rooms.length} rooms on {when(h.rooms_at)}. Copying makes the PMS&apos;s rooms Hestia&apos;s, with their cleaning and out of order status.
      </p>
      <ul className="small" style={{ margin: 0, paddingLeft: 18 }}>
        {p.add.length > 0 && <li>Add {p.add.length}: {list(p.add)}</li>}
        {p.change.length > 0 && <li>Change type or floor of {p.change.length}: {list(p.change)}</li>}
        {p.same > 0 && <li>{p.same} already match</li>}
        {p.remove.length > 0 && <li>Remove {p.remove.length} Hestia doesn&apos;t have: {list(p.remove)} (rooms with stays are kept)</li>}
        {p.newTypes.length > 0 && <li>New room types: {p.newTypes.join(", ")}</li>}
        {p.skipped.length > 0 && <li>Skip {p.skipped.length}: {list(p.skipped.map((n) => `"${n}"`))}</li>}
      </ul>
      <div>
        <button className="btn primary" onClick={() => (nothing || confirm(`Copy Hestia's ${h.rooms.length} rooms into the PMS?`)) && onCopy()}>
          {nothing ? "Copy room statuses from Hestia" : "Copy rooms from Hestia"}
        </button>
      </div>
    </section>
  );
}
