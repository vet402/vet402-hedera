import assert from "node:assert/strict";
import test from "node:test";
import { freeVerdict } from "../../src/verdict/free.ts";

const url = "https://fixture.example/seller";
const now = new Date("2026-12-04T00:00:00.000Z");

test("free verdict counts a fixture URL over 30 days and has no signature", () => {
  const result = freeVerdict(
    url,
    [
      {
        url,
        paidAt: "2026-12-01T00:00:00.000Z",
        deliveredAt: "2026-12-01T01:00:00.000Z",
      },
      {
        url,
        paidAt: "2026-12-02T00:00:00.000Z",
        deliveredAt: null,
      },
      {
        url,
        paidAt: "2026-10-01T00:00:00.000Z",
        deliveredAt: "2026-10-01T00:00:00.000Z",
      },
      {
        url: "https://fixture.example/other",
        paidAt: "2026-12-03T00:00:00.000Z",
        deliveredAt: "2026-12-03T00:00:00.000Z",
      },
    ],
    now,
  );

  assert.deepEqual(result, { paidTests30d: 2, delivered30d: 1 });
  assert.equal(Object.hasOwn(result, "signature"), false);
  assert.equal(Object.hasOwn(result, "signedBy"), false);
});
