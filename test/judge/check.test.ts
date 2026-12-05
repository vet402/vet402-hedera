import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import type { AuditMessage } from "../../src/hcs/topic.ts";
import { BootRefused } from "../../src/boot/network.ts";
import { countThirdParties } from "../../src/catalog/count.ts";
import { demoRun, type DemoIo } from "../../src/demo/run.ts";
import { agentSignaturesForVerdict, blockSpySignatures, judgeCheck } from "../../src/judge/check.ts";
import { dispatch } from "../../src/server/serve.ts";

const seller = "https://fixture.example/seller";
const issued = "2026-12-04T03:00:00.000Z";
const expiresAt = "2026-12-05T03:00:00.000Z";

function hash(url: string): string {
  return createHash("sha256").update(url, "utf8").digest("hex");
}

function demoIo(overrides: Partial<DemoIo> = {}): DemoIo & { calls: string[] } {
  const calls: string[] = [];
  let last: number | null = null;
  const io: DemoIo = {
    env: { HEDERA_NETWORK: "testnet" },
    now: () => new Date(issued),
    lastAcceptedAt: () => last,
    remember(at: number) {
      last = at;
    },
    filesExist() {
      calls.push("files");
      return { A: true, B: true };
    },
    async mirrorAccount() {
      calls.push("mirror");
      return { found: true, balance: 1n };
    },
    async submitStage(stage) {
      calls.push(`submit:${stage}`);
      const n = calls.filter((call) => call.startsWith("submit:")).length;
      return `0.0.11697046@1700000000.00000000${n}`;
    },
    openKeyFile() {
      calls.push("key");
    },
    ...overrides,
  };
  return { ...io, calls };
}

test("a verdict at or after expiresAt is unused and the agent does not sign", async () => {
  const stored = { verdict: "ALLOW" as const, expiresAt };
  assert.equal(await agentSignaturesForVerdict(stored, new Date(expiresAt)), 0);
  assert.equal(await agentSignaturesForVerdict(stored, new Date("2026-12-05T04:00:00.000Z")), 0);
});

test("an ALLOW verdict before expiresAt reaches the policy and the agent signs once", async () => {
  const stored = { verdict: "ALLOW" as const, expiresAt };
  assert.equal(await agentSignaturesForVerdict(stored, new Date("2026-12-05T02:59:59.000Z")), 1);
});

test("BLOCK on the judge path signs zero times and does not open a key", async () => {
  const result = await blockSpySignatures();
  assert.equal(result.signatures, 0);
  assert.equal(result.verifyNowCalls, 0);
  assert.equal(result.keyOpened, false);
});

test("demo/run returns a transaction id for each stage and refuses another call for one minute", async () => {
  let now = Date.parse(issued);
  const io = demoIo({ now: () => new Date(now) });

  const first = await demoRun(io);
  assert.deepEqual(first, {
    status: 200,
    stages: [
      { stage: "trial", transactionId: "0.0.11697046@1700000000.000000001" },
      { stage: "allow", transactionId: "0.0.11697046@1700000000.000000002" },
      { stage: "agent", transactionId: "0.0.11697046@1700000000.000000003" },
      { stage: "mirror", transactionId: "0.0.11697046@1700000000.000000004" },
    ],
  });

  const second = await demoRun(io);
  assert.deepEqual(second, { status: 429 });
  assert.deepEqual(
    io.calls.filter((call) => call.startsWith("submit:")),
    ["submit:trial", "submit:allow", "submit:agent", "submit:mirror"],
  );

  now += 60_000;
  const third = await demoRun(io);
  assert.equal(third.status, 200);
  assert.equal(io.calls.filter((call) => call.startsWith("submit:")).length, 8);
  assert.equal(io.calls.includes("key"), false);
});

test("demo/run records waiting and does not submit when the account or the balance is missing", async () => {
  const cases: Partial<DemoIo>[] = [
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
    const io = demoIo(partial);
    const result = await demoRun(io);
    assert.deepEqual(result, {
      status: 200,
      stages: [
        { stage: "trial", waiting: true },
        { stage: "allow", waiting: true },
        { stage: "agent", waiting: true },
        { stage: "mirror", waiting: true },
      ],
    });
    assert.equal(io.calls.some((call) => call.startsWith("submit:")), false);
    assert.equal(io.calls.includes("key"), false);
  }
});

test("demo/run on a network other than testnet stops before the account check and before a key file", async () => {
  for (const HEDERA_NETWORK of [undefined, "", "mainnet", "previewnet"]) {
    const io = demoIo({
      env: { HEDERA_NETWORK },
      filesExist() {
        throw new Error("account checked");
      },
      async mirrorAccount() {
        throw new Error("mirror read");
      },
      async submitStage() {
        throw new Error("payment sent");
      },
      openKeyFile() {
        throw new Error("key opened");
      },
    });
    await assert.rejects(() => demoRun(io), (error: unknown) => error instanceof BootRefused);
  }
});

