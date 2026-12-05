import assert from "node:assert/strict";
import test from "node:test";
import { baseRecord } from "../../scripts/hcs-base-record.ts";

test("the Base settlement record names both Base hashes, ALLOW and chain 8453, and fits in one HCS message", () => {
  const record = baseRecord();
  assert.equal(record.chain, "eip155:8453");
  assert.equal(record.verdict, "ALLOW");
  assert.equal(record.swap_tx, "0xff16afa22c74f63f5890790d5ffdc1746a10548c191e17d2bb29044565d87eac");
  assert.equal(record.payment_tx, "0x8524bc6d7649e9bf7265dd056dc31246538e314bb2c7884e9995df98ef10cfab");
  assert.equal(record.fixture, false);
  assert.ok(new TextEncoder().encode(JSON.stringify(record)).byteLength <= 1024);
});
