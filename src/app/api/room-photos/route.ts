import { randomUUID } from "node:crypto";
import { PmsError } from "@/lib/errors";
import { body, handle, must } from "@/lib/http";
import { MAX_PHOTO_BYTES, MAX_PHOTOS, PHOTO_BUCKET, photosForStaff, sniffImage } from "@/lib/roomPhotos";
import { staffApi } from "@/lib/session";
import { serviceSupabase } from "@/lib/supabase";

export const dynamic = "force-dynamic";

type Sb = Awaited<ReturnType<typeof staffApi>>["sb"];

async function photosOf(sb: Sb, property: string, code: string): Promise<string[]> {
  const setup = must(await sb.rpc("pms_room_setup", { p_property: property })) as { types: { code: string; photos: string[] }[] };
  const t = setup.types.find((x) => x.code === code);
  if (!t) throw new PmsError(`There is no room type ${code}.`, 404);
  return t.photos ?? [];
}

async function setPhotos(sb: Sb, property: string, code: string, photos: string[]) {
  const dropped = must(await sb.rpc("pms_set_room_type_photos", { p_property: property, p_code: code, p_photos: photos })) as string[] | null;
  if (dropped?.length) await serviceSupabase().storage.from(PHOTO_BUCKET).remove(dropped);
}

async function answer(sb: Sb, property: string, code: string) {
  const setup = must(await sb.rpc("pms_room_setup", { p_property: property })) as { types: { code: string; photos: unknown }[] };
  const t = photosForStaff(setup.types).find((x) => x.code === code);
  return { code, photos: t?.photos ?? [] };
}

/**
 * Add photos to a room type (owners and managers): multipart form with "code" and one or more "file".
 * JPEG, PNG or WebP, 5 MB each, 8 per type. Checked by their bytes, stored under the hotel's own folder.
 */
export async function POST(request: Request) {
  return handle(async () => {
    const { sb, property } = await staffApi(["owner", "manager"]);
    const form = await request.formData().catch(() => null);
    if (!form) throw new PmsError("Send the photos as a form.");
    const code = String(form.get("code") ?? "").toUpperCase();
    const files = form.getAll("file").filter((f): f is File => f instanceof File);
    if (!files.length) throw new PmsError("Choose a photo.");
    const current = await photosOf(sb, property, code);
    if (current.length + files.length > MAX_PHOTOS) throw new PmsError(`A room type has ${MAX_PHOTOS} photos at most: ${MAX_PHOTOS - current.length} more can be added.`);

    const added: string[] = [];
    const storage = serviceSupabase().storage.from(PHOTO_BUCKET);
    try {
      for (const f of files) {
        if (f.size > MAX_PHOTO_BYTES) throw new PmsError(`${f.name} is over 5 MB.`);
        const bytes = new Uint8Array(await f.arrayBuffer());
        const kind = sniffImage(bytes);
        if (!kind) throw new PmsError(`${f.name} isn't a JPEG, PNG or WebP photo.`);
        const path = `${property}/${code}/${randomUUID()}.${kind.ext}`;
        const { error } = await storage.upload(path, bytes, { contentType: kind.type, cacheControl: "3600", upsert: false });
        if (error) throw new PmsError(`Couldn't store ${f.name}: ${error.message}`, 502);
        added.push(path);
      }
      await setPhotos(sb, property, code, [...current, ...added]);
    } catch (e) {
      if (added.length) await storage.remove(added);
      throw e;
    }
    return answer(sb, property, code);
  });
}

/** Reorder or remove a room type's photos: {"code", "photos": [paths in order]}. Removed files are deleted. */
export async function PUT(request: Request) {
  return handle(async () => {
    const { sb, property } = await staffApi(["owner", "manager"]);
    const b = await body(request);
    const code = String(b.code ?? "").toUpperCase();
    const photos = Array.isArray(b.photos) ? b.photos.filter((x): x is string => typeof x === "string") : [];
    await setPhotos(sb, property, code, photos);
    return answer(sb, property, code);
  });
}
