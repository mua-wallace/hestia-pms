import { body, handle, who } from "@/lib/http";
import { createBooking, type BookingInput } from "@/lib/reservations";

export const dynamic = "force-dynamic";

/** The front desk takes a booking (walk-in, phone). */
export async function POST(request: Request) {
  return handle(async () => createBooking({ ...((await body(request)) as BookingInput), channel: "front_desk" }, who(request)), { announce: true });
}
