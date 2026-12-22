import { Connection } from "@/components/Connection";
import { requireStaff } from "@/lib/session";

export const metadata = { title: "Connection & rooms · Hestia test PMS" };

export default async function Page() {
  await requireStaff(["owner", "manager"]);
  return <Connection />;
}
