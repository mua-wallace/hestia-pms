import type { Metadata } from "next";
import Link from "next/link";
import { KeyMark } from "@/components/landing/KeyMark";
import { RoomPlan } from "@/components/landing/RoomPlan";
import { getStaff } from "@/lib/session";
import { serif } from "./fonts";
import "./landing.css";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Hestia PMS · The calm front desk for independent hotels",
  description:
    "A property management system for independent hotels: a live room plan, prices by the night, Booking.com, Expedia and Airbnb through Channex, your own booking page, and housekeeping in Hestia.",
};

const FEATURES = [
  {
    id: "desk",
    kicker: "Front desk",
    title: "The room plan, live.",
    body: "Arrivals, departures, stayovers and turndowns at a glance. Assign rooms, move guests, check in and out from one screen: every desk sees the change at once.",
  },
  {
    id: "rates",
    kicker: "Rates",
    title: "Prices by the night.",
    body: "A base price and minimum stay per room type, then change any run of nights, or close them, in one step.",
  },
  {
    id: "team",
    kicker: "Team",
    title: "The right screen for each role.",
    body: "Owners, managers and front desk each see what their work needs. One sign-in covers every hotel you run.",
  },
  {
    id: "hestia",
    kicker: "Housekeeping",
    title: "Housekeeping knows first.",
    body: "Every stay goes to Hestia the moment it changes. When a room is cleaned or inspected there, the room plan shows it.",
  },
  {
    id: "book",
    kicker: "Direct",
    title: "Your own booking page.",
    body: "Guests book on your page with no commission, and the PMS picks their room the way your desk would.",
  },
  {
    id: "channels",
    kicker: "Channels",
    title: "Booking.com, Expedia, Airbnb.",
    body: "Through Channex, availability and prices for the next 500 days stay in step, and bookings, changes and cancellations land on the room plan by themselves.",
  },
];

const FLOW = [
  { t: "A guest books on Booking.com", d: "Or Expedia, Airbnb, your own page or the phone." },
  { t: "Channex passes it on", d: "The PMS takes it in and confirms it, once." },
  { t: "The PMS picks the room", d: "The best free room of the type, at once." },
  { t: "Hestia tells housekeeping", d: "The stay is on their phones within seconds." },
  { t: "Every channel updates", d: "One room fewer to sell, everywhere, within a minute." },
];

