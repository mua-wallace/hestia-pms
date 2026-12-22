import { Channels } from "@/components/Channels";
import { requireStaff } from "@/lib/session";

export const metadata = { title: "Channels · Hestia test PMS" };

export default async function Page() {
  await requireStaff(["owner", "manager"]);
  return <Channels />;
}
