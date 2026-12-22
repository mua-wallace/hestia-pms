"use client";
import { useEffect, useRef, useState } from "react";
import { browserSupabase } from "@/lib/supabaseBrowser";
import { useStaff } from "./StaffContext";

export type LiveEvent = { kind: "reservation" | "delivery" | "room" | "clock"; id?: number | string };

/**
 * Calls onChange whenever a stay or a webhook of this hotel changes (Supabase
 * Realtime, which only shows the signed-in person what they may read), and
 * every 30 seconds for the clock. True while the live link is up.
 */
export function useLive(onChange: (e: LiveEvent) => void): boolean {
  const { current } = useStaff();
  const [live, setLive] = useState(false);
  const ref = useRef(onChange);
  ref.current = onChange;

  useEffect(() => {
    const sb = browserSupabase();
    const filter = `property_id=eq.${current.propertyId}`;
    let gone = false;
    let channel: ReturnType<typeof sb.channel> | null = null;
    void (async () => {
      const { data } = await sb.auth.getSession();
      if (gone) return;
      if (data.session) await sb.realtime.setAuth(data.session.access_token);
      channel = sb
        .channel(`pms:${current.propertyId}`)
        .on("postgres_changes", { event: "*", schema: "public", table: "reservations", filter }, (p) =>
          ref.current({ kind: "reservation", id: (p.new as { id?: number })?.id ?? (p.old as { id?: number })?.id }),
        )
        .on("postgres_changes", { event: "*", schema: "public", table: "deliveries", filter }, (p) => ref.current({ kind: "delivery", id: (p.new as { id?: string })?.id }))
        .on("postgres_changes", { event: "*", schema: "public", table: "rooms", filter }, (p) => ref.current({ kind: "room", id: (p.new as { number?: string })?.number }))
        .subscribe((status) => {
          setLive(status === "SUBSCRIBED");
          // Changes missed while the link was down: load again once it is back.
          if (status === "SUBSCRIBED") ref.current({ kind: "clock" });
        });
    })();
    const tick = setInterval(() => ref.current({ kind: "clock" }), 30_000);
    return () => {
      gone = true;
      clearInterval(tick);
      if (channel) void sb.removeChannel(channel);
    };
  }, [current.propertyId]);
  return live;
}

export async function api<T = unknown>(url: string, init?: RequestInit & { json?: unknown }): Promise<T> {
  const res = await fetch(url, {
    ...init,
    headers: { ...(init?.json !== undefined ? { "content-type": "application/json" } : {}), ...init?.headers },
    body: init?.json !== undefined ? JSON.stringify(init.json) : init?.body,
    cache: "no-store",
  });
  if (res.status === 401) window.location.href = "/sign-in";
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error((data as { error?: string }).error ?? `Error ${res.status}`);
  return data as T;
}

export const fmtDate = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
export const fmtStamp = (iso: string | null) => (iso ? new Date(iso).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", second: "2-digit" }) : "");
