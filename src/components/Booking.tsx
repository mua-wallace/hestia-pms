"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { serif } from "@/app/fonts";
import "@/app/booking.css";
import { api } from "./live";
import { money, type Quote } from "./money";

type RoomType = { code: string; name: string; max_guests: number; base_price: number | null; free: number | null; quote: Quote | null; photos: string[] };
type Avail = { hotel: string; today: string; currency: string; check_in_from: string; check_out_by: string; types: RoomType[] };
type Done = { reference: string; arrival: string; departure: string; guest: string; type_code: string; total_price: number | null; currency: string };
type Query = { arrival: string; departure: string; adults: number; kids: number };
type Step = "rooms" | "details";

const plus = (d: string, n: number) => {
  const x = new Date(`${d}T00:00:00Z`);
  x.setUTCDate(x.getUTCDate() + n);
  return x.toISOString().slice(0, 10);
};
const day = (d: string, o: Intl.DateTimeFormatOptions) => (d ? new Date(`${d}T12:00:00Z`).toLocaleDateString("en-GB", { ...o, timeZone: "UTC" }) : "–");
const short = (d: string) => day(d, { weekday: "short", day: "numeric", month: "short" });
const long = (d: string) => day(d, { weekday: "long", day: "numeric", month: "long", year: "numeric" });
const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;
const kidsText = (n: number) => `${n} ${n === 1 ? "child" : "children"}`;
const ARRIVAL_TIMES = ["", "12:00", "13:00", "14:00", "15:00", "16:00", "17:00", "18:00", "19:00", "20:00", "21:00", "22:00", "23:00"];
const EMPTY_GUEST = { full_name: "", email: "", phone: "", eta: "", requests: "" };

const price = (t: RoomType) => t.quote?.total ?? t.base_price ?? null;
const bookable = (t: RoomType, party: number) => t.free !== 0 && party <= t.max_guests + 1 && !t.quote?.problem;

/** What can honestly be said about a room type from its name alone: no invented amenities. */
function describe(t: RoomType) {
  const n = t.name.toLowerCase();
  const twin = /twin|two beds|2 beds/.test(n);
  const bed = twin ? "2 single beds" : /king/.test(n) ? "1 king bed" : /queen/.test(n) ? "1 queen bed" : /double/.test(n) ? "1 double bed" : /single/.test(n) ? "1 single bed" : null;
  const kind = /suite/.test(n) ? "suite" : /studio/.test(n) ? "studio" : "room";
  return { twin, bed, kind };
}

