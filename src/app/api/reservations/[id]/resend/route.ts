import { handle, who } from "@/lib/http";
import { resend } from "@/lib/reservations";

export const dynamic = "force-dynamic";

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const id = Number((await params).id);
  return handle(() => resend(id, who(request)), { announce: true });
}
