import assert from "node:assert/strict";
import { STATUS_PATH } from "../../src/live/status.ts";
import { readFileSync } from "node:fs";
import test from "node:test";
import { BootRefused } from "../../src/boot/network.ts";
import {
  retainAllowanceFailure,
  runAllowanceExcess,
  type AllowanceIo,
} from "../../src/spend/allowance.ts";

test("a transfer above the allowance is retained as a failure", () => {
  const retained: Array<{ transactionId: string; status: string }> = [];
  const result = retainAllowanceFailure({
    allowanceTinybars: 1n,
    attemptedTinybars: 2n,
    submit: () => ({
      transactionId: "0.0.11697054@1700000000.000000000",
      status: "AMOUNT_EXCEEDS_ALLOWANCE",
    }),
    retain: (record) => {
      retained.push(record);
    },
  });

  assert.deepEqual(result, {
    retained: true,
    transactionId: "0.0.11697054@1700000000.000000000",
    status: "AMOUNT_EXCEEDS_ALLOWANCE",
  });
  assert.deepEqual(retained, [
    {
      transactionId: "0.0.11697054@1700000000.000000000",
      status: "AMOUNT_EXCEEDS_ALLOWANCE",
    },
  ]);
});

test("a missing account records waiting and does not submit the allowance transaction", async () => {
  const calls: string[] = [];
  const io = memoryIo({
    mirrorAccount: async () => ({ found: false, balance: null }),
    submit: async () => {
      calls.push("submit");
      return { transactionId: "unused", status: "SUCCESS" };
    },
  });
  const result = await runAllowanceExcess(io);
  assert.deepEqual(result, { waiting: true });
  assert.deepEqual(calls, []);
  assert.match(io.saved(), /^seq 7 waiting$/m);
});

test("a network other than testnet stops before the allowance transaction", async () => {
  const io = memoryIo({
    env: {},
    submit: async () => {
      throw new Error("submitted");
    },
  });
  await assert.rejects(() => runAllowanceExcess(io), (error: unknown) => error instanceof BootRefused);
});

test("the live allowance excess is retained, or the step records waiting", async () => {
  const result = await runAllowanceExcess();
  const status = readFileSync(STATUS_PATH, "utf8");
  if ("waiting" in result) {
    assert.match(status, /^seq 7 waiting$/m);
    return;
  }
  assert.equal(result.status, "AMOUNT_EXCEEDS_ALLOWANCE");
  assert.match(result.transactionId, /^0\.0\.\d+@\d+\.\d+$/);
  assert.match(status, new RegExp(`^seq 7 failed ${escapeRegExp(result.transactionId)} AMOUNT_EXCEEDS_ALLOWANCE$`, "m"));
});

function memoryIo(overrides: Partial<AllowanceIo>): AllowanceIo & { saved: () => string } {
  let saved = "";
  const io: AllowanceIo = {
    env: { HEDERA_NETWORK: "testnet" },
    statusText: () => saved,
    saveStatus: (text) => {
      saved = text;
    },
    filesExist: () => ({ A: true, B: true }),
    mirrorAccount: async () => ({ found: true, balance: 1_000_000_000n }),
    submit: async () => ({
      transactionId: "0.0.11697054@1700000000.000000000",
      status: "AMOUNT_EXCEEDS_ALLOWANCE",
    }),
    ...overrides,
  };
  return { ...io, saved: () => saved };
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
