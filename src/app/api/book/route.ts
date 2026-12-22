import { body, handle, must } from "@/lib/http";
import { serviceSupabase } from "@/lib/supabase";

export const dynamic = "force-dynamic";

/** A guest books on the hotel's booking page. Only what a guest may choose is taken (the database also drops a room). */
export async function POST(request: Request) {
  return handle(
    async () => {
      const b = await body(request);
      const g = (b.guest ?? {}) as Record<string, unknown>;
      return must(
        await serviceSupabase().rpc("pms_public_book", {
          p_slug: String(b.hotel ?? ""),
          p: {
            arrival: b.arrival,
            departure: b.departure,
            type_code: b.type_code,
            adults: b.adults,
            kids: b.kids,
            eta: b.eta ?? null,
            requests: b.requests ?? null,
            guests: [{ full_name: g.full_name ?? "", email: g.email ?? "", phone: g.phone ?? null }],
          },
        }),
      );
    },
    { changes: true },
  );
}