/** What a guest sees: dates, a room, their details. The booking goes straight to the front desk and to Hestia. */
export function Booking({ hotel }: { hotel: string }) {
  const [avail, setAvail] = useState<Avail | null>(null);
  const [loading, setLoading] = useState(true);
  const [q, setQ] = useState<Query>({ arrival: "", departure: "", adults: 2, kids: 0 });
  const [type, setType] = useState<string | null>(null);
  const [step, setStep] = useState<Step>("rooms");
  const [g, setG] = useState(EMPTY_GUEST);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<Done | null>(null);
  const [sending, setSending] = useState(false);

  useEffect(() => {
    api<Avail>(`/api/availability?hotel=${encodeURIComponent(hotel)}`)
      .then((a) => {
        setAvail(a);
        setQ((x) => ({ ...x, arrival: a.today, departure: plus(a.today, 2) }));
      })
      .catch((e) => {
        setError(e.message);
        setLoading(false);
      });
  }, [hotel]);

  useEffect(() => {
    if (!q.arrival || !q.departure) return;
    if (q.departure <= q.arrival) {
      setError("Your check-out date must be after your check-in date.");
      return;
    }
    setError(null);
    setLoading(true);
    // Only the answer for the dates now shown counts: an older one may arrive later.
    let stale = false;
    api<Avail>(`/api/availability?hotel=${encodeURIComponent(hotel)}&arrival=${q.arrival}&departure=${q.departure}`)
      .then((a) => !stale && setAvail(a))
      .catch((e) => !stale && setError(e.message))
      .finally(() => !stale && setLoading(false));
    return () => {
      stale = true;
    };
  }, [hotel, q.arrival, q.departure]);

  const party = q.adults + q.kids;
  const nights = q.arrival && q.departure ? Math.max(0, Math.round((Date.parse(q.departure) - Date.parse(q.arrival)) / 86_400_000)) : 0;
  const chosen = avail?.types.find((t) => t.code === type) ?? null;
  const cur = avail?.currency ?? "";

  // A room that no longer fits the dates or the party is let go.
  useEffect(() => {
    if (chosen && !bookable(chosen, party)) {
      setType(null);
      setStep("rooms");
    }
  }, [chosen, party]);

  // Bookable rooms first, then the cheapest.
  const rooms = useMemo(
    () => [...(avail?.types ?? [])].sort((a, b) => Number(bookable(b, party)) - Number(bookable(a, party)) || (price(a) ?? Infinity) - (price(b) ?? Infinity)),
    [avail, party],
  );
  const open = rooms.filter((t) => bookable(t, party)).length;

  const go = (s: Step) => {
    setStep(s);
    document.querySelector(".bk-steps-anchor")?.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  const book = async (e: React.FormEvent) => {
    e.preventDefault();
    setSending(true);
    setError(null);
    try {
      const r = await api<Done>("/api/book", {
        method: "POST",
        json: { hotel, ...q, type_code: type, eta: g.eta || null, requests: g.requests || null, guest: { full_name: g.full_name, email: g.email, phone: g.phone } },
      });
      setDone(r);
      window.scrollTo({ top: 0, behavior: "smooth" });
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSending(false);
    }
  };

  const restart = () => {
    setDone(null);
    setType(null);
    setStep("rooms");
    setG(EMPTY_GUEST);
  };

  return (
    <div className={`bk ${serif.variable}`}>
      <div className="bk-test" role="note">
        Test booking site · made-up hotel · no payment is taken
      </div>
      <header className="bk-nav">
        <div className="bk-wrap bk-nav-in">
          <span className="bk-logo">
            <span className="bk-logo-mark" aria-hidden>
              {(avail?.hotel ?? "H").slice(0, 1).toUpperCase()}
            </span>
            {avail?.hotel ?? " "}
          </span>
          <span className="bk-secure">
            <Ico d="M7 11V7a5 5 0 0 1 10 0v4M5 11h14v10H5z" /> Secure booking
          </span>
        </div>
      </header>

      <section className="bk-hero">
        <div className="bk-wrap">
          <p className="bk-eyebrow">Book direct with the hotel</p>
          <h1>{avail?.hotel ?? " "}</h1>
          <ul className="bk-facts">
            <li>
              <Ico d="M12 6v6l4 2M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20z" /> Check-in from {avail?.check_in_from ?? "–"}
            </li>
            <li>
              <Ico d="M12 6v6l4 2M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20z" /> Check-out by {avail?.check_out_by ?? "–"}
            </li>
            <li>
              <Ico d="M20 6 9 17l-5-5" /> Pay at the hotel
            </li>
            <li>
              <Ico d="M20 6 9 17l-5-5" /> Instant confirmation
            </li>
          </ul>
        </div>
      </section>

      {done ? (
        <Confirmed done={done} hotel={avail} roomName={avail?.types.find((t) => t.code === done.type_code)?.name ?? done.type_code} party={party} onAgain={restart} />
      ) : (
        <>
          <div className="bk-searchbar">
            <div className="bk-wrap">
              <form className="bk-search" onSubmit={(e) => e.preventDefault()}>
                <label className="bk-sf">
                  <span>Check-in</span>
                  <input
                    type="date"
                    min={avail?.today}
                    value={q.arrival}
                    onChange={(e) => e.target.value && setQ({ ...q, arrival: e.target.value, departure: q.departure <= e.target.value ? plus(e.target.value, 1) : q.departure })}
                  />
                </label>
                <label className="bk-sf">
                  <span>Check-out</span>
                  <input type="date" min={q.arrival ? plus(q.arrival, 1) : undefined} value={q.departure} onChange={(e) => e.target.value && setQ({ ...q, departure: e.target.value })} />
                </label>
                <Guests adults={q.adults} kids={q.kids} onChange={(adults, kids) => setQ({ ...q, adults, kids })} />
                <div className="bk-sf bk-sf-sum" aria-live="polite">
                  <span>Your stay</span>
                  <b>{nights ? plural(nights, "night") : "–"}</b>
                </div>
              </form>
            </div>
          </div>

          <div className="bk-wrap bk-steps-anchor">
            <ol className="bk-steps" aria-label="Booking steps">
              <li className={step === "rooms" ? "now" : "done"} aria-current={step === "rooms" ? "step" : undefined}>
                <span>{step === "rooms" ? "1" : "✓"}</span> Choose your room
              </li>
              <li className={step === "details" ? "now" : ""} aria-current={step === "details" ? "step" : undefined}>
                <span>2</span> Your details
              </li>
              <li>
                <span>3</span> Confirmation
              </li>
            </ol>
          </div>

          <main className="bk-wrap bk-main">
            <div className="bk-col">
              {error && (
                <div className="bk-alert" role="alert">
                  {error}
                </div>
              )}

              {step === "rooms" ? (
                <>
                  <div className="bk-listhead">
                    <h2>{!avail ? "Finding rooms…" : open ? `${plural(open, "room type")} available` : "Nothing available for these dates"}</h2>
                    <span>
                      {short(q.arrival)} – {short(q.departure)} · {plural(q.adults, "adult")}
                      {q.kids ? `, ${kidsText(q.kids)}` : ""}
                    </span>
                  </div>
                  {!avail && loading ? (
                    [0, 1, 2].map((i) => <div key={i} className="bk-card bk-skel" />)
                  ) : rooms.length === 0 ? (
                    <div className="bk-empty">This hotel has no rooms on its booking page yet.</div>
                  ) : (
                    <div className={`bk-list${loading ? " busy" : ""}`} aria-busy={loading}>
                      {rooms.map((t) => (
                        <RoomCard
                          key={t.code}
                          t={t}
                          party={party}
                          nights={nights}
                          currency={cur}
                          selected={type === t.code}
                          onPick={() => setType(t.code)}
                          onBook={() => {
                            setType(t.code);
                            go("details");
                          }}
                        />
                      ))}
                    </div>
                  )}
                </>
              ) : (
                chosen && (
                  <form className="bk-form" onSubmit={book}>
                    <button type="button" className="bk-back" onClick={() => go("rooms")}>
                      ← Change room
                    </button>
                    <section className="bk-panel">
                      <h2>Who&apos;s staying?</h2>
                      <p className="bk-sub">Your confirmation goes to this email. Use made-up details: this is a test hotel.</p>
                      <div className="bk-grid">
                        <label className="bk-field full">
                          Full name
                          <input required autoComplete="name" placeholder="e.g. Anna Muster" value={g.full_name} onChange={(e) => setG({ ...g, full_name: e.target.value })} />
                        </label>
                        <label className="bk-field">
                          Email address
                          <input required type="email" autoComplete="email" placeholder="you@example.com" value={g.email} onChange={(e) => setG({ ...g, email: e.target.value })} />
                        </label>
                        <label className="bk-field">
                          <span>
                            Phone number <em>optional</em>
                          </span>
                          <input type="tel" autoComplete="tel" value={g.phone} onChange={(e) => setG({ ...g, phone: e.target.value })} />
                        </label>
                      </div>
                    </section>
                    <section className="bk-panel">
                      <h2>Your arrival</h2>
                      <div className="bk-grid">
                        <label className="bk-field">
                          Estimated arrival time
                          <select value={g.eta} onChange={(e) => setG({ ...g, eta: e.target.value })}>
                            {ARRIVAL_TIMES.map((t) => (
                              <option key={t} value={t}>
                                {t ? `${t} – ${String(Number(t.slice(0, 2)) + 1).padStart(2, "0")}:00` : "I don't know yet"}
                              </option>
                            ))}
                          </select>
                          <small>Your room is ready from {avail?.check_in_from}.</small>
                        </label>
                        <label className="bk-field full">
                          <span>
                            Special requests <em>optional</em>
                          </span>
                          <textarea rows={3} placeholder="A quiet room, a cot, a late arrival…" value={g.requests} onChange={(e) => setG({ ...g, requests: e.target.value })} />
                          <small>The hotel does its best, but can&apos;t promise every request.</small>
                        </label>
                      </div>
                    </section>
                    <section className="bk-panel bk-pay">
                      <span className="bk-pay-ic">
                        <Ico d="M20 6 9 17l-5-5" />
                      </span>
                      <div>
                        <b>No payment needed today</b>
                        <p>You pay at the hotel during your stay.</p>
                      </div>
                    </section>
                    <button className="bk-btn big" disabled={sending}>
                      {sending ? "Confirming…" : "Complete booking"}
                    </button>
                  </form>
                )
              )}
            </div>

            <Summary hotel={avail} q={q} nights={nights} room={chosen} step={step} onContinue={() => go("details")} currency={cur} />
          </main>

          {step === "rooms" && chosen && (
            <div className="bk-mobilebar">
              <div>
                <b>{chosen.quote?.total != null ? money(chosen.quote.total, cur) : chosen.name}</b>
                <span>
                  {chosen.quote?.total != null ? `${chosen.name} · ` : ""}
                  {plural(nights, "night")} · {plural(party, "guest")}
                </span>
              </div>
              <button className="bk-btn" onClick={() => go("details")}>
                Continue
              </button>
            </div>
          )}
        </>
      )}

      <footer className="bk-foot">
        <div className="bk-wrap">
          <span>{avail?.hotel} · booking engine by Hestia PMS</span>
          <span>Test site: bookings here are made up and no payment is taken.</span>
        </div>
      </footer>
    </div>
  );
}

function RoomCard(p: { t: RoomType; party: number; nights: number; currency: string; selected: boolean; onPick: () => void; onBook: () => void }) {
  const { t, party, nights, currency, selected } = p;
  const d = describe(t);
  const sold = t.free === 0;
  const problem = t.quote?.problem ?? null;
  const off = !bookable(t, party);
  const total = t.quote?.total ?? null;
  return (
    <article className={`bk-card${selected ? " on" : ""}${off ? " off" : ""}`}>
      <Gallery name={t.name} {...gallery(t, d)} />
      <div className="bk-card-body">
        <div className="bk-card-top">
          <h3>{t.name}</h3>
          {!off && t.free !== null && t.free <= 2 && <span className="bk-scarce">Only {t.free} left</span>}
        </div>
        <ul className="bk-feats">
          <li>
            <Ico d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8z" /> Sleeps {t.max_guests}
            {t.max_guests < 3 ? " + cot" : ""}
          </li>
          {d.bed && (
            <li>
              <Ico d="M2 4v16M2 8h18a2 2 0 0 1 2 2v10M2 17h20M6 8v9" /> {d.bed}
            </li>
          )}
        </ul>
        <ul className="bk-perks">
          <li>
            <Ico d="M20 6 9 17l-5-5" /> No prepayment: pay at the hotel
          </li>
          <li>
            <Ico d="M20 6 9 17l-5-5" /> Instant confirmation
          </li>
        </ul>
      </div>
      <div className="bk-card-buy">
        {off ? (
          <p className="bk-why">{sold ? "Sold out for your dates" : problem ? problem : `Too small for ${party} guests`}</p>
        ) : (
          <>
            <div className="bk-price">
              {total != null ? (
                <>
                  <small>{plural(nights, "night")}</small>
                  <b>{money(total, currency)}</b>
                  {nights > 1 && <small>{money(total / nights, currency)} per night</small>}
                </>
              ) : t.base_price != null ? (
                <>
                  <small>from</small>
                  <b>{money(t.base_price, currency)}</b>
                  <small>per night</small>
                </>
              ) : (
                <>
                  <b className="bk-onreq">Rate at the hotel</b>
                  <small>The hotel confirms your price</small>
                </>
              )}
            </div>
            {selected ? (
              <button type="button" className="bk-btn" onClick={p.onBook}>
                Book this room
              </button>
            ) : (
              <button type="button" className="bk-btn ghost" onClick={p.onPick}>
                Select
              </button>
            )}
            {selected && <span className="bk-picked">✓ Selected</span>}
          </>
        )}
      </div>
    </article>
  );
}

function Summary({ hotel, q, nights, room, step, onContinue, currency }: { hotel: Avail | null; q: Query; nights: number; room: RoomType | null; step: Step; onContinue: () => void; currency: string }) {
  const total = room?.quote?.total ?? null;
  return (
    <aside className="bk-summary" aria-label="Your booking">
      <h2>Your booking</h2>
      <div className="bk-sum-dates">
        <div>
          <small>Check-in</small>
          <b>{short(q.arrival)}</b>
          <span>from {hotel?.check_in_from}</span>
        </div>
        <div>
          <small>Check-out</small>
          <b>{short(q.departure)}</b>
          <span>by {hotel?.check_out_by}</span>
        </div>
      </div>
      <dl className="bk-sum-rows">
        <div>
          <dt>Length of stay</dt>
          <dd>{plural(nights, "night")}</dd>
        </div>
        <div>
          <dt>Guests</dt>
          <dd>
            {plural(q.adults, "adult")}
            {q.kids ? `, ${kidsText(q.kids)}` : ""}
          </dd>
        </div>
        <div>
          <dt>Room</dt>
          <dd>{room ? room.name : <span className="bk-muted">Not chosen yet</span>}</dd>
        </div>
      </dl>
      {room && (
        <div className="bk-sum-total">
          <span>Total</span>
          <b>{total != null ? money(total, currency) : "At the hotel"}</b>
        </div>
      )}
      {room && <p className="bk-sum-note">Nothing to pay now: you pay at the hotel.</p>}
      {step === "rooms" && (
        <button className="bk-btn wide" disabled={!room} onClick={onContinue}>
          {room ? "Continue to your details" : "Choose a room to continue"}
        </button>
      )}
    </aside>
  );
}

function Guests({ adults, kids, onChange }: { adults: number; kids: number; onChange: (a: number, k: number) => void }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const click = (e: MouseEvent) => !box.current?.contains(e.target as Node) && setOpen(false);
    const key = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", click);
    document.addEventListener("keydown", key);
    return () => {
      document.removeEventListener("mousedown", click);
      document.removeEventListener("keydown", key);
    };
  }, [open]);
  const row = (label: string, hint: string, v: number, min: number, max: number, set: (n: number) => void) => (
    <div className="bk-step-row">
      <div>
        <b>{label}</b>
        <small>{hint}</small>
      </div>
      <div className="bk-stepper">
        <button type="button" aria-label={`Fewer ${label.toLowerCase()}`} disabled={v <= min} onClick={() => set(v - 1)}>
          −
        </button>
        <output aria-live="polite">{v}</output>
        <button type="button" aria-label={`More ${label.toLowerCase()}`} disabled={v >= max} onClick={() => set(v + 1)}>
          +
        </button>
      </div>
    </div>
  );
  return (
    <div className="bk-sf bk-guests" ref={box}>
      <span>Guests</span>
      <button type="button" className="bk-guests-btn" aria-expanded={open} aria-haspopup="dialog" onClick={() => setOpen(!open)}>
        {plural(adults, "adult")} · {kidsText(kids)}
      </button>
      {open && (
        <div className="bk-pop" role="dialog" aria-label="Guests">
          {row("Adults", "Age 13 or over", adults, 1, 4, (n) => onChange(n, kids))}
          {row("Children", "Age 0 to 12", kids, 0, 3, (n) => onChange(adults, n))}
          <button type="button" className="bk-btn wide" onClick={() => setOpen(false)}>
            Done
          </button>
        </div>
      )}
    </div>
  );
}

