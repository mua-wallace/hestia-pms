import { PmsError } from "@/lib/errors";
import { handle, must } from "@/lib/http";
import { photosForGuests } from "@/lib/roomPhotos";
import { serviceSupabase } from "@/lib/supabase";
import { isDate } from "@/lib/time";

export const dynamic = "force-dynamic";

/** The booking page: how many rooms of each type are free for the nights asked. ?hotel=<slug>&arrival=&departure= */
export async function GET(request: Request) {
  const url = new URL(request.url);
  return handle(async () => {
    const slug = url.searchParams.get("hotel") ?? "";
    const arrival = url.searchParams.get("arrival");
    const departure = url.searchParams.get("departure");
    if ((arrival && !isDate(arrival)) || (departure && !isDate(departure))) throw new PmsError("Pick an arrival and a later departure.");
    const a = must(await serviceSupabase().rpc("pms_public_availability", { p_slug: slug, p_arrival: arrival || null, p_departure: departure || null })) as { types: { photos: unknown }[] };
    return { ...a, types: photosForGuests(a.types) };
  });
}
