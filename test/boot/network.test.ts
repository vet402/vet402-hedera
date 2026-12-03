import assert from "node:assert/strict";
import test from "node:test";
import { BootRefused, startProcess } from "../../src/boot/network.ts";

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
