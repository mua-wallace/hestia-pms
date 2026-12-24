import { PmsError } from "@/lib/errors";
import { body, handle, must } from "@/lib/http";
import { PHOTO_BUCKET, photosForStaff } from "@/lib/roomPhotos";
import { staffApi } from "@/lib/session";
import { serviceSupabase } from "@/lib/supabase";

export const dynamic = "force-dynamic";

/** The Rooms page: room types, floors and rooms (owners and managers). */
async function read() {
  const { sb, property } = await staffApi(["owner", "manager"]);
  const setup = must(await sb.rpc("pms_room_setup", { p_property: property })) as { types: { code: string; photos: unknown }[] } & Record<string, unknown>;
  return { ...setup, types: photosForStaff(setup.types) };
}

export async function GET() {
  return handle(read);
}

const text = (v: unknown) => (typeof v === "string" ? v : "");
const texts = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);

/**
 * {"action": ...}: save_type {type}, delete_type {code}, add_floor {name},
 * rename_floor {from, to}, delete_floor {name}, reorder_floors {names},
 * add_room {room}, add_range {range}, update_rooms {numbers, type_code?, floor?},
 * delete_rooms {numbers}. Answers with the page's data and the action's result.
 */
export async function POST(request: Request) {
  return handle(async () => {
    const { sb, property } = await staffApi(["owner", "manager"]);
    const b = await body(request);
    const p = { p_property: property };
    let result: unknown = null;
    switch (b.action) {
      case "save_type":
        must(await sb.rpc("pms_save_room_type", { ...p, p: b.type ?? {} }));
        break;
      case "delete_type": {
        // The type's photos go with it.
        const before = must(await sb.rpc("pms_room_setup", p)) as { types: { code: string; photos: string[] }[] };
        const photos = before.types.find((t) => t.code === text(b.code))?.photos ?? [];
        must(await sb.rpc("pms_delete_room_type", { ...p, p_code: text(b.code) }));
        if (photos.length) await serviceSupabase().storage.from(PHOTO_BUCKET).remove(photos);
        break;
      }
      case "add_floor":
        must(await sb.rpc("pms_add_floor", { ...p, p_name: text(b.name) }));
        break;
      case "rename_floor":
        must(await sb.rpc("pms_rename_floor", { ...p, p_old: text(b.from), p_new: text(b.to) }));
        break;
      case "delete_floor":
        must(await sb.rpc("pms_delete_floor", { ...p, p_name: text(b.name) }));
        break;
      case "reorder_floors":
        must(await sb.rpc("pms_reorder_floors", { ...p, p_names: texts(b.names) }));
        break;
      case "add_room":
        must(await sb.rpc("pms_add_room", { ...p, p: b.room ?? {} }));
        break;
      case "add_range":
        result = must(await sb.rpc("pms_add_room_range", { ...p, p: b.range ?? {} }));
        break;
      case "update_rooms":
        result = must(await sb.rpc("pms_update_rooms", { ...p, p: { numbers: texts(b.numbers), type_code: text(b.type_code), floor: text(b.floor) } }));
        break;
      case "delete_rooms":
        result = must(await sb.rpc("pms_delete_rooms", { ...p, p_numbers: texts(b.numbers) }));
        break;
      default:
        throw new PmsError("Unknown action.");
    }
    return { result, ...(await read()) };
  });
}
