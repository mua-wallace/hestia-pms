import { redirect } from "next/navigation";
import { NewHotel } from "@/components/NewHotel";
import { getStaff } from "@/lib/session";
import { userSupabase } from "@/lib/supabase";

export const dynamic = "force-dynamic";
export const metadata = { title: "New hotel · Hestia test PMS" };

/** Someone signed in at no hotel yet: take up waiting invitations, else create a hotel. */
export default async function Page() {
  const staff = await getStaff();
  if (!staff) redirect("/sign-in");
  if (!staff.memberships.length) {
    const { data } = await (await userSupabase()).rpc("pms_accept_invites");
    if (data) redirect("/front-desk");
  }
  return <NewHotel first={!staff.memberships.length} email={staff.user.email} />;
}
