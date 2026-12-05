import assert from "node:assert/strict";
import { STATUS_PATH } from "../../src/live/status.ts";
import { readFileSync } from "node:fs";
import test from "node:test";
import { BootRefused } from "../../src/boot/network.ts";
import {
  IDENTITY_CONTRACT,
  REPUTATION_CONTRACT,
  feedbackRolesReady,
  implementationAbi,
  DELIVERY_SCORE_RULE,
  FEEDBACK_URI,
  inspectFeedbackInput,
  publishedContractsMatch,
  readVerifiedReputationAbi,
  reputationAbiAligns,
  runFeedback,
  scoreFromDelivery,
  type FeedbackInput,
  type FeedbackIo,
} from "../../src/erc8004/feedback.ts";

const client = "0x6a9ffaa29dbad4176d5b75bb568cb3a4b2284573";
const signer = "0x5ef4e96e7f0db187ca71bf1366fef63c863b4dd1";
const bytes32 = `0x${"ab".repeat(32)}`;

test("the published identity and reputation contracts are the spec pair", () => {
  assert.deepEqual(IDENTITY_CONTRACT, {
    contractId: "0.0.7098846",
    evmAddress: "0x4c74ebd72921d537159ed2053f46c12a7d8e5923",
  });
  assert.deepEqual(REPUTATION_CONTRACT, {
    contractId: "0.0.7098848",
    evmAddress: "0xc565edcba77e3abeade40bfd6cf6bf583b3293e0",
  });
  assert.equal(
    publishedContractsMatch(
      { contractId: "0.0.7098846", evmAddress: "0x4C74EBD72921D537159ED2053F46C12A7D8E5923" },
      { contractId: "0.0.7098848", evmAddress: "0xC565EDCBA77E3ABEADE40BFD6CF6BF583B3293E0" },
    ),
    true,
  );
  assert.equal(publishedContractsMatch(null, { contractId: "0.0.7098848", evmAddress: REPUTATION_CONTRACT.evmAddress }), false);
});

test("giveFeedback aligns only when the verified inputs match", () => {
  assert.equal(reputationAbiAligns(giveFeedbackAbi()), true);
  assert.equal(reputationAbiAligns([{ type: "function", name: "revokeFeedback", stateMutability: "nonpayable", inputs: [] }]), false);
  const wrongScore = giveFeedbackAbi();
  wrongScore[0].inputs[1].type = "uint256";
  assert.equal(reputationAbiAligns(wrongScore), false);
  assert.equal(reputationAbiAligns({ abi: giveFeedbackAbi() }), false);
});

test("the HashScan verifier must name ReputationRegistryUpgradeable", async () => {
  const calls: string[] = [];
  const abi = await readVerifiedReputationAbi(async (url) => {
    calls.push(String(url));
    if (String(url).includes("fields=proxyResolution")) {
      return jsonResponse({
        address: REPUTATION_CONTRACT.evmAddress,
        proxyResolution: {
          isProxy: true,
          implementations: [{ address: "0xcF4D195DB80483EFF011814a52D290BBAb340a77", name: "ReputationRegistryUpgradeable" }],
        },
      });
    }
    return jsonResponse({ abi: giveFeedbackAbi() });
  });
  assert.equal(reputationAbiAligns(abi), true);
  assert.deepEqual(calls, [
    "https://sourcify.dev/server/v2/contract/296/0xc565edcba77e3abeade40bfd6cf6bf583b3293e0?fields=proxyResolution",
    "https://sourcify.dev/server/v2/contract/296/0xcF4D195DB80483EFF011814a52D290BBAb340a77?fields=abi",
  ]);
  assert.equal(
    implementationAbi({
      address: REPUTATION_CONTRACT.evmAddress,
      proxyResolution: { isProxy: true, implementations: [{ name: "Other", address: "0x1" }] },
      implementationAbi: giveFeedbackAbi(),
    }),
    null,
  );
});

