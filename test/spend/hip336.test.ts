import assert from "node:assert/strict";
import test from "node:test";
import { BootRefused } from "../../src/boot/network.ts";
import {
  HIP336_TINYBARS,
  allowanceApproval,
  approvedTransferLegs,
  hashscanUrl,
  runHip336,
  scheduleTransferLegs,
  type Hip336Io,
  type Hip336Name,
} from "../../scripts/hip336-testnet.ts";

const ACCOUNTS = { operator: "0.0.11697046", C: "0.0.11728467", B: "0.0.11697054" };
const AT = "2026-12-05T06:00:00.000Z";
const TX: Record<Hip336Name, string> = {
  allowance: "0.0.11697046@1700000000.000000001",
  spend: "0.0.11728467@1700000000.000000002",
  excess: "0.0.11728467@1700000000.000000003",
  schedule: "0.0.11697046@1700000000.000000004",
};

test("hip336 amounts approve 200000, spend 100000, exceed at 500000, and schedule 10000", () => {
  const approval = allowanceApproval(ACCOUNTS);
  assert.deepEqual(approval, {
    ownerAccountId: ACCOUNTS.operator,
    spenderAccountId: ACCOUNTS.C,
    tinybars: 200_000n,
  });

  const spend = approvedTransferLegs(ACCOUNTS, HIP336_TINYBARS.spend);
  assert.deepEqual(spend, [
    { accountId: ACCOUNTS.operator, tinybars: -100_000n, approved: true },
    { accountId: ACCOUNTS.B, tinybars: 100_000n, approved: false },
  ]);
  assert.equal(
    spend.reduce((sum, leg) => sum + leg.tinybars, 0n),
    0n,
  );
  assert.equal(HIP336_TINYBARS.spend <= HIP336_TINYBARS.allowance, true);

  const excess = approvedTransferLegs(ACCOUNTS, HIP336_TINYBARS.excess);
  assert.equal(excess[0]?.tinybars, -500_000n);
  assert.equal(excess[0]?.approved, true);
  assert.equal(excess[1]?.tinybars, 500_000n);
  assert.equal(HIP336_TINYBARS.excess > HIP336_TINYBARS.allowance, true);

  const schedule = scheduleTransferLegs(ACCOUNTS);
  assert.deepEqual(schedule, [
    { accountId: ACCOUNTS.operator, tinybars: -10_000n, approved: false },
    { accountId: ACCOUNTS.B, tinybars: 10_000n, approved: false },
  ]);
  assert.equal(
    schedule.reduce((sum, leg) => sum + leg.tinybars, 0n),
    0n,
  );
  assert.equal(
    hashscanUrl("0.0.11697046@1700000000.000000004?scheduled"),
    "https://hashscan.io/testnet/transaction/0.0.11697046-1700000000-000000004",
  );
});

test("an existing state file does not submit hip336 again", async () => {
  const calls: string[] = [];
  const existing = {
    network: "testnet" as const,
    records: (["allowance", "spend", "excess", "schedule"] as const).map((name) => ({
      name,
      transactionId: TX[name],
      status: name === "excess" ? "AMOUNT_EXCEEDS_ALLOWANCE" : "SUCCESS",
      hashscan: hashscanUrl(TX[name]),
      recordedAt: AT,
      ...(name === "schedule" ? { scheduleId: "0.0.99" } : {}),
    })),
  };
  const result = await runHip336(
    memoryIo({
      calls,
      stateText: `${JSON.stringify(existing)}\n`,
    }),
  );
  assert.equal(result.skipped, true);
  assert.deepEqual(calls, []);
  assert.equal(result.state.records[3]?.scheduleId, "0.0.99");
  assert.equal(result.state.records[2]?.status, "AMOUNT_EXCEEDS_ALLOWANCE");
});

test("an unreadable state file does not submit hip336", async () => {
  const calls: string[] = [];
  await assert.rejects(
    () => runHip336(memoryIo({ calls, stateText: "{" })),
    (error: unknown) => error instanceof Error && /refusing to send/.test(error.message),
  );
  assert.deepEqual(calls, []);
});

test("a network other than testnet stops before keys and hip336 transactions", async () => {
  const networks: Array<Hip336Io["env"]> = [
    {},
    { HEDERA_NETWORK: "" },
    { HEDERA_NETWORK: "previewnet" },
    { HEDERA_NETWORK: "mainnet" },
    {
      HEDERA_NETWORK: "mainnet",
      VET402_MAINNET_APPROVED: "2026-12-03",
      VET402_MAINNET_CAP_USD: "0.90",
    },
  ];
  for (const env of networks) {
    const calls: string[] = [];
    await assert.rejects(
      () => runHip336(memoryIo({ calls, env })),
      (error: unknown) => error instanceof BootRefused,
    );
    assert.deepEqual(calls, []);
  }
});