test("catalog counts third parties paid by the new code and leaves out the operator demo", () => {
  const one = "https://fixture.example/one";
  const two = "https://fixture.example/two";
  const demo = "https://operator-demo.example/seller";
  const older = "https://fixture.example/before";
  const messages: AuditMessage[] = [
    {
      kind: "purchase",
      delivered: true,
      promise_ok: true,
      latency_ms: 10,
      response_sha256: "a".repeat(64),
      paid_by: "vet402",
      rules_version: "v1",
      third_party: hash(one),
    },
    {
      kind: "purchase",
      delivered: true,
      promise_ok: true,
      latency_ms: 11,
      response_sha256: "b".repeat(64),
      paid_by: "agent",
      rules_version: "v1",
      third_party: hash(one),
    },
    {
      kind: "purchase",
      delivered: false,
      promise_ok: false,
      latency_ms: 12,
      response_sha256: "c".repeat(64),
      paid_by: "vet402",
      rules_version: "v1",
      third_party: hash(demo),
    },
    {
      kind: "purchase",
      delivered: true,
      promise_ok: true,
      latency_ms: 13,
      response_sha256: "d".repeat(64),
      paid_by: "vet402",
      rules_version: "v1",
      third_party: hash(two),
    },
    { kind: "verdict", from: "UNPROVEN", to: "ALLOW" },
  ];

  assert.deepEqual(
    countThirdParties(
      [
        { url: one, operatorDemo: false, paidByNewCode: true },
        { url: one, operatorDemo: false, paidByNewCode: true },
        { url: demo, operatorDemo: true, paidByNewCode: true },
        { url: older, operatorDemo: false, paidByNewCode: false },
        { url: two, operatorDemo: false, paidByNewCode: true },
      ],
      messages,
    ),
    { thirdParties: 2, hcsThirdParties: 2 },
  );
});

test("an unpaid verdict request returns HTTP 402 and the page omits Scene A", async () => {
  const verdict = await dispatch("GET", `/api/hedera/verdict?url=${encodeURIComponent(seller)}`);
  assert.equal(verdict.status, 402);
  assert.equal(verdict.contentType.startsWith("application/json"), true);
  assert.deepEqual(JSON.parse(verdict.body), {
    x402Version: 1,
    accepts: [
      {
        scheme: "exact",
        network: "hedera-testnet",
        payTo: "0.0.11697046",
        maxAmountRequired: "100000",
        asset: "HBAR",
        resource: "/api/hedera/verdict",
      },
    ],
    note: "payment acceptance is not live on this public host",
  });

  const catalog = await dispatch("GET", "/api/hedera/catalog");
  assert.equal(catalog.status, 404);

  const page = await dispatch("GET", "/hedera");
  assert.equal(page.status, 200);
  assert.equal(page.contentType.startsWith("text/html"), true);
  assert.equal(/scene\s*a/i.test(page.body), false);
  assert.match(page.body, /Judge box/);
  assert.match(page.body, /hashscan\.io\/testnet/);
  assert.match(page.body, /id="try"/);
  assert.match(page.body, /agent pays/);
  assert.match(
    page.body,
    /https:\/\/testnet\.mirrornode\.hedera\.com\/api\/v1\/topics\/0\.0\.11716583\/messages\?limit=25/,
  );
  assert.match(page.body, /test fixture/);
  assert.match(page.body, /https:\/\/hashscan\.io\/testnet\/transaction\/0\.0\.11697046-1796387589-445943953/);
  assert.match(page.body, /https:\/\/hashscan\.io\/testnet\/topic\/0\.0\.11716583/);
  assert.match(page.body, /https:\/\/hashscan\.io\/testnet\/transaction\/0\.0\.11728467-1796387603-836558968/);
});

test("the demo route accepts one call per minute and does not open a key", async () => {
  let now = Date.parse(issued);
  let last: number | null = null;
  const calls: string[] = [];
  const io: DemoIo = {
    env: { HEDERA_NETWORK: "testnet" },
    now: () => new Date(now),
    lastAcceptedAt: () => last,
    remember(at: number) {
      last = at;
    },
    filesExist() {
      calls.push("files");
      return { A: false, B: false };
    },
    async mirrorAccount() {
      throw new Error("mirror read");
    },
    async submitStage() {
      throw new Error("payment sent");
    },
    openKeyFile() {
      calls.push("key");
    },
  };

  const first = await dispatch("POST", "/api/hedera/demo/run", io);
  const second = await dispatch("POST", "/api/hedera/demo/run", io);
  assert.equal(first.status, 200);
  assert.equal(JSON.parse(first.body).stages.every((stage: { waiting?: boolean }) => stage.waiting === true), true);
  assert.equal(second.status, 429);
  assert.deepEqual(calls, ["files"]);
});

test("judge-check passes without a key", async () => {
  const result = await judgeCheck();
  assert.deepEqual(result, { ok: true, keyOpened: false, sceneA: false });
});