test("a feedback input must fit giveFeedback before any transaction", () => {
  inspectFeedbackInput(validInput());
  assert.throws(() => inspectFeedbackInput(validInput({ score: 101 })), /score>100/);
  assert.throws(() => inspectFeedbackInput(validInput({ score: 1.5 })), /score>100/);
  assert.throws(() => inspectFeedbackInput(validInput({ feedbackUri: "" })), /feedbackUri/);
  assert.throws(() => inspectFeedbackInput(validInput({ tag1: "0xabcd" })), /bytes32/);
  assert.throws(() => inspectFeedbackInput(validInput({ feedbackAuth: "0x11" })), /Invalid auth length/);
  assert.throws(
    () => inspectFeedbackInput(validInput({ feedbackAuth: auth({ agentId: 9n }) })),
    /AgentId mismatch/,
  );
  assert.throws(() => inspectFeedbackInput(validInput({ feedbackAuth: auth({ chainId: 295n }) })), /ChainId mismatch/);
  assert.throws(
    () => inspectFeedbackInput(validInput({ feedbackAuth: auth({ registry: "0x0000000000000000000000000000000000000001" }) })),
    /Registry mismatch/,
  );
  assert.throws(
    () => inspectFeedbackInput(validInput({ clientAddress: "0x0000000000000000000000000000000000000002" })),
    /Client mismatch/,
  );
});

test("a delivery score is 100 only when the purchase was delivered and the verdict is ALLOW", () => {
  assert.equal(
    DELIVERY_SCORE_RULE,
    "If delivered is true and the verdict is ALLOW, the score is 100. If delivered is false, the score is 0. Any other result scores 50.",
  );
  assert.equal(scoreFromDelivery(true, "ALLOW"), 100);
  assert.equal(scoreFromDelivery(false, "ALLOW"), 0);
  assert.equal(scoreFromDelivery(false, "BLOCK"), 0);
  assert.equal(scoreFromDelivery(true, "BLOCK"), 50);
  assert.equal(scoreFromDelivery(true, "UNPROVEN"), 50);
});

test("the delivery JSON states the same score rule as the code", () => {
  const body = JSON.parse(readFileSync("docs/agentic-markets-2026/erc8004/feedback-delivery.json", "utf8")) as {
    agentId: number;
    score: number;
    scoreRule: string;
    purchase: { message: { delivered: boolean } };
    verdict: { message: { to: string } };
  };
  assert.equal(body.agentId, 536);
  assert.equal(body.scoreRule, DELIVERY_SCORE_RULE);
  assert.equal(body.score, scoreFromDelivery(body.purchase.message.delivered, body.verdict.message.to));
});

test("the feedback URI is the raw delivery JSON on main", () => {
  assert.equal(
    FEEDBACK_URI,
    "https://raw.githubusercontent.com/vet402/vet402-hedera/main/docs/agentic-markets-2026/erc8004/feedback-delivery.json",
  );
});

test("feedback needs one owner account and a different client", () => {
  assert.equal(feedbackRolesReady(0n, 0n), false);
  assert.equal(feedbackRolesReady(1n, 1n), false);
  assert.equal(feedbackRolesReady(1n, 0n), true);
  assert.equal(feedbackRolesReady(0n, 2n), true);
});

test("a missing ABI records waiting and does not submit", async () => {
  const calls: string[] = [];
  const io = memoryIo({
    verifiedAbi: async () => null,
    submit: async () => {
      calls.push("submit");
      return "unused";
    },
  });
  const result = await runFeedback(io);
  assert.deepEqual(result, { waiting: true });
  assert.deepEqual(calls, []);
  assert.match(io.saved(), /^seq 11 waiting$/m);
});

test("a missing account or a zero balance records waiting and does not submit", async () => {
  for (const mirrorAccount of [
    async () => ({ found: false, balance: null }),
    async () => ({ found: true, balance: 0n }),
    async () => ({ found: true, balance: null }),
  ]) {
    const calls: string[] = [];
    const io = memoryIo({
      mirrorAccount,
      submit: async () => {
        calls.push("submit");
        return "unused";
      },
    });
    const result = await runFeedback(io);
    assert.deepEqual(result, { waiting: true });
    assert.deepEqual(calls, []);
    assert.match(io.saved(), /^seq 11 waiting$/m);
  }
});

test("a network other than testnet stops before the contracts", async () => {
  const calls: string[] = [];
  const io = memoryIo({
    env: {},
    mirrorContract: async () => {
      calls.push("mirror");
      return null;
    },
  });
  await assert.rejects(() => runFeedback(io), (error: unknown) => error instanceof BootRefused);
  assert.deepEqual(calls, []);
});