export default async function Landing() {
  const staff = await getStaff().catch(() => null);
  const signedIn = !!staff;
  const primary = signedIn ? { href: "/front-desk", label: "Open the front desk" } : { href: "/sign-in?mode=up", label: "Create your hotel" };

  return (
    <div className={`lp ${serif.variable}`}>
      <header className="lp-nav">
        <Link href="/" className="lp-brand" aria-label="Hestia PMS home">
          <KeyMark />
          <span>
            Hestia <em>PMS</em>
          </span>
        </Link>
        <nav aria-label="Sections">
          <a href="#features">Features</a>
          <a href="#flow">How it works</a>
          <a href="#channels">Channels</a>
        </nav>
        <div className="lp-nav-cta">
          {!signedIn && (
            <Link href="/sign-in" className="lp-link">
              Sign in
            </Link>
          )}
          <Link href={primary.href} className="lp-btn brass sm">
            {primary.label}
          </Link>
        </div>
      </header>

      <section className="lp-hero">
        <div className="lp-hero-glow" aria-hidden />
        <div className="lp-hero-copy">
          <p className="lp-eyebrow">Property management for independent hotels</p>
          <h1>
            <span className="l">Every room.</span>
            <span className="l">Every booking.</span>
            <span className="l accent">One calm front desk.</span>
          </h1>
          <p className="lp-lede">
            Hestia PMS keeps your room plan, your prices and your channels in step, and hands every stay to housekeeping the moment it changes.
          </p>
          <div className="lp-hero-cta">
            <Link href={primary.href} className="lp-btn brass">
              {primary.label}
              <Arrow />
            </Link>
            <a href="#flow" className="lp-btn ghost">
              See how a booking flows
            </a>
          </div>
          <ul className="lp-hero-points">
            <li>Booking.com, Expedia and Airbnb through Channex</li>
            <li>Housekeeping in Hestia, both ways</li>
            <li>Your own commission-free booking page</li>
          </ul>
        </div>
        <div className="lp-hero-visual">
          <RoomPlan />
        </div>
      </section>

      <section className="lp-strip" id="channels" aria-label="Connected to">
        <span className="lp-strip-label">In step with</span>
        <ul>
          <li>Booking.com</li>
          <li>Expedia</li>
          <li>Airbnb</li>
          <li>Channex</li>
          <li>Hestia housekeeping</li>
          <li>Your website</li>
        </ul>
      </section>

      <section className="lp-section" id="features">
        <div className="lp-section-head">
          <p className="lp-eyebrow dark">What it does</p>
          <h2>Everything the desk needs. Nothing it doesn&apos;t.</h2>
          <p>Built around the room plan, the screen a front desk lives in, with everything else feeding it.</p>
        </div>
        <div className="lp-bento">
          {FEATURES.map((f) => (
            <article key={f.id} className={`lp-card ${f.id}`}>
              <FeatureArt id={f.id} />
              <p className="lp-kicker">{f.kicker}</p>
              <h3>{f.title}</h3>
              <p>{f.body}</p>
            </article>
          ))}
        </div>
      </section>

      <section className="lp-flow-wrap" id="flow">
        <div className="lp-section-head light">
          <p className="lp-eyebrow">How it works</p>
          <h2>One booking, five places, no typing.</h2>
          <p>What happens when a guest books a room on Booking.com tonight.</p>
        </div>
        <ol className="lp-flow">
          {FLOW.map((s, i) => (
            <li key={s.t} style={{ ["--i" as string]: i }}>
              <span className="lp-flow-n">{String(i + 1).padStart(2, "0")}</span>
              <b>{s.t}</b>
              <span>{s.d}</span>
            </li>
          ))}
        </ol>
      </section>

      <section className="lp-facts" aria-label="In numbers">
        <div>
          <b>500</b>
          <span>days of prices and availability kept in step with every channel</span>
        </div>
        <div>
          <b>1</b>
          <span>connection code to link the PMS and Hestia, both ways</span>
        </div>
        <div>
          <b>3</b>
          <span>roles (owner, manager, front desk), each with its own screens</span>
        </div>
        <div>
          <b>0</b>
          <span>commission on bookings from your own page</span>
        </div>
      </section>

      <section className="lp-final">
        <div className="lp-final-card">
          <KeyMark big />
          <h2>Run your front desk on Hestia PMS.</h2>
          <p>Create your hotel, add your rooms and prices, and connect your channels when you&apos;re ready.</p>
          <div className="lp-hero-cta center">
            <Link href={primary.href} className="lp-btn brass">
              {primary.label}
              <Arrow />
            </Link>
            {!signedIn && (
              <Link href="/sign-in" className="lp-btn ghost">
                Sign in
              </Link>
            )}
          </div>
        </div>
      </section>

      <footer className="lp-foot">
        <span className="lp-brand small">
          <KeyMark />
          Hestia <em>PMS</em>
        </span>
        <span>© {new Date().getFullYear()} Hestia</span>
      </footer>
    </div>
  );
}

function Arrow() {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden>
      <path d="M3 8h10M9 4l4 4-4 4" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

/** A small drawing for each feature card, in the same language as the hero. */
function FeatureArt({ id }: { id: string }) {
  if (id === "desk")
    return (
      <div className="art art-desk" aria-hidden>
        {[0, 1, 2, 3, 4, 5].map((r) => (
          <div key={r} className="art-row">
            <i className={`b${r}`} />
            {r % 2 === 0 && <i className={`c${r}`} />}
          </div>
        ))}
      </div>
    );
  if (id === "rates")
    return (
      <div className="art art-rates" aria-hidden>
        {[120, 120, 150, 150, 120, 0, 0].map((p, i) => (
          <span key={i} className={p === 0 ? "closed" : p > 120 ? "high" : undefined}>
            {p === 0 ? "—" : p}
          </span>
        ))}
      </div>
    );
  if (id === "channels")
    return (
      <div className="art art-channels" aria-hidden>
        <span className="hub">PMS</span>
        <span className="ch booking">Booking.com</span>
        <span className="ch expedia">Expedia</span>
        <span className="ch airbnb">Airbnb</span>
      </div>
    );
  if (id === "hestia")
    return (
      <div className="art art-hk" aria-hidden>
        <span className="dirty">Dirty</span>
        <span className="arrow">→</span>
        <span className="clean">Clean</span>
        <span className="arrow">→</span>
        <span className="inspected">Inspected</span>
      </div>
    );
  if (id === "book")
    return (
      <div className="art art-book" aria-hidden>
        <span>Arrive · Fri</span>
        <span>Leave · Sun</span>
        <b>Book · 2 nights</b>
      </div>
    );
  return (
    <div className="art art-team" aria-hidden>
      <span className="owner">Owner</span>
      <span className="manager">Manager</span>
      <span className="desk">Front desk</span>
    </div>
  );
}
