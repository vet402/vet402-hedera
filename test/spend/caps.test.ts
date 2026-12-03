import assert from "node:assert/strict";
import test from "node:test";
import { decideSpend, type SpendInput } from "../../src/spend/spend.ts";

function input(overrides: Partial<SpendInput>): SpendInput {
  return {
    amountUsd: "0.05",
    asset: "HBAR",
    verdict: "ALLOW",
    payer: "agent",
    daySpentUsd: "0.00",
    ...overrides,
  };
}

test("rejects a payment over $0.10", () => {
  assert.deepEqual(decideSpend(input({ amountUsd: "0.11" })), {
    accepted: false,
    signed: false,
    reason: "amount",
  });
  assert.deepEqual(decideSpend(input({ amountUsd: "0.10", payer: "self-funded" })).reason, "ok");
});

test("rejects a day over $1.00", () => {
  assert.deepEqual(decideSpend(input({ amountUsd: "0.10", daySpentUsd: "0.91" })), {
    accepted: false,
    signed: false,
    reason: "day",
  });
  assert.equal(decideSpend(input({ amountUsd: "0.10", daySpentUsd: "0.90", payer: "self-funded" })).reason, "ok");
});

test("rejects a verdict other than ALLOW", () => {
  assert.equal(decideSpend(input({ verdict: "BLOCK" })).reason, "verdict");
  assert.equal(decideSpend(input({ verdict: "UNPROVEN" })).reason, "verdict");
  assert.equal(decideSpend(input({ verdict: "BLOCK" })).signed, false);
});

test("rejects an asset other than HBAR or HTS USDC", () => {
  assert.deepEqual(decideSpend(input({ asset: "ETH" })), {
    accepted: false,
    signed: false,
    reason: "asset",
  });
  assert.equal(decideSpend(input({ asset: "HTS_USDC" })).signed, true);
});

test("an agent payment over $0.05 stays unsigned", () => {
  assert.deepEqual(decideSpend(input({ amountUsd: "0.06" })), {
    accepted: true,
    signed: false,
    reason: "human-wait",
  });
});

test("a self-funded trial at $0.05 passes the wait check", () => {
  assert.deepEqual(decideSpend(input({ amountUsd: "0.05", payer: "self-funded" })), {
    accepted: true,
    signed: true,
    reason: "ok",
  });
});
