import { redirect } from "next/navigation";
import { getStaff } from "@/lib/session";

export const dynamic = "force-dynamic";
export const metadata = { title: "Book your stay" };

/** Each hotel has its own booking page (/book/<hotel>). Staff are taken to their hotel's. */
export default async function Page() {
  const staff = await getStaff();
  if (staff?.current) redirect(`/book/${staff.current.slug}`);
  return (
    <main className="page" style={{ maxWidth: 560 }}>
      <div className="card pad" style={{ display: "grid", gap: 8 }}>
        <h1>Book your stay</h1>
        <p className="muted" style={{ margin: 0 }}>
          Each hotel has its own booking page. Ask the hotel for its link.
        </p>
      </div>
    </main>
  );
}