function Confirmed({ done, hotel, roomName, party, onAgain }: { done: Done; hotel: Avail | null; roomName: string; party: number; onAgain: () => void }) {
  const nights = Math.round((Date.parse(done.departure) - Date.parse(done.arrival)) / 86_400_000);
  return (
    <main className="bk-wrap bk-done">
      <div className="bk-done-card">
        <div className="bk-done-check" aria-hidden>
          <Ico d="M20 6 9 17l-5-5" />
        </div>
        <h1>You&apos;re booked, {done.guest.split(" ")[0]}!</h1>
        <p className="bk-sub">Your stay at {hotel?.hotel} is confirmed. The front desk already has it.</p>
        <div className="bk-ref">
          <small>Booking reference</small>
          <b>{done.reference}</b>
        </div>
        <div className="bk-sum-dates">
          <div>
            <small>Check-in</small>
            <b>{long(done.arrival)}</b>
            <span>from {hotel?.check_in_from}</span>
          </div>
          <div>
            <small>Check-out</small>
            <b>{long(done.departure)}</b>
            <span>by {hotel?.check_out_by}</span>
          </div>
        </div>
        <dl className="bk-sum-rows">
          <div>
            <dt>Room</dt>
            <dd>{roomName}</dd>
          </div>
          <div>
            <dt>Stay</dt>
            <dd>
              {plural(nights, "night")} · {plural(party, "guest")}
            </dd>
          </div>
          <div>
            <dt>Total</dt>
            <dd>{done.total_price != null ? `${money(done.total_price, done.currency)}, paid at the hotel` : "Paid at the hotel"}</dd>
          </div>
        </dl>
        <button className="bk-btn ghost" onClick={onAgain}>
          Make another booking
        </button>
      </div>
    </main>
  );
}

