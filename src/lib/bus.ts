import { EventEmitter } from "node:events";

/** Tells the open front desks that something changed (Server-Sent Events). */
export type DeskEvent = { kind: "reservation" | "delivery" | "settings" | "clock"; id?: number | string; at: string };

const g = globalThis as unknown as { __pmsBus?: EventEmitter };
export const bus = (g.__pmsBus ??= Object.assign(new EventEmitter(), {}).setMaxListeners(200));

export function announce(kind: DeskEvent["kind"], id?: number | string) {
  bus.emit("change", { kind, id, at: new Date().toISOString() } satisfies DeskEvent);
}
