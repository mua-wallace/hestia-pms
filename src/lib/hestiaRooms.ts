/*
 * What "Copy rooms from Hestia" will do, worked out the way the database does
 * it (pms_copy_hestia_rooms): Hestia's numbers and type codes become PMS ones.
 */

export type HestiaRoom = { number: string | null; type: string | null; type_code: string | null; floor: string | null; housekeeping: string | null; out_of_order: boolean; reason: string | null };
export type PmsRoom = { number: string; type_code: string; floor: string | null };

export const roomNo = (n: string | null) => (n ?? "").replace(/[^A-Za-z0-9-]/g, "").toUpperCase().slice(0, 10) || null;

export function typeCode(code: string | null, name: string | null): string {
  return (code ?? "").replace(/[^A-Za-z0-9-]/g, "").toUpperCase().slice(0, 10) || (name ?? "").replace(/[^A-Za-z0-9]/g, "").toUpperCase().slice(0, 10) || "STD";
}

export type Preview = { add: string[]; change: string[]; same: number; remove: string[]; skipped: string[]; newTypes: string[] };

export function previewCopy(hestia: HestiaRoom[], pms: PmsRoom[], pmsTypes: string[]): Preview {
  const mine = new Map(pms.map((r) => [r.number, r]));
  const seen = new Set<string>();
  const types = new Set(pmsTypes);
  const p: Preview = { add: [], change: [], same: 0, remove: [], skipped: [], newTypes: [] };
  for (const h of hestia) {
    const no = roomNo(h.number);
    if (!no || seen.has(no)) {
      p.skipped.push(h.number ?? "");
      continue;
    }
    seen.add(no);
    const type = typeCode(h.type_code, h.type);
    if (!types.has(type)) {
      types.add(type);
      p.newTypes.push(type);
    }
    const r = mine.get(no);
    const floor = (h.floor ?? "").replace(/\s+/g, " ").trim().slice(0, 20) || null;
    if (!r) p.add.push(no);
    else if (r.type_code !== type || (r.floor ?? null) !== floor) p.change.push(no);
    else p.same += 1;
  }
  p.remove = pms.map((r) => r.number).filter((n) => !seen.has(n));
  return p;
}