/** The hotel's own photos of the type; until it uploads some, sample photos that suit the bed and kind of room. */
function gallery(t: RoomType, d: ReturnType<typeof describe>): { photos: string[]; sample: boolean } {
  if (t.photos?.length) return { photos: t.photos, sample: false };
  const kings = ["king-1", "king-2", "king-3", "king-4"];
  let h = 0;
  for (const c of t.code) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  const k = (n: number) => kings[(h + n) % kings.length]!;
  const pick = d.twin ? ["twin-1", "king-4"] : d.kind === "suite" ? ["king-1", "suite-lounge", "king-3"] : d.kind === "studio" ? (h % 2 ? ["studio-1", k(0)] : [k(0), "studio-1"]) : [k(0), k(1), k(2)];
  return { photos: pick.map((n) => `/sample-rooms/${n}.jpg`), sample: true };
}

/** A room's photos on its card: one at a time, with arrows and a count. */
function Gallery({ name, photos, sample }: { name: string; photos: string[]; sample: boolean }) {
  const [i, setI] = useState(0);
  const n = photos.length;
  const go = (d: number) => setI((x) => (x + d + n) % n);
  return (
    <div className="bk-gal">
      {photos.map((src, k) => (
        // Plain <img>: hotel photos come from the PMS's storage, sample photos from /sample-rooms.
        // eslint-disable-next-line @next/next/no-img-element
        <img key={src} src={src} alt={k === i ? `${name}, photo ${k + 1} of ${n}` : ""} loading="lazy" className={k === i ? "on" : ""} aria-hidden={k !== i} />
      ))}
      {sample && <span className="bk-gal-sample">Sample photo</span>}
      {n > 1 && (
        <>
          <button type="button" className="bk-gal-btn prev" aria-label="Previous photo" onClick={() => go(-1)}>
            ‹
          </button>
          <button type="button" className="bk-gal-btn next" aria-label="Next photo" onClick={() => go(1)}>
            ›
          </button>
          <span className="bk-gal-count">
            {i + 1} / {n}
          </span>
        </>
      )}
    </div>
  );
}

function Ico({ d }: { d: string }) {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d={d} />
    </svg>
  );
}
