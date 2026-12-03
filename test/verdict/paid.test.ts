import assert from "node:assert/strict";
import test from "node:test";
import { paidVerdict } from "../../src/verdict/paid.ts";

const issuedAt = "2026-12-04T03:00:00.000Z";
const fields = {
  verdict: "ALLOW" as const,
  paidTests30d: 2,
  delivered30d: 1,
  lastDeliveredAt: "2026-12-01T01:00:00.000Z",
  evidence: [{ txId: "0.0.11697046@1700000000.000000000", hcsSeq: 4 }],
};

test("an unpaid call returns HTTP 402 and the 0.001 HBAR price", () => {
  const signer = {
    id: "fixture-signer",
    sign() {
      throw new Error("signed before payment");
    },
  };

  assert.deepEqual(
    paidVerdict({ payment: null, issuedAt, ...fields, signer }),
    { status: 402, body: { priceHbar: "0.001", asset: "HBAR" } },
  );

  assert.deepEqual(
    paidVerdict({
      payment: { settled: true, amountHbar: "0.5", asset: "HBAR" },
      issuedAt,
      ...fields,
      signer,
    }),
    { status: 402, body: { priceHbar: "0.001", asset: "HBAR" } },
  );
});

test("a settled 0.001 HBAR payment returns every verdict field and expires 24 hours later", () => {
  const expiresAt = "2026-12-05T03:00:00.000Z";
  const signed = {
    verdict: fields.verdict,
    paidTests30d: fields.paidTests30d,
    delivered30d: fields.delivered30d,
    lastDeliveredAt: fields.lastDeliveredAt,
    evidence: fields.evidence,
    issuedAt,
    expiresAt,
  };
  const canonical = JSON.stringify(signed);

  const result = paidVerdict({
    payment: { settled: true, amountHbar: "0.001", asset: "HBAR" },
    issuedAt,
    ...fields,
    signer: {
      id: "fixture-signer",
      sign(message: string) {
        assert.equal(message, canonical);
        return "fixture-signature";
      },
    },
  });

  assert.deepEqual(result, {
    status: 200,
    body: {
      ...signed,
      signedBy: "fixture-signer",
      signature: "fixture-signature",
    },
  });
});
