import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { BootRefused } from "../../src/boot/network.ts";
import { fixtureMessages } from "../../src/hcs/topic.ts";
import { auditRowsMatch, runMirrorVerify, type MirrorMessage, type VerifyIo } from "../../src/hcs/verify.ts";
import { STATUS_PATH } from "../../src/live/status.ts";

const seller = "https://fixture.example/seller";

test("every verify row equals the mirror row for the same sequence", () => {
  const first = '{"kind":"verdict","from":"UNPROVEN","to":"ALLOW"}';
  const second = '{"kind":"refusal","refusal":"not_in_ledger"}';
  const mirror: MirrorMessage[] = [
    { sequence_number: 2, message: Buffer.from(second, "utf8").toString("base64") },
    { sequence_number: 1, message: Buffer.from(first, "utf8").toString("base64") },
  ];
  const rows = [
    { sequence: 1, message: first },
    { sequence: 2, message: second },
  ];

  assert.equal(auditRowsMatch(rows, mirror), true);
  assert.equal(
    auditRowsMatch([{ sequence: 1, message: first }, { sequence: 2, message: "other" }], mirror),
    false,
  );
  assert.equal(auditRowsMatch(rows.slice(0, 1), mirror), false);
});

test("a missing topic records waiting and does not read the mirror", async () => {
  const calls: string[] = [];
  const io = memoryIo({
    statusText: () => "",
    readMirror: async () => {
      calls.push("mirror");
      return [];
    },
  });
  const result = await runMirrorVerify(io);
  assert.deepEqual(result, { waiting: true });
  assert.deepEqual(calls, []);
  assert.match(io.saved(), /^seq 9 waiting$/m);
});

test("a zero balance records waiting and does not read the topic", async () => {
  const calls: string[] = [];
  const io = memoryIo({
    statusText: () => "seq 8 topic 0.0.1\n",
    mirrorAccount: async () => ({ found: true, balance: 0n }),
    readMirror: async () => {
      calls.push("mirror");
      return [];
    },
  });
  const result = await runMirrorVerify(io);
  assert.deepEqual(result, { waiting: true });
  assert.deepEqual(calls, []);
  assert.match(io.saved(), /^seq 9 waiting$/m);
});

test("a network other than testnet stops before the mirror read", async () => {
  await assert.rejects(
    () => runMirrorVerify(memoryIo({ env: {}, statusText: () => "seq 8 topic 0.0.1\n" })),
    (error: unknown) => error instanceof BootRefused,
  );
});

test("the live topic rows equal the mirror rows or the step records waiting", async () => {
  const result = await runMirrorVerify();
  const status = readFileSync(STATUS_PATH, "utf8");
  if ("waiting" in result) {
    assert.match(status, /^seq 9 waiting$/m);
    return;
  }

  const topicLine = status.split("\n").find((row) => row.startsWith("seq 8 topic "));
  assert.ok(topicLine);
  const topicId = topicLine.slice("seq 8 topic ".length).trim();
  const direct = (await (
    await fetch(`https://testnet.mirrornode.hedera.com/api/v1/topics/${topicId}/messages?limit=100`)
  ).json()) as { messages: MirrorMessage[] };

  const expected = fixtureMessages(seller).map((message, index) => ({
    sequence: index + 1,
    message: JSON.stringify(message),
  }));
  assert.deepEqual(result.rows.slice(0, expected.length), expected);
  assert.ok(result.rows.length >= expected.length);
  assert.equal(result.rows.length, direct.messages.length);
  for (const row of result.rows) {
    const mirror = direct.messages.find((item) => item.sequence_number === row.sequence);
    assert.ok(mirror);
    assert.equal(row.message, Buffer.from(mirror.message, "base64").toString("utf8"));
  }
});

function memoryIo(overrides: Partial<VerifyIo> = {}): VerifyIo & { saved: () => string } {
  let saved = overrides.statusText?.() ?? "seq 8 topic 0.0.1\n";
  const io: VerifyIo = {
    env: { HEDERA_NETWORK: "testnet" },
    statusText: () => saved,
    saveStatus: (text) => {
      saved = text;
    },
    filesExist: () => ({ A: true, B: true }),
    mirrorAccount: async () => ({ found: true, balance: 1_000_000_000n }),
    readMirror: async () => [],
    ...overrides,
  };
  if (overrides.statusText) io.statusText = overrides.statusText;
  return { ...io, saved: () => saved };
}
