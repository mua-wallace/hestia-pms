import { test } from "node:test";
import assert from "node:assert/strict";
import { previewCopy, roomNo, typeCode } from "./hestiaRooms.ts";

const room = (number: string | null, type: string | null, type_code: string | null, floor: string | null = null) => ({ number, type, type_code, floor, housekeeping: null, out_of_order: false, reason: null });

test("Hestia's numbers and types as PMS ones", () => {
  assert.equal(roomNo(" 12a "), "12A");
  assert.equal(roomNo("!!"), null);
  assert.equal(typeCode("dbl", "Double"), "DBL");
  assert.equal(typeCode("jr suite", null), "JRSUITE");
  assert.equal(typeCode(null, "Family Room"), "FAMILYROOM");
  assert.equal(typeCode(null, null), "STD");
});

test("the preview: added, changed, unchanged, removed, skipped", () => {
  const p = previewCopy(
    [room("101", "Double", "DBL", "1"), room("102", "Double", "DBL", "2"), room("103", "Suite", "STE"), room("104", "Family", null), room("101", "Double", "DBL"), room("??", "X", null)],
    [
      { number: "101", type_code: "DBL", floor: "1" },
      { number: "102", type_code: "DBL", floor: "1" },
      { number: "999", type_code: "DBL", floor: null },
    ],
    ["DBL", "STE"],
  );
  assert.deepEqual(p, { add: ["103", "104"], change: ["102"], same: 1, remove: ["999"], skipped: ["101", "??"], newTypes: ["FAMILY"] });
});
