import Link from "next/link";
import { serif } from "@/app/fonts";
import { KeyMark } from "./landing/KeyMark";
import { RoomPlan } from "./landing/RoomPlan";
import "@/app/landing.css";
import "@/app/auth.css";

/** The frame of the sign-in pages: the form on the left, the product on the right. */
export function AuthShell({ children }: { children: React.ReactNode }) {
  return (
    <div className={`lp au ${serif.variable}`}>
      <div className="au-form-side">
        <header className="au-top">
          <Link href="/" className="lp-brand au-brand" aria-label="Hestia PMS home">
            <KeyMark />
            <span>
              Hestia <em>PMS</em>
            </span>
          </Link>
        </header>
        <main className="au-main">{children}</main>
        <footer className="au-foot">
          <span>© {new Date().getFullYear()} Hestia</span>
          <Link href="/">Back to the website</Link>
        </footer>
      </div>
      <aside className="au-panel" aria-hidden>
        <div className="au-panel-glow" />
        <div className="au-panel-copy">
          <p className="lp-eyebrow">Hestia PMS</p>
          <h2>
            Your front desk,
            <br />
            <span>in step with every channel.</span>
          </h2>
        </div>
        <div className="au-panel-plan">
          <RoomPlan />
        </div>
        <ul className="au-panel-points">
          <li>Booking.com, Expedia and Airbnb through Channex</li>
          <li>Housekeeping in Hestia, both ways</li>
          <li>Owners, managers and front desk, each with their own screens</li>
        </ul>
      </aside>
    </div>
  );
}
