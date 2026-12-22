import "server-only";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { cache } from "react";
import { PmsError } from "./errors";
import { userSupabase } from "./supabase";

export type Role = "owner" | "manager" | "front_desk";
export type Membership = { propertyId: string; role: Role; name: string; slug: string };
export type Staff = {
  user: { id: string; email: string; name: string };
  memberships: Membership[];
  /** The hotel being worked on: the one picked last (cookie), else the first. */
  current: Membership | null;
};

export const PROPERTY_COOKIE = "hpms_property";

/** Who is signed in and at which hotels; null when signed out. Once per request. */
export const getStaff = cache(async (): Promise<Staff | null> => {
  const sb = await userSupabase();
  const { data } = await sb.auth.getUser();
  const user = data.user;
  if (!user) return null;
  const { data: rows, error } = await sb.from("members").select("property_id, role, properties(name, slug)").eq("user_id", user.id);
  if (error) throw error;
  const memberships: Membership[] = (rows ?? [])
    .map((m) => {
      const p = m.properties as unknown as { name: string; slug: string } | null;
      return { propertyId: m.property_id as string, role: m.role as Role, name: p?.name ?? "", slug: p?.slug ?? "" };
    })
    .sort((a, b) => a.name.localeCompare(b.name));
  const picked = (await cookies()).get(PROPERTY_COOKIE)?.value;
  return {
    user: { id: user.id, email: user.email ?? "", name: (user.user_metadata?.full_name as string | undefined) ?? "" },
    memberships,
    current: memberships.find((m) => m.propertyId === picked) ?? memberships[0] ?? null,
  };
});

/** A staff page: signed out → /sign-in; no hotel yet → /new-hotel. */
export async function requireStaff(roles?: Role[]): Promise<Staff & { current: Membership }> {
  const staff = await getStaff();
  if (!staff) redirect("/sign-in");
  if (!staff.current) redirect("/new-hotel");
  if (roles && !roles.includes(staff.current.role)) redirect("/front-desk");
  return staff as Staff & { current: Membership };
}

/** An API call from the front desk: the client, the hotel and the role, or a 401/403. */
export async function staffApi(roles?: Role[]) {
  const staff = await getStaff();
  if (!staff) throw new PmsError("Sign in again.", 401);
  if (!staff.current) throw new PmsError("Create or join a hotel first.", 403);
  if (roles && !roles.includes(staff.current.role)) throw new PmsError("Only owners and managers can do this.", 403);
  return { sb: await userSupabase(), property: staff.current.propertyId, role: staff.current.role, staff };
}

export const canManage = (role: Role) => role === "owner" || role === "manager";
