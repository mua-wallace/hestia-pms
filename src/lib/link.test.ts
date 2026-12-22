import { test } from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { connectionCode, readConnectionCode, verifySignature } from "./link.ts";

const CODE = "abcdefghijklmnopqrstuvwxyz012345";

test("a connection code carries the address and the one-time code", () => {
  const text = connectionCode("http://localhost:3200/", CODE);
  assert.match(text, /^hpms_[A-Za-z0-9_-]+$/);
  assert.deepEqual(readConnectionCode(`  ${text}\n`), { endpoint: "http://localhost:3200", code: CODE });
});

test("anything else is not a connection code", () => {
  assert.equal(readConnectionCode("pms_abc"), null);
  assert.equal(readConnectionCode(connectionCode("ftp://x", CODE)), null);
  assert.equal(readConnectionCode(connectionCode("https://pms.test/path", CODE)), null);
  assert.equal(readConnectionCode(connectionCode("https://pms.test", "short")), null);
  assert.equal(readConnectionCode(`hpms_${Buffer.from("not json").toString("base64url")}`), null);
});

test("signatures: right secret and fresh only", () => {
  const now = 1_800_000_000_000;
  const t = now / 1000;
  const body = '{"type":"room.status"}';
  const header = `t=${t},v1=${createHmac("sha256", "s3cret").update(`${t}.${body}`).digest("hex")}`;
  assert.deepEqual(verifySignature(header, body, "s3cret", now), { ok: true });
  assert.equal(verifySignature(header, body, "other", now).ok, false);
  assert.equal(verifySignature(header, `${body} `, "s3cret", now).ok, false);
  assert.equal(verifySignature(header, body, "s3cret", now + 301_000).ok, false);
  assert.equal(verifySignature(null, body, "s3cret", now).ok, false);
});
