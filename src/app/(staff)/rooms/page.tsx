import { RoomSetup } from "@/components/RoomSetup";
import { requireStaff } from "@/lib/session";

export const metadata = { title: "Rooms · Hestia PMS" };

export default async function Page() {
  await requireStaff(["owner", "manager"]);
  return <RoomSetup />;
}
