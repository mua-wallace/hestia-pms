import { redirect } from "next/navigation";
import { AuthShell } from "@/components/AuthShell";
import { SignIn } from "@/components/SignIn";
import { getStaff } from "@/lib/session";

export const dynamic = "force-dynamic";
export const metadata = { title: "Sign in · Hestia PMS" };

export default async function Page({ searchParams }: { searchParams: Promise<{ next?: string; error?: string; mode?: string }> }) {
  const { next, error, mode } = await searchParams;
  const safeNext = next && next.startsWith("/") && !next.startsWith("//") ? next : "/front-desk";
  if (await getStaff()) redirect(safeNext);
  return (
    <AuthShell>
      <SignIn next={safeNext} error={error ?? null} mode={mode === "up" ? "up" : "in"} />
    </AuthShell>
  );
}
