"use client";
import { createContext, useContext } from "react";

export type Role = "owner" | "manager" | "front_desk";
export type Membership = { propertyId: string; role: Role; name: string; slug: string };
export type StaffInfo = { user: { id: string; email: string; name: string }; memberships: Membership[]; current: Membership };

const Ctx = createContext<StaffInfo | null>(null);

/** Who is signed in, at which hotels, and the hotel being worked on (set by the staff layout). */
export function StaffProvider({ staff, children }: { staff: StaffInfo; children: React.ReactNode }) {
  return <Ctx.Provider value={staff}>{children}</Ctx.Provider>;
}

export function useStaff(): StaffInfo {
  const s = useContext(Ctx);
  if (!s) throw new Error("useStaff outside the staff pages.");
  return s;
}

export const ROLE_LABEL: Record<Role, string> = { owner: "Owner", manager: "Manager", front_desk: "Front desk" };
export const manages = (role: Role) => role === "owner" || role === "manager";
