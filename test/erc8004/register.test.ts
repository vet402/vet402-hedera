import assert from "node:assert/strict";
import test from "node:test";
import { keccak_256 } from "@noble/hashes/sha3.js";
import { secp256k1 } from "@noble/curves/secp256k1.js";
import { PrivateKey } from "@hiero-ledger/sdk";
import { BootRefused } from "../../src/boot/network.ts";
import { IDENTITY_CONTRACT, inspectFeedbackInput } from "../../src/erc8004/feedback.ts";
import {
  feedbackCallData,
  hashScanTransactionUrl,
  registerCallData,
  runRegister,
  signFeedbackAuth,
  type RegisterIo,
} from "../../src/erc8004/register.ts";

const client = "0x6a9ffaa29dbad4176d5b75bb568cb3a4b2284573";
const bytes32 = `0x${"ab".repeat(32)}`;

test("register() calldata is the no-argument selector", () => {
  assert.equal(Buffer.from(registerCallData()).toString("hex"), "1aa3a008");
});

test("a signed feedback auth recovers to the owner and fits giveFeedback", () => {
  const key = PrivateKey.generateECDSA();
  const signer = evmAddress(key);
  const auth = signFeedbackAuth(key, {
    agentId: 7n,
    clientAddress: client,
    indexLimit: 1n,
    expiry: 2_000_000_000n,
    chainId: 296n,
    registry: IDENTITY_CONTRACT.evmAddress,
    signerAddress: signer,
  });

  assert.equal(auth.length, 289);
  inspectFeedbackInput({
    agentId: 7n,
    clientAddress: client,
    score: 80,
    tag1: bytes32,
    tag2: bytes32,
    feedbackUri: "ipfs://fixture",
    feedbackHash: bytes32,
    feedbackAuth: `0x${Buffer.from(auth).toString("hex")}`,
  });
  assert.equal(recoverSigner(auth), signer);
});

test("giveFeedback calldata carries the auth and the published selector", () => {
  const auth = new Uint8Array(289);
  auth[0] = 0x7a;
  auth[288] = 0x1b;
  const data = feedbackCallData({
    agentId: 7n,
    score: 80,
    tag1: bytes32,
    tag2: bytes32,
    feedbackUri: "ipfs://fixture",
    feedbackHash: bytes32,
    feedbackAuth: auth,
  });
  assert.equal(Buffer.from(data.subarray(0, 4)).toString("hex"), "155e5bbd");
  assert.ok(Buffer.from(data).includes(Buffer.from(auth)));
});

test("a HashScan url keeps the account dots and splits the timestamp", () => {
  assert.equal(
    hashScanTransactionUrl("0.0.11697046@1700000000.000000001"),
    "https://hashscan.io/testnet/transaction/0.0.11697046-1700000000-000000001",
  );
});

test("a missing payer records waiting and does not register", async () => {
  const calls: string[] = [];
  const io = memoryIo({
    mirrorAccount: async () => ({ found: false, balance: null }),
    submit: async () => {
      calls.push("submit");
      return { transactionId: "unused", agentId: 1n };
    },
  });
  const result = await runRegister(io);
  assert.deepEqual(result, { waiting: true });
  assert.deepEqual(calls, []);
});

test("a network other than testnet stops before register", async () => {
  const calls: string[] = [];
  const io = memoryIo({
    env: {},
    submit: async () => {
      calls.push("submit");
      return { transactionId: "unused", agentId: 1n };
    },
  });
  await assert.rejects(() => runRegister(io), (error: unknown) => error instanceof BootRefused);
  assert.deepEqual(calls, []);
});

test("a ready payer registers once and a recorded agent is not registered again", async () => {
  const calls: string[] = [];
  const io = memoryIo({
    submit: async () => {
      calls.push("submit");
      return { transactionId: "0.0.11697046@1700000000.000000001", agentId: 7n };
    },
  });
  const created = await runRegister(io);
  assert.deepEqual(created, { transactionId: "0.0.11697046@1700000000.000000001", agentId: 7n });
  assert.deepEqual(calls, ["submit"]);
  assert.match(
    io.saved(),
    /^seq 11b register 0\.0\.11697046@1700000000\.000000001 agent 7 https:\/\/hashscan\.io\/testnet\/transaction\/0\.0\.11697046-1700000000-000000001$/m,
  );

  const again = await runRegister(io);
  assert.deepEqual(again, created);
  assert.deepEqual(calls, ["submit"]);
});

function recoverSigner(auth: Uint8Array): string {
  const head = auth.subarray(0, 224);
  const payloadHash = keccak_256(head);
  const prefix = new TextEncoder().encode("\x19Ethereum Signed Message:\n32");
  const framed = new Uint8Array(prefix.length + payloadHash.length);
  framed.set(prefix, 0);
  framed.set(payloadHash, prefix.length);
  const digest = keccak_256(framed);
  const signature = auth.subarray(224);
  const recovery = signature[64] - 27;
  const compact = secp256k1.Signature.fromBytes(signature.subarray(0, 64), "compact").addRecoveryBit(recovery);
  const pub = compact.recoverPublicKey(digest).toBytes(false);
  return `0x${Buffer.from(keccak_256(pub.subarray(1))).subarray(12).toString("hex")}`;
}

function evmAddress(key: PrivateKey): string {
  return `0x${key.publicKey.toEvmAddress().toLowerCase().replace(/^0x/, "")}`;
}

function memoryIo(overrides: Partial<RegisterIo> = {}): RegisterIo & { saved: () => string } {
  let saved = "";
  const io: RegisterIo = {
    env: { HEDERA_NETWORK: "testnet" },
    statusText: () => saved,
    saveStatus: (text) => {
      saved = text;
    },
    filesExist: () => ({ A: true, B: true }),
    mirrorAccount: async () => ({ found: true, balance: 1_000_000_000n }),
    ownedAgent: async () => null,
    submit: async () => {
      throw new Error("submitted");
    },
    ...overrides,
  };
  return { ...io, saved: () => saved };
}
