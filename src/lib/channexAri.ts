/*
 * Channex's ARI from the PMS's nights (pms_channex_ari): consecutive nights
 * with the same values become one date range, so a 500-day full sync is a
 * handful of values, not 500.
 */

export type Night = { night: string; availability: number; rate: number | string | null; min_stay: number; stop_sell: boolean };

export type AvailabilityValue = { property_id: string; room_type_id: string; date_from: string; date_to: string; availability: number };
export type RestrictionValue = {
  property_id: string;
  rate_plan_id: string;
  date_from: string;
  date_to: string;
  rate?: string;
  min_stay_arrival: number;
  stop_sell: boolean;
};

/** Runs of consecutive nights whose key is the same. */
export function runs<T extends { night: string }>(nights: T[], key: (n: T) => string): { from: T; to: T }[] {
  const out: { from: T; to: T }[] = [];
  for (const n of nights) {
    const last = out.at(-1);
    if (last && key(last.to) === key(n) && dayAfter(last.to.night) === n.night) last.to = n;
    else out.push({ from: n, to: n });
  }
  return out;
}

export function dayAfter(iso: string): string {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}

/** A Channex rate: a decimal string with two places; none when there is no price (the night is stop-sell then). */
export function channexRate(rate: number | string | null): string | undefined {
  const n = typeof rate === "string" ? Number(rate) : rate;
  return n != null && Number.isFinite(n) && n > 0 ? n.toFixed(2) : undefined;
}

export function ariValues(ids: { property: string; roomType: string; ratePlan: string }, nights: Night[]) {
  const availability: AvailabilityValue[] = runs(nights, (n) => String(n.availability)).map((r) => ({
    property_id: ids.property,
    room_type_id: ids.roomType,
    date_from: r.from.night,
    date_to: r.to.night,
    availability: Math.max(0, r.from.availability),
  }));
  const restrictions: RestrictionValue[] = runs(nights, (n) => `${channexRate(n.rate) ?? ""}|${n.min_stay}|${n.stop_sell}`).map((r) => {
    const rate = channexRate(r.from.rate);
    return {
      property_id: ids.property,
      rate_plan_id: ids.ratePlan,
      date_from: r.from.night,
      date_to: r.to.night,
      ...(rate ? { rate } : {}),
      min_stay_arrival: r.from.min_stay,
      stop_sell: r.from.stop_sell || !rate,
    };
  });
  return { availability, restrictions };
}

/** A revision from the feed, flat: JSON:API items carry their fields in "attributes". */
export function flatRevision(item: Record<string, unknown>): Record<string, unknown> {
  if (!item.attributes || typeof item.attributes !== "object") return item;
  const attributes = item.attributes as Record<string, unknown>;
  return { ...attributes, id: item.id ?? attributes.id };
}
