import { redirect } from "next/navigation";
import { AuthShell } from "@/components/AuthShell";
import { ResetPassword } from "@/components/ResetPassword";
import { getStaff } from "@/lib/session";

export const dynamic = "force-dynamic";
export const metadata = { title: "New password · Hestia PMS" };

/** Reached from the reset email's link, which signs the person in first. */
export default async function Page() {
  const staff = await getStaff();
  if (!staff) redirect(`/sign-in?error=${encodeURIComponent("That reset link has expired or was already used. Ask for a new one.")}`);
  return (
    <AuthShell>
      <ResetPassword email={staff.user.email} />
    </AuthShell>
  );
}
