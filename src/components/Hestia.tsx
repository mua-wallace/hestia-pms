"use client";
import { useEffect, useState } from "react";
import { previewCopy, type HestiaRoom } from "@/lib/hestiaRooms";
import { api } from "./live";
import { PageHeader, PageLoading } from "./PageHeader";

type Settings = { slug: string; webhook_url: string; webhook_secret: string; api_key: string; hestia: Hestia };
type Hestia = { hotel: string | null; connected_at: string | null; seen_at: string | null; rooms_at: string | null; rooms: HestiaRoom[] };
type Copied = { added: number; updated: number; removed: number; kept: string[]; skipped: string[]; types_added: string[] };
type Room = { number: string; type_code: string; floor: string | null; type_name: string };
type Rooms = { rooms: Room[]; types: { code: string; name: string; max_guests: number }[] };
type Ping = { ok: boolean; status: number | null; ms: number; body: string };
type Msg = { ok: boolean; text: string } | null;

const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" }) : "");
const ago = (iso: string | null) => {
  if (!iso) return "";
  const s = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 1000));
  return s < 60 ? "just now" : s < 3600 ? `${Math.round(s / 60)} min ago` : s < 86400 ? `${Math.round(s / 3600)} h ago` : when(iso);
};

/** The link to Hestia, the housekeeping app: connect with a code, see what flows, copy its rooms. */
export function HestiaIntegration() {
  const [s, setS] = useState<Settings | null>(null);
  const [rooms, setRooms] = useState<Rooms | null>(null);
  const [msg, setMsg] = useState<Msg>(null);
  const [code, setCode] = useState<{ code: string; expires_at: string } | null>(null);
  const [now, setNow] = useState(Date.now());

  useEffect(() => {
    api<Settings>("/api/settings").then(setS, (e) => setMsg({ ok: false, text: (e as Error).message }));
    api<Rooms>("/api/rooms").then(setRooms, () => {});
  }, []);

  // While a code is shown: count down, and watch for Hestia using it.
  useEffect(() => {
    if (!code || s?.hestia.connected_at) return;
    const tick = setInterval(() => setNow(Date.now()), 1000);
    const watch = setInterval(() => {
      api<Settings>("/api/settings").then((x) => {
        if (x.hestia.connected_at) {
          setS(x);
          setCode(null);
          setMsg({ ok: true, text: `Connected to ${x.hestia.hotel ?? "Hestia"}.` });
        }
      }, () => {});
    }, 3000);
    return () => {
      clearInterval(tick);
      clearInterval(watch);
    };
  }, [code, s?.hestia.connected_at]);

  const post = async <T,>(json: Record<string, unknown>): Promise<T | null> => {
    setMsg(null);
    try {
      return await api<T>("/api/settings", { method: "POST", json });
    } catch (e) {
      setMsg({ ok: false, text: (e as Error).message });
      return null;
    }
  };

  if (!s) return <PageLoading />;
  const h = s.hestia;
  const connected = !!h.connected_at;

  const copyRooms = async () => {
    const x = await post<Settings & { copied: Copied }>({ action: "copy_hestia_rooms" });
    if (!x) return;
    setS(x);
    api<Rooms>("/api/rooms").then(setRooms, () => {});
    const c = x.copied;
    const parts = [`${c.added} added`, `${c.updated} updated`, `${c.removed} removed`];
    if (c.types_added.length) parts.push(`new room types ${c.types_added.join(", ")}`);
    let text = `Copied Hestia's rooms: ${parts.join(", ")}.`;
    if (c.kept.length) text += ` Kept ${c.kept.join(", ")}: they have stays.`;
    if (c.skipped.length) text += ` Skipped ${c.skipped.map((n) => `"${n}"`).join(", ")}: not usable as room numbers, or listed twice.`;
    setMsg({ ok: true, text });
  };

  const left = code ? Math.max(0, Math.round((Date.parse(code.expires_at) - now) / 1000)) : 0;

  return (
    <main className="page narrow">
      <PageHeader
        title="Hestia"
        description="Hestia is the housekeeping app. Connected, every stay reaches it the moment it changes, and rooms cleaned or inspected there show on your room plan."
        actions={<span className={`status ${connected ? "on" : "off"}`}>{connected ? "Connected" : "Not connected"}</span>}
      />
      <div aria-live="polite">{msg && <div className={msg.ok ? "ok" : "error"}>{msg.text}</div>}</div>

      {connected ? (
        <section className="card integ">
          <div className="integ-head">
            <span className="integ-logo" aria-hidden>
              H
            </span>
            <div className="grow">
              <h2>Connected to {h.hotel ?? "a Hestia hotel"}</h2>
              <p className="muted">
                Since {when(h.connected_at)}
                {h.seen_at && ` · last heard from Hestia ${ago(h.seen_at)}`}
              </p>
            </div>
          </div>
          <div className="flows">
            <div className="flow">
              <span className="flow-dir">PMS → Hestia</span>
              <b>Stays</b>
              <span>New bookings, changes, check-ins and check-outs, the moment they happen.</span>
            </div>
            <div className="flow">
              <span className="flow-dir">Hestia → PMS</span>
              <b>Room status</b>
              <span>Rooms cleaned, inspected or taken out of order, on your room plan.</span>
            </div>
            <div className="flow">
              <span className="flow-dir">Hestia → PMS</span>
              <b>Room list</b>
              <span>Hestia&apos;s rooms, to copy into the PMS below.</span>
            </div>
          </div>
        </section>
      ) : (
        <section className="card pad">
          <h2>Connect in two steps</h2>
          <ol className="steps">
            <li>
              <span className="step-n">1</span>
              <div className="grow">
                <b>Make a connection code</b>
                <p className="muted">It works once, for 30 minutes.</p>
                {code ? (
                  <div className="codebox">
                    <div className="input-group">
                      <input className="input mono" readOnly aria-label="Connection code" value={code.code} onFocus={(e) => e.currentTarget.select()} />
                      <button className="btn primary" onClick={() => navigator.clipboard.writeText(code.code)}>
                        Copy code
                      </button>
                    </div>
                    <p className="muted small">
                      {left > 0 ? `Expires in ${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")}.` : "Expired."}{" "}
                      <button className="link" onClick={async () => setCode(await post({ action: "connect_code" }))}>
                        Make a new code
                      </button>
                    </p>
                  </div>
                ) : (
                  <button className="btn primary" onClick={async () => setCode(await post({ action: "connect_code" }))}>
                    Make a connection code
                  </button>
                )}
              </div>
            </li>
            <li>
              <span className="step-n">2</span>
              <div className="grow">
                <b>Paste it in Hestia</b>
                <p className="muted">
                  In Hestia&apos;s back office, open <b>Settings → Integrations → Hestia PMS</b>, paste the code and press <b>Connect</b>. Nothing else to copy.
                </p>
                {code && left > 0 && (
                  <p className="waiting">
                    <span className="spinner" aria-hidden /> Waiting for Hestia… this page updates by itself.
                  </p>
                )}
              </div>
            </li>
          </ol>
        </section>
      )}

      {h.rooms_at && rooms && <HestiaRooms h={h} rooms={rooms} onCopy={copyRooms} />}

      <details className="card advanced">
        <summary>
          <span>
            <b>Advanced: connect by hand</b>
            <span className="muted small">The webhook address, signing secret and API key, for testing.</span>
          </span>
        </summary>
        <ByHand s={s} setS={setS} post={post} setMsg={setMsg} />
      </details>

      {connected && (
        <section className="card danger-zone">
          <div className="grow">
            <b>Disconnect from Hestia</b>
            <p className="muted">The PMS stops sending stays, and the API key and secret Hestia holds stop working.</p>
          </div>
          <button
            className="btn danger"
            onClick={async () => {
              if (!confirm("Disconnect from Hestia?")) return;
              const x = await post<Settings>({ action: "hestia_disconnect" });
              if (x) {
                setS(x);
                setMsg({ ok: true, text: "Disconnected. Disconnect the PMS in Hestia too (Settings → Integrations)." });
              }
            }}
          >
            Disconnect
          </button>
        </section>
      )}
    </main>
  );
}

