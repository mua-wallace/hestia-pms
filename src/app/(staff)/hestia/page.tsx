import { HestiaIntegration } from "@/components/Hestia";
import { requireStaff } from "@/lib/session";

export const metadata = { title: "Hestia · Hestia PMS" };

export default async function Page() {
  await requireStaff(["owner", "manager"]);
  return <HestiaIntegration />;
}
