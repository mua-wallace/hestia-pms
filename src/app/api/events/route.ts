import { bus, type DeskEvent } from "@/lib/bus";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** Server-Sent Events: the front desk reloads what changed the moment it changes. */
export async function GET(request: Request) {
  const encoder = new TextEncoder();
  let cleanup = () => {};
  const stream = new ReadableStream({
    start(controller) {
      const send = (e: DeskEvent) => controller.enqueue(encoder.encode(`data: ${JSON.stringify(e)}\n\n`));
      const ping = setInterval(() => controller.enqueue(encoder.encode(`: ping\n\n`)), 15_000);
      bus.on("change", send);
      controller.enqueue(encoder.encode(`retry: 2000\ndata: ${JSON.stringify({ kind: "clock", at: new Date().toISOString() })}\n\n`));
      cleanup = () => {
        clearInterval(ping);
        bus.off("change", send);
      };
      request.signal.addEventListener("abort", () => {
        cleanup();
        try {
          controller.close();
        } catch {}
      });
    },
    cancel() {
      cleanup();
    },
  });
  return new Response(stream, { headers: { "content-type": "text/event-stream", "cache-control": "no-cache, no-transform", connection: "keep-alive" } });
}
