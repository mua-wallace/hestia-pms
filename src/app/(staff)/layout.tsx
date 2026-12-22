import { StaffProvider } from "@/components/StaffContext";
import { requireStaff } from "@/lib/session";

export const dynamic = "force-dynamic";

/** Every staff page: signed in, at a hotel. The session goes to the pages' client side. */
export default async function StaffLayout({ children }: { children: React.ReactNode }) {
  const { user, memberships, current } = await requireStaff();
  return <StaffProvider staff={{ user, memberships, current }}>{children}</StaffProvider>;
}
