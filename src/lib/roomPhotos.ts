/*
 * Room photos: files in the public Storage bucket "room-photos", under
 * <property id>/<type code>/<uuid>.<ext>. Only the server writes there.
 */

export const PHOTO_BUCKET = "room-photos";
export const MAX_PHOTOS = 8;
export const MAX_PHOTO_BYTES = 5 * 1024 * 1024;

/** The public address of a stored photo. */
export function photoUrl(path: string, base = process.env.NEXT_PUBLIC_SUPABASE_URL ?? ""): string {
  return `${base.replace(/\/+$/, "")}/storage/v1/object/public/${PHOTO_BUCKET}/${path.split("/").map(encodeURIComponent).join("/")}`;
}

/** What a file really is, from its first bytes (never from its name or the browser's word). */
export function sniffImage(b: Uint8Array): { ext: "jpg" | "png" | "webp"; type: string } | null {
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return { ext: "jpg", type: "image/jpeg" };
  if (b.length >= 8 && [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a].every((v, i) => b[i] === v)) return { ext: "png", type: "image/png" };
  if (b.length >= 12 && String.fromCharCode(...b.slice(0, 4)) === "RIFF" && String.fromCharCode(...b.slice(8, 12)) === "WEBP") return { ext: "webp", type: "image/webp" };
  return null;
}

type WithPhotos = { photos?: unknown };
const paths = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);

/** For the Rooms page: each type's photos as {path, url}. */
export function photosForStaff<T extends WithPhotos>(types: T[]) {
  return types.map((t) => ({ ...t, photos: paths(t.photos).map((path) => ({ path, url: photoUrl(path) })) }));
}

/** For the booking page: each type's photos as addresses only. */
export function photosForGuests<T extends WithPhotos>(types: T[]) {
  return types.map((t) => ({ ...t, photos: paths(t.photos).map((p) => photoUrl(p)) }));
}
