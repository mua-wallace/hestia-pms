import { PmsError } from "@/lib/errors";
import { body, handle, must } from "@/lib/http";
import { staffApi } from "@/lib/session";

export const dynamic = "force-dynamic";

async function list() {
  const { sb, property } = await staffApi(["owner", "manager"]);
  const [m, i] = await Promise.all([
    sb.from("members").select("user_id, role, full_name, email, created_at").eq("property_id", property).order("created_at"),
    sb.from("invites").select("email, role, created_at").eq("property_id", property).order("created_at"),
  ]);
  return { members: must(m), invites: must(i) };
}

export async function GET() {
  return handle(list);
}

/** {"action": "invite", "email", "role"} · {"action": "cancel", "email"} · {"action": "remove", "user_id"} */
export async function POST(request: Request) {
  return handle(async () => {
    const { sb, property } = await staffApi(["owner", "manager"]);
    const b = await body(request);
    let result: string | null = null;
    if (b.action === "invite") result = must(await sb.rpc("pms_invite", { p_property: property, p_email: String(b.email ?? ""), p_role: String(b.role ?? "") })) as string;
    else if (b.action === "cancel") must(await sb.rpc("pms_cancel_invite", { p_property: property, p_email: String(b.email ?? "") }));
    else if (b.action === "remove") must(await sb.rpc("pms_remove_member", { p_property: property, p_user: String(b.user_id ?? "") }));
    else throw new PmsError("Unknown action.");
    return { ...(await list()), result };
  });
}
