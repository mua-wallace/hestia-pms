import { Settings } from "@/components/Settings";
import { requireStaff } from "@/lib/session";

export const metadata = { title: "Settings · Hestia PMS" };

export default async function Page() {
  await requireStaff(["owner", "manager"]);
  return <Settings />;
}