test("accounts without a distinct owner and client record waiting and do not submit", async () => {
  const calls: string[] = [];
  const io = memoryIo({
    canSubmit: async () => {
      calls.push("canSubmit");
      return feedbackRolesReady(0n, 0n);
    },
    submit: async () => {
      calls.push("submit");
      return "unused";
    },
  });
  const result = await runFeedback(io);
  assert.deepEqual(result, { waiting: true });
  assert.deepEqual(calls, ["canSubmit"]);
  assert.match(io.saved(), /^seq 11 waiting$/m);
});

test("an aligned ABI submits one feedback transaction when the roles are ready", async () => {
  const calls: string[] = [];
  const io = memoryIo({
    canSubmit: async () => {
      calls.push("canSubmit");
      return true;
    },
    submit: async () => {
      calls.push("submit");
      inspectFeedbackInput(validInput());
      return "0.0.11697054@1700000000.000000000";
    },
  });
  const result = await runFeedback(io);
  assert.deepEqual(result, { transactionId: "0.0.11697054@1700000000.000000000" });
  assert.deepEqual(calls, ["canSubmit", "submit"]);
  assert.match(io.saved(), /^seq 11 tx 0\.0\.11697054@1700000000\.000000000$/m);
});

test("the live step records a feedback transaction or waiting", async () => {
  const result = await runFeedback();
  const status = readFileSync(STATUS_PATH, "utf8");
  if ("waiting" in result) {
    assert.match(status, /^seq 11 waiting$/m);
    return;
  }
  assert.match(result.transactionId, /^0\.0\.\d+@\d+\.\d+$/);
  assert.match(status, new RegExp(`^seq 11 tx ${escapeRegExp(result.transactionId)}$`, "m"));
});

function giveFeedbackAbi(): Array<{
  type: string;
  name: string;
  stateMutability: string;
  inputs: Array<{ name: string; type: string }>;
}> {
  return [
    {
      type: "function",
      name: "giveFeedback",
      stateMutability: "nonpayable",
      inputs: [
        { name: "agentId", type: "uint256" },
        { name: "score", type: "uint8" },
        { name: "tag1", type: "bytes32" },
        { name: "tag2", type: "bytes32" },
        { name: "feedbackUri", type: "string" },
        { name: "feedbackHash", type: "bytes32" },
        { name: "feedbackAuth", type: "bytes" },
      ],
    },
  ];
}

function validInput(overrides: Partial<FeedbackInput> = {}): FeedbackInput {
  return {
    agentId: 1n,
    clientAddress: client,
    score: 80,
    tag1: bytes32,
    tag2: bytes32,
    feedbackUri: "ipfs://fixture",
    feedbackHash: bytes32,
    feedbackAuth: auth({}),
    ...overrides,
  };
}

function auth(overrides: {
  agentId?: bigint;
  client?: string;
  indexLimit?: bigint;
  expiry?: bigint;
  chainId?: bigint;
  registry?: string;
  signer?: string;
}): string {
  const words = [
    overrides.agentId ?? 1n,
    addressWord(overrides.client ?? client),
    overrides.indexLimit ?? 1n,
    overrides.expiry ?? 2_000_000_000n,
    overrides.chainId ?? 296n,
    addressWord(overrides.registry ?? IDENTITY_CONTRACT.evmAddress),
    addressWord(overrides.signer ?? signer),
  ];
  const head = words.map((word) => word.toString(16).padStart(64, "0")).join("");
  return `0x${head}${"11".repeat(65)}`;
}

function addressWord(value: string): bigint {
  return BigInt(value);
}

function jsonResponse(body: unknown): Response {
  return new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
}

function memoryIo(overrides: Partial<FeedbackIo> = {}): FeedbackIo & { saved: () => string } {
  let saved = "";
  const io: FeedbackIo = {
    env: { HEDERA_NETWORK: "testnet" },
    statusText: () => saved,
    saveStatus: (text) => {
      saved = text;
    },
    filesExist: () => ({ A: true, B: true }),
    mirrorAccount: async () => ({ found: true, balance: 1_000_000_000n }),
    mirrorContract: async (contractId) => {
      if (contractId === IDENTITY_CONTRACT.contractId) return { ...IDENTITY_CONTRACT };
      if (contractId === REPUTATION_CONTRACT.contractId) return { ...REPUTATION_CONTRACT };
      return null;
    },
    verifiedAbi: async () => giveFeedbackAbi(),
    canSubmit: async () => false,
    submit: async () => {
      throw new Error("submitted");
    },
    ...overrides,
  };
  return { ...io, saved: () => saved };
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
