import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { BootRefused } from "../../src/boot/network.ts";
import { MainnetStopped } from "../../src/mainnet/budget.ts";
import { main, runMainnet } from "../../src/mainnet/run.ts";

const APPROVED = {
  HEDERA_NETWORK: "mainnet",
  VET402_MAINNET_APPROVED: "2026-12-03",
  VET402_MAINNET_CAP_USD: "0.90",
};

const RATE = { usdPerHbar: "1.00", source: "fixture-rate", at: "2026-12-03T00:00:00.000Z" };

function ledgerFile(): string {
  return join(mkdtempSync(join(tmpdir(), "vet402-mainnet-")), "mainnet_ledger.json");
}

function spy(): { calls: string[]; execute: () => Promise<void> } {
  const calls: string[] = [];
  return {
    calls,
    execute() {
      calls.push("execute");
      return Promise.resolve();
    },
  };
}

test("--dry prints the payee, the amount, and the network, and does not call execute", async () => {
  const seen = spy();
  const path = ledgerFile();
  let out = "";
  const code = await main(
    [
      "--dry",
      "--kind",
      "account-b-create",
      "--payee",
      "0.0.200",
      "--hbar",
      "0.05",
      "--rate",
      "1.00",
      "--rate-source",
      "fixture-rate",
      "--rate-at",
      "2026-12-03T00:00:00.000Z",
    ],
    {
      env: APPROVED,
      ledgerPath: path,
      stdout(chunk) {
        out += chunk;
      },
      stderr() {},
      execute: seen.execute,
    },
  );
  assert.equal(code, 0);
  assert.deepEqual(seen.calls, []);
  assert.equal(out, "network: mainnet\npayee: 0.0.200\namount: 0.05 HBAR (0.05000000 USD)\n");
});

test("--kind selects the payee class, so a topic above $0.01 stops before execute", async () => {
  const seen = spy();
  let err = "";
  const code = await main(
    [
      "--dry",
      "--kind",
      "hcs-topic",
      "--payee",
      "0.0.topic",
      "--hbar",
      "0.02",
      "--rate",
      "1.00",
      "--rate-source",
      "fixture-rate",
      "--rate-at",
      "2026-12-03T00:00:00.000Z",
    ],
    {
      env: APPROVED,
      ledgerPath: ledgerFile(),
      stdout() {},
      stderr(chunk) {
        err += chunk;
      },
      execute: seen.execute,
    },
  );
  assert.equal(code, 1);
  assert.equal(err, "refusing to send\n");
  assert.deepEqual(seen.calls, []);
});

test("a run without --dry does not call execute", async () => {
  const seen = spy();
  let err = "";
  const code = await main(
    ["--kind", "account-b-create", "--payee", "0.0.200", "--hbar", "0.05", "--rate", "1.00", "--rate-source", "fixture-rate", "--rate-at", "2026-12-03T00:00:00.000Z"],
    {
      env: APPROVED,
      ledgerPath: ledgerFile(),
      stdout() {},
      stderr(chunk) {
        err += chunk;
      },
      execute: seen.execute,
    },
  );
  assert.equal(code, 1);
  assert.equal(err, "refusing to send\n");
  assert.deepEqual(seen.calls, []);
});

test("stops over the $0.90 cap before execute", async () => {
  const seen = spy();
  const path = ledgerFile();
  const body = JSON.stringify({
    rows: [
      {
        kind: "hcs-topic",
        payer: "0.0.10968738",
        payee: "0.0.topic",
        hbar: "0.81000000",
        usd: "0.81",
        rate: { usdPerHbar: "1.00", source: "seed", at: "2026-12-03T00:00:00.000Z" },
      },
    ],
  });
  writeFileSync(path, body);
  const lines: string[] = [];
  await assert.rejects(
    () =>
      runMainnet({
        kind: "third-party-check",
        payee: "0.0.50",
        hbar: "0.10",
        rate: RATE,
        env: APPROVED,
        dry: true,
        ledgerPath: path,
        execute: seen.execute,
        stdout(line) {
          lines.push(line);
        },
      }),
    (error: unknown) => error instanceof MainnetStopped && error.reason === "cap",
  );
  assert.deepEqual(seen.calls, []);
  assert.deepEqual(lines, []);
  assert.equal(readFileSync(path, "utf8"), body);
});

test("stops a payee outside the allowlist before execute", async () => {
  const seen = spy();
  await assert.rejects(
    () =>
      runMainnet({
        kind: "facilitator",
        payee: "0.0.10968738",
        hbar: "0.01",
        rate: RATE,
        env: APPROVED,
        dry: true,
        ledgerPath: ledgerFile(),
        execute: seen.execute,
        stdout() {},
      }),
    (error: unknown) => error instanceof MainnetStopped && error.reason === "allowlist",
  );
  assert.deepEqual(seen.calls, []);
});

test("mainnet stops before execute when the approval env is missing or wrong", async () => {
  const envs = [
    { HEDERA_NETWORK: "mainnet" },
    { HEDERA_NETWORK: "mainnet", VET402_MAINNET_APPROVED: "2026-12-03" },
    { HEDERA_NETWORK: "mainnet", VET402_MAINNET_CAP_USD: "0.90" },
    { HEDERA_NETWORK: "mainnet", VET402_MAINNET_APPROVED: "2026-12-04", VET402_MAINNET_CAP_USD: "0.90" },
    { HEDERA_NETWORK: "mainnet", VET402_MAINNET_APPROVED: "2026-12-03", VET402_MAINNET_CAP_USD: "1.00" },
  ];
  for (const env of envs) {
    const seen = spy();
    await assert.rejects(
      () =>
        runMainnet({
          kind: "account-b-create",
          payee: "0.0.200",
          hbar: "0.05",
          rate: RATE,
          env,
          dry: true,
          ledgerPath: ledgerFile(),
          execute: seen.execute,
          stdout() {},
        }),
      (error: unknown) => error instanceof BootRefused,
    );
    assert.deepEqual(seen.calls, []);
  }
});

test("the mainnet entry does not send when the process is on testnet", async () => {
  const seen = spy();
  await assert.rejects(
    () =>
      runMainnet({
        kind: "account-b-create",
        payee: "0.0.200",
        hbar: "0.05",
        rate: RATE,
        env: { HEDERA_NETWORK: "testnet" },
        dry: true,
        ledgerPath: ledgerFile(),
        execute: seen.execute,
        stdout() {},
      }),
    (error: unknown) => error instanceof MainnetStopped,
  );
  assert.deepEqual(seen.calls, []);
});
