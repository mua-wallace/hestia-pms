"use client";
import { useEffect, useRef, useState } from "react";
import { api, fmtDate } from "./live";
import { sourceLabel } from "./money";

type Hit = {
  id: number;
  reference: string;
  room: string | null;
  arrival: string;
  departure: string;
  status: string;
  channel: string;
  source_reference: string | null;
  guest: string | null;
  email: string | null;
  phone: string | null;
};
const STATUS: Record<string, string> = { confirmed: "Expected", checked_in: "In house", checked_out: "Checked out", cancelled: "Cancelled", no_show: "No-show" };

/** Find any stay, past or future: name, email, phone, booking reference, the channel's booking number, room. */
export function GuestSearch({ onPick }: { onPick: (id: number) => void }) {
  const [q, setQ] = useState("");
  const [hits, setHits] = useState<Hit[] | null>(null);
  const [active, setActive] = useState(0);
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const text = q.trim();
    if (text.length < 2) return setHits(null);
    let stale = false;
    const t = setTimeout(() => {
      api<{ results: Hit[] }>(`/api/search?q=${encodeURIComponent(text)}`)
        .then((r) => {
          if (stale) return;
          setHits(r.results);
          setActive(0);
        })
        .catch(() => !stale && setHits([]));
    }, 250);
    return () => {
      stale = true;
      clearTimeout(t);
    };
  }, [q]);

  useEffect(() => {
    const away = (e: MouseEvent) => !box.current?.contains(e.target as Node) && setHits(null);
    document.addEventListener("mousedown", away);
    return () => document.removeEventListener("mousedown", away);
  }, []);

  const pick = (h: Hit) => {
    onPick(h.id);
    setHits(null);
    setQ("");
  };

  return (
    <div className="search" ref={box}>
      <input
        className="input"
        type="search"
        placeholder="Find a guest or booking: name, email, phone, reference, room"
        value={q}
        onChange={(e) => setQ(e.target.value)}
        onKeyDown={(e) => {
          if (!hits?.length) return;
          if (e.key === "ArrowDown") setActive((a) => Math.min(a + 1, hits.length - 1));
          else if (e.key === "ArrowUp") setActive((a) => Math.max(a - 1, 0));
          else if (e.key === "Enter") pick(hits[active]);
          else if (e.key === "Escape") setHits(null);
          else return;
          e.preventDefault();
        }}
        aria-label="Find a guest or booking"
      />
      {hits && (
        <div className="results" role="listbox">
          {hits.length === 0 ? (
            <div className="muted small" style={{ padding: 12 }}>
              No stay matches &quot;{q.trim()}&quot;.
            </div>
          ) : (
            hits.map((h, i) => (
              <button key={h.id} role="option" aria-selected={i === active} onMouseEnter={() => setActive(i)} onClick={() => pick(h)}>
                <span>
                  <b>{h.guest ?? "—"}</b> · room {h.room ?? "—"} · <span className={`pill ${h.status}`}>{STATUS[h.status] ?? h.status}</span>
                </span>
                <span className="muted small">
                  {fmtDate(h.arrival)} → {fmtDate(h.departure)} · {h.reference} · {sourceLabel(h.channel)}
                  {h.source_reference ? ` ${h.source_reference}` : ""}
                  {h.email ? ` · ${h.email}` : h.phone ? ` · ${h.phone}` : ""}
                </span>
              </button>
            ))
          )}
        </div>
      )}
    </div>
  );
}
