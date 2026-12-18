import { handle } from "@/lib/http";
import { deliveries } from "@/lib/outbox";

export const dynamic = "force-dynamic";

export async function GET() {
  return handle(() => deliveries());
}