/** Hestia's room list, and what copying it would change here. */
function HestiaRooms({ h, rooms, onCopy }: { h: Hestia; rooms: Rooms; onCopy: () => void }) {
  const p = previewCopy(h.rooms, rooms.rooms, rooms.types.map((t) => t.code));
  const list = (xs: string[]) => (xs.length > 12 ? `${xs.slice(0, 12).join(", ")} and ${xs.length - 12} more` : xs.join(", "));
  const nothing = !p.add.length && !p.change.length && !p.remove.length && !p.newTypes.length;
  const rows: [string, string, string][] = [];
  if (p.add.length) rows.push(["add", `Add ${p.add.length}`, list(p.add)]);
  if (p.change.length) rows.push(["change", `Change ${p.change.length}`, `type or floor: ${list(p.change)}`]);
  if (p.remove.length) rows.push(["remove", `Remove ${p.remove.length}`, `${list(p.remove)} (rooms with stays are kept)`]);
  if (p.newTypes.length) rows.push(["add", "New room types", p.newTypes.join(", ")]);
  if (p.skipped.length) rows.push(["skip", `Skip ${p.skipped.length}`, list(p.skipped.map((n) => `"${n}"`))]);
  return (
    <section className="card pad">
      <div className="row" style={{ alignItems: "flex-start" }}>
        <div className="grow">
          <h2>Rooms from Hestia</h2>
          <p className="muted" style={{ margin: 0 }}>
            Hestia sent {h.rooms.length} rooms on {when(h.rooms_at)}. Copying makes the PMS&apos;s rooms, floors and types Hestia&apos;s, with their cleaning and out of order status.
          </p>
        </div>
        <button className="btn primary" onClick={() => (nothing || confirm(`Copy Hestia's ${h.rooms.length} rooms into the PMS?`)) && onCopy()}>
          {nothing ? "Copy room statuses" : "Copy rooms from Hestia"}
        </button>
      </div>
      {nothing ? (
        <p className="ok" style={{ marginTop: 14 }}>
          The PMS&apos;s rooms already match Hestia&apos;s ({p.same}).
        </p>
      ) : (
        <ul className="diff">
          {rows.map(([k, t, d]) => (
            <li key={t} className={k}>
              <b>{t}</b>
              <span>{d}</span>
            </li>
          ))}
          {p.same > 0 && (
            <li className="same">
              <b>{p.same} already match</b>
            </li>
          )}
        </ul>
      )}
    </section>
  );
}

