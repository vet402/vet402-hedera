import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { BootRefused } from "../../src/boot/network.ts";
import { encodeMessage, fixtureMessages, topicCreateSpec } from "../../src/hcs/topic.ts";
import { runTopicAudit, type TopicIo } from "../../src/hcs/topic-live.ts";
import { STATUS_PATH } from "../../src/live/status.ts";

const seller = "https://fixture.example/seller";
const sellerHash = "7149c996632971042218d6617fbd20ea86e69084bdf3f65111c73ecd31a38e65";

test("the topic keeps the memo, the submit key, and an empty admin key", () => {
  assert.deepEqual(topicCreateSpec("fixture-submit-key"), {
    memo: "vet402 x402 purchase receipts v1",
    submitKey: "fixture-submit-key",
    adminKey: null,
  });
});

test("fixture messages cover every kind and store a third party as a hash", () => {
  const messages = fixtureMessages(seller);
  assert.deepEqual(
    messages,
    [
      {
        kind: "purchase",
        delivered: true,
        promise_ok: true,
        latency_ms: 42,
        response_sha256: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
        paid_by: "vet402",
        rules_version: "v1",
        third_party: sellerHash,
      },
      { kind: "verdict", from: "UNPROVEN", to: "ALLOW" },
      { kind: "refusal", refusal: "not_in_ledger" },
      { kind: "policy_changed", policy_change: "caps-v1" },
      {
        kind: "daily_root",
        daily_root: "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
      },
      { kind: "budget_reached", cap: "one-payment" },
    ],
  );
  assert.equal(JSON.stringify(messages).includes(seller), false);
  for (const message of messages) {
    assert.ok(encodeMessage(message).byteLength <= 1024);
  }
});

test("a message stops at 1024 bytes", () => {
  const kept = encodeMessage({ kind: "budget_reached", cap: "x".repeat(990) });
  assert.equal(kept.byteLength, 1024);
  assert.throws(() => encodeMessage({ kind: "budget_reached", cap: "x".repeat(991) }), /1024/);
});

test("a missing account records waiting and does not create a topic", async () => {
  const calls: string[] = [];
  const io = memoryIo({
    mirrorAccount: async () => ({ found: false, balance: null }),
    createAndSubmit: async () => {
      calls.push("create");
      throw new Error("created");
    },
  });
  const result = await runTopicAudit(io);
  assert.deepEqual(result, { waiting: true });
  assert.deepEqual(calls, []);
  assert.match(io.saved(), /^seq 8 waiting$/m);
});

test("a network other than testnet stops before the topic", async () => {
  await assert.rejects(
    () => runTopicAudit(memoryIo({ env: {} })),
    (error: unknown) => error instanceof BootRefused,
  );
});

test("the live topic matches the spec or the step records waiting", async () => {
  const result = await runTopicAudit();
  const status = readFileSync(STATUS_PATH, "utf8");
  if ("waiting" in result) {
    assert.match(status, /^seq 8 waiting$/m);
    return;
  }
  assert.match(result.topicId, /^0\.0\.\d+$/);
  assert.equal(result.memo, "vet402 x402 purchase receipts v1");
  assert.equal(result.adminKey, null);
  assert.equal(result.submitKeyPresent, true);
  assert.ok(result.messageCount >= 6);
  const page = (await (
    await fetch(
      `https://testnet.mirrornode.hedera.com/api/v1/topics/${result.topicId}/messages?limit=100&order=asc`,
    )
  ).json()) as { messages?: Array<{ sequence_number: number; message: string }> };
  const decoded = (page.messages ?? [])
    .slice()
    .sort((left, right) => left.sequence_number - right.sequence_number)
    .map((row) => Buffer.from(row.message, "base64").toString("utf8"));
  assert.deepEqual(
    decoded.slice(0, 6),
    fixtureMessages(seller).map((message) => JSON.stringify(message)),
  );
  assert.match(status, new RegExp(`^seq 8 topic ${result.topicId}$`, "m"));
});

function memoryIo(overrides: Partial<TopicIo> = {}): TopicIo & { saved: () => string } {
  let saved = "";
  const io: TopicIo = {
    env: { HEDERA_NETWORK: "testnet" },
    statusText: () => saved,
    saveStatus: (text) => {
      saved = text;
    },
    filesExist: () => ({ A: true, B: true }),
    mirrorAccount: async () => ({ found: true, balance: 1_000_000_000n }),
    createAndSubmit: async () => ({
      topicId: "0.0.1",
      memo: "vet402 x402 purchase receipts v1",
      adminKey: null,
      submitKeyPresent: true,
      messageCount: 6,
    }),
    readTopic: async () => {
      throw new Error("mirror read");
    },
    ...overrides,
  };
  return { ...io, saved: () => saved };
}
