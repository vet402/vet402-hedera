import assert from "node:assert/strict";
import test from "node:test";
import { VetDeliveryPolicy, type Payee, type PayeeVerdict } from "../../src/policy/VetDeliveryPolicy.ts";

const allowed = "0.0.11697054";
const unknown = "0.0.9";

type Seen = Payee | string;

function policyFor(
  readVerdict: (payee: Seen) => PayeeVerdict,
  extras: {
    verifyNow?: (payee: Seen) => Promise<PayeeVerdict>;
    withinCaps?: (payee: Seen) => boolean;
  } = {},
): VetDeliveryPolicy {
  return new VetDeliveryPolicy({
    readVerdict,
    verifyNow: extras.verifyNow ?? (async () => "UNPROVEN"),
    withinCaps: extras.withinCaps ?? (() => true),
  });
}

async function attempt(
  target: VetDeliveryPolicy,
  method: string,
  rawParams: Record<string, unknown>,
  sign: () => void,
): Promise<void> {
  try {
    await target.preToolExecutionHook(
      {
        context: {},
        rawParams,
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

function idOf(payee: Seen): string {
  if (typeof payee === "string") return payee;
  return payee.accountId ?? payee.url ?? "";
}

test("transfer tools read the payee from transfers[].accountId", async () => {
  const seen: Seen[] = [];
  const target = policyFor((payee) => {
    seen.push(payee);
    return idOf(payee) === allowed ? "ALLOW" : "BLOCK";
  });

  let signatures = 0;
  const params = { transfers: [{ accountId: allowed, amount: 0.001 }] };
  await attempt(target, "transfer_hbar_tool", params, () => {
    signatures += 1;
  });
  await attempt(target, "transfer_hbar_with_allowance_tool", params, () => {
    signatures += 1;
  });

  assert.equal(signatures, 2);
  assert.deepEqual(seen, [{ accountId: allowed }, { accountId: allowed }]);
});

test("x402_tool is not a relevant tool", () => {
  const target = policyFor(() => "ALLOW");
  assert.equal(target.relevantTools.includes("x402_tool"), false);
  assert.deepEqual(target.relevantTools, [
    "transfer_hbar_tool",
    "transfer_hbar_with_allowance_tool",
  ]);
});

test("a call with no payee stays blocked", async () => {
  let reads = 0;
  let signatures = 0;
  const target = policyFor(() => {
    reads += 1;
    return "ALLOW";
  });

  const cases: Record<string, unknown>[] = [
    {},
    { url: "" },
    { transfers: [] },
    { transfers: [{ amount: 0.001 }] },
    { transfers: [{ accountId: "", amount: 0.001 }] },
  ];
  for (const rawParams of cases) {
    await attempt(target, "transfer_hbar_tool", rawParams, () => {
      signatures += 1;
    });
  }

  assert.equal(signatures, 0);
  assert.equal(reads, 0);
});

test("one UNPROVEN recipient blocks the whole transfer", async () => {
  const seen: string[] = [];
  const verified: string[] = [];
  const target = policyFor(
    (payee) => {
      const id = idOf(payee);
      seen.push(id);
      return id === unknown ? "UNPROVEN" : "ALLOW";
    },
    {
      verifyNow: async (payee) => {
        verified.push(idOf(payee));
        return "UNPROVEN";
      },
    },
  );

  let signatures = 0;
  await attempt(
    target,
    "transfer_hbar_tool",
    {
      transfers: [
        { accountId: allowed, amount: 0.001 },
        { accountId: unknown, amount: 0.001 },
      ],
    },
    () => {
      signatures += 1;
    },
  );

  assert.equal(signatures, 0);
  assert.deepEqual(seen, [allowed, unknown]);
  assert.deepEqual(verified, [unknown]);
});