/** The manual connection: Hestia's webhook address, the signing secret and the read API key. */
function ByHand({ s, setS, post, setMsg }: { s: Settings; setS: (x: Settings) => void; post: <T>(j: Record<string, unknown>) => Promise<T | null>; setMsg: (m: Msg) => void }) {
  const [url, setUrl] = useState(s.webhook_url);
  const [reveal, setReveal] = useState(false);
  const [ping, setPing] = useState<Ping | null>(null);
  const origin = typeof window !== "undefined" ? window.location.origin : "";
  const act = async (json: Record<string, unknown>, done: string) => {
    const x = await post<Settings>(json);
    if (x) {
      setS(x);
      setMsg({ ok: true, text: done });
    }
  };
  const secret = (v: string) => (reveal ? v : "•".repeat(32));
  return (
    <div className="advanced-body">
      <div className="field-block">
        <h3>Hestia receives (webhooks)</h3>
        <label className="field">
          Hestia&apos;s webhook address
          <div className="input-group">
            <input className="input" placeholder="https://<back office>/api/pms/webhook/<hotel id>" value={url} onChange={(e) => setUrl(e.target.value)} />
            <button className="btn primary" onClick={() => act({ webhook_url: url }, "Saved. Waiting changes are being sent.")}>
              Save
            </button>
            <button
              className="btn"
              onClick={async () => {
                setPing(null);
                setPing(await api<Ping>("/api/settings", { method: "POST", json: { action: "test" } }).catch((e) => ({ ok: false, status: null, ms: 0, body: (e as Error).message })));
              }}
            >
              Test
            </button>
          </div>
        </label>
        {ping && (
          <p className={ping.ok ? "sent delivered" : "sent failed"} style={{ margin: 0 }}>
            {ping.ok ? "✓" : "✕"} {ping.status ?? "no answer"} in {ping.ms} ms {ping.body && `· ${ping.body}`}
          </p>
        )}
        <label className="field">
          Signing secret
          <div className="input-group">
            <input className="input mono" readOnly value={secret(s.webhook_secret)} />
            <button className="btn" onClick={() => setReveal(!reveal)}>
              {reveal ? "Hide" : "Show"}
            </button>
            <button className="btn" onClick={() => navigator.clipboard.writeText(s.webhook_secret)}>
              Copy
            </button>
            <button className="btn danger" onClick={() => confirm("Make a new secret? Hestia must be given the new one.") && act({ action: "new_secret" }, "New secret made. Give it to Hestia.")}>
              Renew
            </button>
          </div>
          <span className="hint">
            Every webhook carries <span className="mono">Hestia-PMS-Signature: t=&lt;unix&gt;,v1=&lt;HMAC-SHA256 of &quot;t.body&quot;&gt;</span>; Hestia refuses anything older than 5 minutes.
          </span>
        </label>
      </div>
      <div className="field-block">
        <h3>Hestia reads (Sync now)</h3>
        <label className="field">
          Address
          <input className="input mono" readOnly value={`${origin}/api/v1/reservations`} />
        </label>
        <label className="field">
          API key
          <div className="input-group">
            <input className="input mono" readOnly value={secret(s.api_key)} />
            <button className="btn" onClick={() => navigator.clipboard.writeText(s.api_key)}>
              Copy
            </button>
            <button className="btn danger" onClick={() => confirm("Make a new API key? Hestia must be given the new one.") && act({ action: "new_api_key" }, "New API key made.")}>
              Renew
            </button>
          </div>
        </label>
      </div>
    </div>
  );
}
