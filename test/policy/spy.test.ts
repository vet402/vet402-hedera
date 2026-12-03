import assert from "node:assert/strict";
import test from "node:test";
import { VetDeliveryPolicy } from "../../src/policy/VetDeliveryPolicy.ts";

const blockedUrl = "https://fixture.example/blocked";
const unprovenUrl = "https://fixture.example/unproven";

async function attempt(policy: VetDeliveryPolicy, method: string, url: string, sign: () => void) {
  try {
    await policy.preToolExecutionHook(
      {
        context: {},
        rawParams: { url },
        client: {},
        toolType: "transaction",
      },
      method,
    );
  } catch {
    return;
  }
  sign();
}

test("BLOCK calls the signature function zero times", async () => {
  let signatures = 0;
  let verifyCalls = 0;
  const policy = new VetDeliveryPolicy({
    readVerdict: () => "BLOCK",
    verifyNow: async () => {
      verifyCalls += 1;
      return "BLOCK";
    },
    withinCaps: () => true,
  });

  await attempt(policy, "transfer_hbar_tool", blockedUrl, () => {
    signatures += 1;
  });
  await attempt(policy, "x402_tool", blockedUrl, () => {
    signatures += 1;
  });

  assert.equal(verifyCalls, 0);
  assert.equal(signatures, 0);
});

test("UNPROVEN calls verify-now and keeps the signature count at zero until the verdict changes", async () => {
  let verdict: "ALLOW" | "UNPROVEN" | "BLOCK" = "UNPROVEN";
  let signatures = 0;
  let verifyCalls = 0;
  const policy = new VetDeliveryPolicy({
    readVerdict: () => verdict,
    verifyNow: async () => {
      verifyCalls += 1;
      return verdict;
    },
    withinCaps: () => true,
  });

  await attempt(policy, "transfer_hbar_tool", unprovenUrl, () => {
    signatures += 1;
  });
  assert.equal(verifyCalls, 1);
  assert.equal(signatures, 0);

  verdict = "ALLOW";
  await attempt(policy, "transfer_hbar_tool", unprovenUrl, () => {
    signatures += 1;
  });
  assert.equal(verifyCalls, 1);
  assert.equal(signatures, 1);
});
