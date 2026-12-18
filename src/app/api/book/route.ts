import { body, handle } from "@/lib/http";
import { createBooking, PmsError } from "@/lib/reservations";

export const dynamic = "force-dynamic";

/** The guest books on the website. Only what a guest may choose is taken. */
export async function POST(request: Request) {
  return handle(async () => {
    const b = await body(request);
    const g = (b.guest ?? {}) as Record<string, unknown>;
    if (!g.email) throw new PmsError("Add your email, so we can send the confirmation.");
    const r = createBooking(
      {
        arrival: String(b.arrival ?? ""),
        departure: String(b.departure ?? ""),
        type_code: String(b.type_code ?? ""),
        adults: Number(b.adults ?? 1),
        kids: Number(b.kids ?? 0),
        eta: (b.eta as string) || null,
        requests: (b.requests as string) || null,
        guests: [{ full_name: String(g.full_name ?? ""), email: String(g.email), phone: (g.phone as string) || null }],
        channel: "website",
      },
      "Guest (website)",
    );
    return { reference: r.reference, arrival: r.arrival, departure: r.departure, type_code: r.type_code, guest: r.guests[0]?.full_name };
  }, { announce: true });
}
