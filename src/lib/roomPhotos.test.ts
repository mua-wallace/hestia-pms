import assert from "node:assert/strict";
import { test } from "node:test";
import { photoUrl, photosForGuests, sniffImage } from "./roomPhotos.ts";

test("photoUrl builds the public storage address", () => {
  assert.equal(photoUrl("a/KNG/b.jpg", "https://x.supabase.co/"), "https://x.supabase.co/storage/v1/object/public/room-photos/a/KNG/b.jpg");
});

test("sniffImage trusts bytes, not names", () => {
  assert.deepEqual(sniffImage(new Uint8Array([0xff, 0xd8, 0xff, 0xe0])), { ext: "jpg", type: "image/jpeg" });
  assert.equal(sniffImage(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))?.ext, "png");
  assert.equal(sniffImage(new TextEncoder().encode("RIFF\0\0\0\0WEBPVP8 "))?.ext, "webp");
  assert.equal(sniffImage(new TextEncoder().encode("<svg onload=alert(1)>")), null);
  assert.equal(sniffImage(new TextEncoder().encode("GIF89a")), null);
});

test("photosForGuests keeps only strings", () => {
  const [t] = photosForGuests([{ code: "K", photos: ["p/K/1.jpg", 3, null] }]);
  assert.equal(t!.photos.length, 1);
});
