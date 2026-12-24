import { AppShell } from "@/components/AppShell";
import { StaffProvider } from "@/components/StaffContext";
import { requireStaff } from "@/lib/session";

export const dynamic = "force-dynamic";

/** Every staff page: signed in, at a hotel, inside the app's frame. */
export default async function StaffLayout({ children }: { children: React.ReactNode }) {
  const { user, memberships, current } = await requireStaff();
  return (
    <StaffProvider staff={{ user, memberships, current }}>
      <AppShell>{children}</AppShell>
    </StaffProvider>
  );
}
