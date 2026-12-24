/*
 * The landing page's hero picture: a room plan drawn in HTML, so it stays
 * sharp and light. Made-up guests; the motion is CSS only and stops for
 * anyone who prefers reduced motion.
 */

type Bar = { start: number; nights: number; guest: string; channel: Channel; isNew?: boolean; inHouse?: boolean };
type Channel = "booking" | "expedia" | "airbnb" | "direct" | "desk";
type Row = { room: string; type: string; hk: "clean" | "dirty" | "inspected" | "ooo"; bars: Bar[] };

const DAYS = ["Mon 14", "Tue 15", "Wed 16", "Thu 17", "Fri 18", "Sat 19", "Sun 20"];

const ROWS: Row[] = [
  { room: "101", type: "Double", hk: "inspected", bars: [{ start: 0, nights: 3, guest: "L. Moreau", channel: "booking", inHouse: true }, { start: 4, nights: 3, guest: "K. Tanaka", channel: "direct" }] },
  { room: "102", type: "Double", hk: "dirty", bars: [{ start: 1, nights: 2, guest: "A. Rossi", channel: "expedia" }, { start: 3, nights: 4, guest: "M. Keller", channel: "airbnb" }] },
  { room: "103", type: "Double", hk: "clean", bars: [{ start: 0, nights: 1, guest: "J. Smith", channel: "desk", inHouse: true }, { start: 2, nights: 2, guest: "S. Haddad", channel: "booking", isNew: true }] },
  { room: "201", type: "Twin", hk: "inspected", bars: [{ start: 0, nights: 5, guest: "The Andersens", channel: "airbnb", inHouse: true }] },
  { room: "202", type: "Twin", hk: "ooo", bars: [{ start: 3, nights: 3, guest: "P. Novak", channel: "expedia" }] },
  { room: "301", type: "Suite", hk: "clean", bars: [{ start: 1, nights: 4, guest: "E. Laurent", channel: "direct" }, { start: 5, nights: 2, guest: "R. Okafor", channel: "booking" }] },
];

const HK_LABEL = { clean: "Clean", dirty: "Dirty", inspected: "Inspected", ooo: "Out of order" };
const CHANNEL_LABEL: Record<Channel, string> = { booking: "Booking.com", expedia: "Expedia", airbnb: "Airbnb", direct: "Website", desk: "Front desk" };

export function RoomPlan() {
  return (
    <div className="lp-plan" aria-label="A room plan with bookings from Booking.com, Expedia, Airbnb, the hotel's website and the front desk" role="img">
      <div className="lp-plan-chrome">
        <span className="lp-plan-dots" aria-hidden>
          <i />
          <i />
          <i />
        </span>
        <span className="lp-plan-title">Front desk · Room plan</span>
        <span className="lp-plan-live">
          <i aria-hidden /> Live
        </span>
      </div>

      <div className="lp-plan-stats" aria-hidden>
        <div>
          <b>4</b>Arrivals
        </div>
        <div>
          <b>2</b>Departures
        </div>
        <div>
          <b>5</b>In house
        </div>
        <div>
          <b>86%</b>Occupied
        </div>
      </div>

      <div className="lp-grid" aria-hidden>
        <div className="lp-grid-head">
          <span>Room</span>
          {DAYS.map((d, i) => (
            <span key={d} className={i === 0 ? "today" : undefined}>
              {d}
            </span>
          ))}
        </div>
        {ROWS.map((r) => (
          <div className="lp-grid-row" key={r.room}>
            <div className="lp-room">
              <b>{r.room}</b>
              <span>{r.type}</span>
              <em className={`hk ${r.hk}`} title={HK_LABEL[r.hk]} />
            </div>
            <div className="lp-lane">
              {r.bars.map((b) => (
                <div
                  key={b.guest}
                  className={`lp-bar ${b.channel}${b.isNew ? " is-new" : ""}${b.inHouse ? " in-house" : ""}`}
                  style={{ gridColumn: `${b.start + 1} / span ${b.nights}` }}
                >
                  <span className="who">{b.guest}</span>
                  <span className="via">{CHANNEL_LABEL[b.channel]}</span>
                </div>
              ))}
              {r.hk === "ooo" && <div className="lp-ooo" style={{ gridColumn: "1 / span 3" }}>Out of order</div>}
            </div>
          </div>
        ))}
      </div>

      <div className="lp-toast lp-toast-booking" aria-hidden>
        <span className="lp-toast-icon booking">B</span>
        <div>
          <b>New booking · Booking.com</b>
          <span>S. Haddad · 2 nights · Room 103 assigned</span>
        </div>
      </div>
      <div className="lp-toast lp-toast-hk" aria-hidden>
        <span className="lp-toast-icon hk">✓</span>
        <div>
          <b>Room 101 inspected</b>
          <span>From housekeeping in Hestia</span>
        </div>
      </div>
    </div>
  );
}
