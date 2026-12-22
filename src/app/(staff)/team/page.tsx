import { Team } from "@/components/Team";
import { requireStaff } from "@/lib/session";

export const metadata = { title: "Team · Hestia test PMS" };

export default async function Page() {
  await requireStaff(["owner", "manager"]);
  return <Team />;
}