test("a fresh state sends each hip336 amount once and keeps the mirror status", async () => {
  const calls: string[] = [];
  let written = "";
  const result = await runHip336(
    memoryIo({
      calls,
      stateText: null,
      writeState(text) {
        written = text;
      },
    }),
  );

  assert.equal(result.skipped, false);
  assert.deepEqual(calls, ["key", "allowance:200000", "spend:100000", "excess:500000", "schedule:10000"]);
  assert.equal(result.state.network, "testnet");
  assert.deepEqual(
    result.state.records.map((row) => row.status),
    ["SUCCESS", "SUCCESS", "AMOUNT_EXCEEDS_ALLOWANCE", "SUCCESS"],
  );
  assert.equal(result.state.records[0]?.transactionId, TX.allowance);
  assert.equal(result.state.records[0]?.hashscan, hashscanUrl(TX.allowance));
  assert.equal(
    result.state.records[0]?.hashscan,
    "https://hashscan.io/testnet/transaction/0.0.11697046-1700000000-000000001",
  );
  assert.equal(result.state.records[0]?.recordedAt, AT);
  assert.equal("scheduleId" in (result.state.records[0] ?? {}), false);
  assert.equal(result.state.records[3]?.scheduleId, "0.0.99");
  assert.equal(written, `${JSON.stringify(result.state, null, 2)}\n`);
});

test("a recorded step is not submitted again", async () => {
  const calls: string[] = [];
  const partial = {
    network: "testnet" as const,
    records: [
      {
        name: "allowance" as const,
        transactionId: TX.allowance,
        status: "SUCCESS",
        hashscan: hashscanUrl(TX.allowance),
        recordedAt: AT,
      },
    ],
  };
  const result = await runHip336(
    memoryIo({
      calls,
      stateText: `${JSON.stringify(partial)}\n`,
    }),
  );
  assert.equal(result.skipped, false);
  assert.deepEqual(calls, ["key", "spend:100000", "excess:500000", "schedule:10000"]);
  assert.equal(result.state.records[0]?.transactionId, TX.allowance);
  assert.equal(result.state.records[0]?.recordedAt, AT);
  assert.deepEqual(
    result.state.records.map((row) => row.name),
    ["allowance", "spend", "excess", "schedule"],
  );
});

test("an excess the mirror accepts is not kept", async () => {
  let written = "";
  await assert.rejects(
    () =>
      runHip336(
        memoryIo({
          stateText: null,
          writeState(text) {
            written = text;
          },
          mirrorStatus: async () => "SUCCESS",
        }),
      ),
    (error: unknown) => error instanceof Error && /allowance excess was accepted/.test(error.message),
  );
  const saved = JSON.parse(written) as { records: Array<{ name: string }> };
  assert.deepEqual(
    saved.records.map((row) => row.name),
    ["allowance", "spend"],
  );
});

function memoryIo(overrides: {
  calls?: string[];
  env?: Hip336Io["env"];
  stateText?: string | null;
  writeState?: (text: string) => void;
  mirrorStatus?: (transactionId: string) => Promise<string>;
}): Hip336Io {
  const calls = overrides.calls ?? [];
  return {
    env: overrides.env ?? { HEDERA_NETWORK: "testnet" },
    readState: () => (overrides.stateText === undefined ? null : overrides.stateText),
    writeState: overrides.writeState ?? (() => undefined),
    now: () => new Date(AT),
    openKeyFile() {
      calls.push("key");
    },
    accounts: async () => ACCOUNTS,
    async submit(step) {
      calls.push(`${step.name}:${step.tinybars}`);
      if (step.name === "allowance") {
        assert.equal(step.approval?.ownerAccountId, ACCOUNTS.operator);
        assert.equal(step.approval?.spenderAccountId, ACCOUNTS.C);
        assert.equal(step.approval?.tinybars, HIP336_TINYBARS.allowance);
      }
      if (step.name === "spend" || step.name === "excess") {
        assert.equal(step.legs[0]?.approved, true);
        assert.equal(step.legs[0]?.tinybars, -step.tinybars);
        assert.equal(step.legs[1]?.approved, false);
        assert.equal(step.legs[1]?.tinybars, step.tinybars);
      }
      if (step.name === "schedule") {
        assert.deepEqual(step.legs, scheduleTransferLegs(ACCOUNTS));
      }
      return {
        transactionId: TX[step.name],
        status: "RECEIPT",
        ...(step.name === "schedule" ? { scheduleId: "0.0.99" } : {}),
      };
    },
    mirrorStatus:
      overrides.mirrorStatus ??
      (async (transactionId) => (transactionId === TX.excess ? "AMOUNT_EXCEEDS_ALLOWANCE" : "SUCCESS")),
  };
}
