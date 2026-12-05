import assert from "node:assert/strict";
import test from "node:test";
import { BootRefused } from "../../src/boot/network.ts";
import { readFileSync } from "node:fs";
import { runPaidVerdictPayment, type PaidLiveIo } from "../../src/verdict/paid-live.ts";
import { STATUS_PATH } from "../../src/live/status.ts";

const txId = "0.0.11697046@1700000000.000000000";

function harness(overrides: Partial<PaidLiveIo> = {}): PaidLiveIo & { saved: () => string; calls: string[] } {
  const calls: string[] = [];
  let saved = overrides.statusText?.() ?? "";
  const io: PaidLiveIo = {
    env: { HEDERA_NETWORK: "testnet" },
    statusText: () => saved,
    saveStatus: (text) => {
      saved = text;
    },
    filesExist: () => ({ A: true, B: true }),
    mirrorAccount: async () => ({ found: true, balance: 1_000_000_000n }),
    pay: async () => {
      calls.push("pay");
      return txId;
    },
    ...overrides,
  };
  if (overrides.saveStatus) {
    const inner = overrides.saveStatus;
    io.saveStatus = (text) => {
      saved = text;
      inner(text);
    };
  }
  if (overrides.statusText) {
    io.statusText = overrides.statusText;
  }
  return { ...io, calls, saved: () => saved };
}

test("a network other than testnet stops before a payment", async () => {
  const io = harness({
    env: {},
    filesExist: () => {
      throw new Error("key file checked");
    },
    mirrorAccount: async () => {
      throw new Error("mirror read");
    },
    pay: async () => {
      throw new Error("payment sent");
    },
  });
  await assert.rejects(() => runPaidVerdictPayment(io), (error: unknown) => error instanceof BootRefused);
});

test("a missing account, a missing file, a zero balance, or an unreadable balance records waiting and sends nothing", async () => {
  const cases: Partial<PaidLiveIo>[] = [
    { filesExist: () => ({ A: false, B: true }) },
    { filesExist: () => ({ A: true, B: false }) },
    { mirrorAccount: async () => ({ found: false, balance: null }) },
    { mirrorAccount: async () => ({ found: true, balance: 0n }) },
    { mirrorAccount: async () => ({ found: true, balance: null }) },
    {
      mirrorAccount: async () => {
        throw new Error("mirror unavailable");
      },
    },
  ];

  for (const partial of cases) {
    const io = harness(partial);
    const result = await runPaidVerdictPayment(io);
    assert.deepEqual(result, { waiting: true });
    assert.deepEqual(io.calls, []);
    assert.equal(io.saved(), "seq 4 waiting\n");
  }
});

test("one settled testnet payment is recorded and is not sent again", async () => {
  const io = harness();
  const first = await runPaidVerdictPayment(io);
  const second = await runPaidVerdictPayment(io);
  assert.deepEqual(first, { transactionId: txId });
  assert.deepEqual(second, { transactionId: txId });
  assert.deepEqual(io.calls, ["pay"]);
  assert.equal(io.saved(), `seq 4 tx ${txId}\n`);
});

test("the live step pays 0.001 HBAR on testnet or records waiting", async () => {
  const result = await runPaidVerdictPayment();
  if ("waiting" in result) {
    const status = readFileSync(STATUS_PATH, "utf8");
    assert.match(status, /^seq 4 waiting$/m);
    return;
  }
  assert.match(result.transactionId, /^0\.0\.\d+@\d+\.\d+$/);
});
