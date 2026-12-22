import { Booking } from "@/components/Booking";

export const metadata = { title: "Book your stay" };

export default async function Page({ params }: { params: Promise<{ slug: string }> }) {
  return <Booking hotel={(await params).slug} />;
}
