"use client";
import { useCallback, useEffect, useState } from "react";
import { api, useLive } from "./live";
import { money } from "./money";
import { manages, useStaff } from "./StaffContext";
import { PageHeader, PageLoading } from "./PageHeader";

type Night = { night: string; price: number | null; own_price: boolean; min_stay: number; closed: boolean; booked: number };
type GridType = { code: string; name: string; max_guests: number; base_price: number | null; base_min_stay: number; rooms: number; nights: Night[] };
type Grid = { currency: string; today: string; from: string; days: number; types: GridType[] };

const DAYS = 14;
const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const plus = (d: string, n: number) => {
  const x = new Date(`${d}T00:00:00Z`);
  x.setUTCDate(x.getUTCDate() + n);
  return x.toISOString().slice(0, 10);
};
const isoDow = (d: string) => ((new Date(`${d}T00:00:00Z`).getUTCDay() + 6) % 7) + 1;
const head = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });

/** Prices, minimum stays and closed nights per room type, with what is booked. Managers change them; the desk looks. */
export function Rates() {
  const { current } = useStaff();
  const canEdit = manages(current.role);
  const [grid, setGrid] = useState<Grid | null>(null);
  const [from, setFrom] = useState<string | null>(null);
  const [form, setForm] = useState({ types: [] as string[], from: "", to: "", weekdays: [1, 2, 3, 4, 5, 6, 7], price: "", min_stay: "" });
  const [base, setBase] = useState<Record<string, { base_price: string; base_min_stay: string }>>({});
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async (start: string | null) => {
    const today = start ?? (await api<{ clock: { today: string } }>("/api/desk")).clock.today;
    const g = await api<Grid>(`/api/rates?from=${today}&days=${DAYS}`);
    setGrid(g);
    setFrom(g.from);
    return g;
  }, []);

  useEffect(() => {
    void load(null).then((g) => {
      setBase(Object.fromEntries(g.types.map((t) => [t.code, { base_price: t.base_price?.toString() ?? "", base_min_stay: String(t.base_min_stay) }])));
      setForm((f) => ({ ...f, types: g.types.map((t) => t.code), from: g.today, to: plus(g.today, 6) }));
    });
  }, [load]);
  useLive((e) => e.kind === "reservation" && from && void load(from));

  const run = async (patch: Record<string, unknown>, done: (n: number) => string) => {
    setBusy(true);
    setMsg(null);
    try {
      const r = await api<{ nights: number }>("/api/rates", { method: "POST", json: { action: "set", types: form.types, from: form.from, to: form.to, weekdays: form.weekdays, ...patch } });
      await load(from);
      setMsg({ ok: true, text: done(r.nights) });
    } catch (e) {
      setMsg({ ok: false, text: (e as Error).message });
    } finally {
      setBusy(false);
    }
  };

  const saveBase = async () => {
    setBusy(true);
    setMsg(null);
    try {
      await api("/api/rates", {
        method: "POST",
        json: { action: "base", types: Object.entries(base).map(([code, b]) => ({ code, base_price: b.base_price.trim() || null, base_min_stay: Number(b.base_min_stay) || 1 })) },
      });
      await load(from);
      setMsg({ ok: true, text: "Standard prices saved." });
    } catch (e) {
      setMsg({ ok: false, text: (e as Error).message });
    } finally {
      setBusy(false);
    }
  };

  /** Click a night to pick it; shift-click another night of the same type to pick the range. */
  const pick = (type: string, night: string, extend: boolean) => {
    if (!canEdit || night < (grid?.today ?? "")) return;
    setForm((f) =>
      extend && f.types.length === 1 && f.types[0] === type && night >= f.from
        ? { ...f, to: night }
        : { ...f, types: [type], from: night, to: night, weekdays: [1, 2, 3, 4, 5, 6, 7] },
    );
  };

  if (!grid) return <PageLoading />;
  const nights = grid.types[0]?.nights.map((n) => n.night) ?? Array.from({ length: grid.days }, (_, i) => plus(grid.from, i));
  const chosen = (type: string, night: string) => form.types.includes(type) && night >= form.from && night <= form.to && form.weekdays.includes(isoDow(night));

  return (
    <>
      <main className="page">
        <PageHeader
          title="Rates & availability"
          description={`Prices per night in ${grid.currency}, rooms left and stop-sell, by room type and day. Pick days to change them; channels follow.`}
        />
        <div className="row">
          <span className="grow" />
          <button className="btn" onClick={() => load(plus(grid.from, -DAYS))} disabled={grid.from <= grid.today}>
            ← Earlier
          </button>
          <button className="btn" onClick={() => load(grid.today)}>
            Today
          </button>
          <input className="input" type="date" style={{ width: 160 }} value={from ?? ""} onChange={(e) => e.target.value && load(e.target.value)} aria-label="First night" />
          <button className="btn" onClick={() => load(plus(grid.from, DAYS))}>
            Later →
          </button>
        </div>
        {msg && <div className={msg.ok ? "ok" : "error"}>{msg.text}</div>}

        <section className="card" style={{ overflowX: "auto" }}>
          <table className="rates">
            <thead>
              <tr>
                <th className="type">Room type</th>
                {nights.map((n) => (
                  <th key={n} className={isoDow(n) >= 6 ? "weekend" : undefined}>
                    {head(n)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {grid.types.map((t) => (
                <tr key={t.code}>
                  <th className="type">
                    <b>{t.name}</b>
                    <div className="muted small">
                      {t.rooms} room{t.rooms === 1 ? "" : "s"} · standard {money(t.base_price)}
                    </div>
                  </th>
                  {t.nights.map((n) => {
                    const free = t.rooms - n.booked;
                    const past = n.night < grid.today;
                    return (
                      <td
                        key={n.night}
                        className={["cell", n.closed ? "closed" : "", past ? "past" : "", chosen(t.code, n.night) ? "chosen" : "", canEdit && !past ? "pick" : ""].join(" ")}
                        onClick={(e) => pick(t.code, n.night, e.shiftKey)}
                        title={n.closed ? "Closed: the booking page can't sell it" : undefined}
                      >
                        <div className={n.own_price ? "price own" : "price"}>{n.price === null ? "—" : Number(n.price).toLocaleString("en-GB")}</div>
                        <div className="small">{n.closed ? "Closed" : n.min_stay > 1 ? `min ${n.min_stay}` : " "}</div>
                        <div className={`small ${free <= 0 ? "full" : "muted"}`}>{t.rooms ? `${free}/${t.rooms} free` : "no rooms"}</div>
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
          <p className="muted small" style={{ margin: "8px 12px 12px" }}>
            Bold prices differ from the type&apos;s standard. The minimum stay counts from that arrival night.
            {canEdit && " Click a night to pick it, shift-click a later night of the same type for a range."}
          </p>
        </section>

        {canEdit && (
          <section className="card pad" style={{ display: "grid", gap: 12 }}>
            <h2>Change nights</h2>
            <div className="row" style={{ alignItems: "end" }}>
              <label className="field">
                First night
                <input className="input" type="date" min={grid.today} value={form.from} onChange={(e) => setForm({ ...form, from: e.target.value, to: form.to < e.target.value ? e.target.value : form.to })} />
              </label>
              <label className="field">
                Last night
                <input className="input" type="date" min={form.from} value={form.to} onChange={(e) => setForm({ ...form, to: e.target.value })} />
              </label>
              <div className="field">
                Days of the week
                <div className="row" style={{ gap: 4 }}>
                  {WEEKDAYS.map((w, i) => (
                    <label key={w} className="chip">
                      <input
                        type="checkbox"
                        checked={form.weekdays.includes(i + 1)}
                        onChange={(e) => setForm({ ...form, weekdays: e.target.checked ? [...form.weekdays, i + 1].sort() : form.weekdays.filter((x) => x !== i + 1) })}
                      />
                      {w}
                    </label>
                  ))}
                </div>
              </div>
            </div>
            <div className="field">
              Room types
              <div className="row" style={{ gap: 4 }}>
                {grid.types.map((t) => (
                  <label key={t.code} className="chip">
                    <input
                      type="checkbox"
                      checked={form.types.includes(t.code)}
                      onChange={(e) => setForm({ ...form, types: e.target.checked ? [...form.types, t.code] : form.types.filter((x) => x !== t.code) })}
                    />
                    {t.name}
                  </label>
                ))}
              </div>
            </div>
            <div className="grid3">
              <div className="field">
                Price per night ({grid.currency})
                <div className="row" style={{ flexWrap: "nowrap" }}>
                  <input className="input" inputMode="decimal" placeholder="180" value={form.price} onChange={(e) => setForm({ ...form, price: e.target.value })} />
                  <button className="btn primary" disabled={busy || !form.price.trim()} onClick={() => run({ price: form.price.trim() }, (n) => `Price set on ${n} night${n === 1 ? "" : "s"}.`)}>
                    Set
                  </button>
                </div>
                <button className="btn sm" style={{ justifySelf: "start" }} disabled={busy} onClick={() => run({ price: null }, (n) => `${n} night${n === 1 ? "" : "s"} back to the standard price.`)}>
                  Back to standard price
                </button>
              </div>
              <div className="field">
                Minimum stay (nights)
                <div className="row" style={{ flexWrap: "nowrap" }}>
                  <input className="input" type="number" min={1} max={30} placeholder="2" value={form.min_stay} onChange={(e) => setForm({ ...form, min_stay: e.target.value })} />
                  <button className="btn primary" disabled={busy || !form.min_stay} onClick={() => run({ min_stay: Number(form.min_stay) }, (n) => `Minimum stay set on ${n} night${n === 1 ? "" : "s"}.`)}>
                    Set
                  </button>
                </div>
                <button className="btn sm" style={{ justifySelf: "start" }} disabled={busy} onClick={() => run({ min_stay: null }, (n) => `${n} night${n === 1 ? "" : "s"} back to the standard minimum stay.`)}>
                  Back to standard
                </button>
              </div>
              <div className="field">
                Selling
                <div className="row">
                  <button className="btn danger" disabled={busy} onClick={() => run({ closed: true }, (n) => `Closed ${n} night${n === 1 ? "" : "s"}. The booking page won't sell them.`)}>
                    Close
                  </button>
                  <button className="btn" disabled={busy} onClick={() => run({ closed: false }, (n) => `Opened ${n} night${n === 1 ? "" : "s"}.`)}>
                    Open
                  </button>
                </div>
                <span className="muted small">The front desk can still book closed nights.</span>
              </div>
            </div>
          </section>
        )}

        {canEdit && (
          <section className="card pad" style={{ display: "grid", gap: 12 }}>
            <h2>Standard price of each type</h2>
            <p className="muted small" style={{ margin: 0 }}>
              Used for every night without its own price. A type without a standard price shows no price until its nights have one.
            </p>
            <table className="list" style={{ maxWidth: 620 }}>
              <thead>
                <tr>
                  <th>Room type</th>
                  <th>Price per night ({grid.currency})</th>
                  <th>Minimum stay</th>
                </tr>
              </thead>
              <tbody>
                {grid.types.map((t) => (
                  <tr key={t.code}>
                    <td>{t.name}</td>
                    <td>
                      <input
                        className="input"
                        inputMode="decimal"
                        value={base[t.code]?.base_price ?? ""}
                        onChange={(e) => setBase({ ...base, [t.code]: { ...base[t.code], base_price: e.target.value } })}
                        aria-label={`${t.name} standard price`}
                      />
                    </td>
                    <td>
                      <input
                        className="input"
                        type="number"
                        min={1}
                        max={30}
                        value={base[t.code]?.base_min_stay ?? "1"}
                        onChange={(e) => setBase({ ...base, [t.code]: { ...base[t.code], base_min_stay: e.target.value } })}
                        aria-label={`${t.name} standard minimum stay`}
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <div>
              <button className="btn primary" disabled={busy} onClick={saveBase}>
                Save standard prices
              </button>
            </div>
          </section>
        )}
      </main>
    </>
  );
}
