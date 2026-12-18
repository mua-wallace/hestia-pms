import "server-only";
import { announce } from "./bus";
import { deliverDue } from "./outbox";
import { tick } from "./reservations";

const g = globalThis as unknown as { __pmsHeartbeat?: NodeJS.Timeout };

export function startHeartbeat() {
  if (g.__pmsHeartbeat) return;
  const beat = () => {
    try {
      tick();
      announce("clock");
    } catch (e) {
      console.error("[pms] clock", e);
    }
    deliverDue().catch((e) => console.error("[pms] webhooks", e));
  };
  g.__pmsHeartbeat = setInterval(beat, 20_000);
  setTimeout(beat, 1_000);
}
