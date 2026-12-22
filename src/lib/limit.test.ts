import { test } from "node:test";
import assert from "node:assert/strict";
import { clientAddress, limiter } from "./limit.ts";

test("a limit per address and window", () => {
  const ok = limiter(2, 60_000);
  assert.equal(ok("a", 0), true);
  assert.equal(ok("a", 1), true);
  assert.equal(ok("a", 2), false);
  assert.equal(ok("b", 2), true);
  assert.equal(ok("a", 60_001), true);
});

test("the address the nearest proxy saw", () => {
  assert.equal(clientAddress(new Headers({ "x-forwarded-for": "6.6.6.6, 203.0.113.7" })), "203.0.113.7");
  assert.equal(clientAddress(new Headers({ "x-real-ip": "198.51.100.1" })), "198.51.100.1");
  assert.equal(clientAddress(new Headers()), "local");
});
