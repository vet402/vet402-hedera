import assert from "node:assert/strict";
import test from "node:test";
import { BootRefused, gate, startProcess } from "../../src/boot/network.ts";

test("testnet continues to the client and does not open a key file", () => {
  const calls: string[] = [];
  const result = startProcess(
    { HEDERA_NETWORK: "testnet" },
    {
      createClient() {
        calls.push("client");
      },
      openKeyFile() {
        calls.push("key");
      },
    },
  );
  assert.equal(result, "continued");
  assert.deepEqual(calls, ["client"]);
});

test("testnet still continues when mainnet approval vars are absent or wrong", () => {
  assert.equal(gate({ HEDERA_NETWORK: "testnet" }), "testnet");
  const calls: string[] = [];
  const result = startProcess(
    {
      HEDERA_NETWORK: "testnet",
      VET402_MAINNET_APPROVED: "no",
      VET402_MAINNET_CAP_USD: "9.00",
    },
    {
      createClient() {
        calls.push("client");
      },
      openKeyFile() {
        calls.push("key");
      },
    },
  );
  assert.equal(result, "continued");
  assert.deepEqual(calls, ["client"]);
});

test("mainnet stops unless the approval stamp and the $0.90 cap are both exact", () => {
  const rejected: Array<{ HEDERA_NETWORK: "mainnet"; VET402_MAINNET_APPROVED?: string; VET402_MAINNET_CAP_USD?: string }> = [
    { HEDERA_NETWORK: "mainnet" },
    { HEDERA_NETWORK: "mainnet", VET402_MAINNET_APPROVED: "2026-12-03" },
    { HEDERA_NETWORK: "mainnet", VET402_MAINNET_CAP_USD: "0.90" },
    { HEDERA_NETWORK: "mainnet", VET402_MAINNET_APPROVED: "2026-12-04", VET402_MAINNET_CAP_USD: "0.90" },
    { HEDERA_NETWORK: "mainnet", VET402_MAINNET_APPROVED: "2026-12-03", VET402_MAINNET_CAP_USD: "0.91" },
    { HEDERA_NETWORK: "mainnet", VET402_MAINNET_APPROVED: "2026-12-03", VET402_MAINNET_CAP_USD: "0.9" },
    { HEDERA_NETWORK: "mainnet", VET402_MAINNET_APPROVED: "2026-12-03\n", VET402_MAINNET_CAP_USD: "0.90" },
  ];
  for (const env of rejected) {
    const calls: string[] = [];
    assert.throws(
      () =>
        startProcess(env, {
          createClient() {
            calls.push("client");
          },
          openKeyFile() {
            calls.push("key");
          },
        }),
      (error: unknown) => error instanceof BootRefused,
    );
    assert.deepEqual(calls, []);
  }
});

test("mainnet continues when the approval stamp and the $0.90 cap are both set, and still does not open a key file", () => {
  const calls: string[] = [];
  const result = startProcess(
    {
      HEDERA_NETWORK: "mainnet",
      VET402_MAINNET_APPROVED: "2026-12-03",
      VET402_MAINNET_CAP_USD: "0.90",
    },
    {
      createClient() {
        calls.push("client");
      },
      openKeyFile() {
        calls.push("key");
      },
    },
  );
  assert.equal(result, "continued");
  assert.deepEqual(calls, ["client"]);
  assert.equal(
    gate({
      HEDERA_NETWORK: "mainnet",
      VET402_MAINNET_APPROVED: "2026-12-03",
      VET402_MAINNET_CAP_USD: "0.90",
    }),
    "mainnet",
  );
});

test("any other HEDERA_NETWORK stops before a client and before a key file", () => {
  const values: Array<string | undefined> = [undefined, "", "mainnet", "previewnet", "testnet\n"];
  for (const HEDERA_NETWORK of values) {
    const calls: string[] = [];
    assert.throws(
      () =>
        startProcess(
          { HEDERA_NETWORK },
          {
            createClient() {
              calls.push("client");
            },
            openKeyFile() {
              calls.push("key");
            },
          },
        ),
      (error: unknown) => error instanceof BootRefused,
    );
    assert.deepEqual(calls, []);
  }
});
