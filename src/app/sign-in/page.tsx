import { redirect } from "next/navigation";
import { SignIn } from "@/components/SignIn";
import { getStaff } from "@/lib/session";

export const dynamic = "force-dynamic";
export const metadata = { title: "Sign in · Hestia test PMS" };

export default async function Page({ searchParams }: { searchParams: Promise<{ next?: string; error?: string }> }) {
  const { next, error } = await searchParams;
  const safeNext = next && next.startsWith("/") && !next.startsWith("//") ? next : "/front-desk";
  if (await getStaff()) redirect(safeNext);
  return <SignIn next={safeNext} error={error ?? null} />;
}
