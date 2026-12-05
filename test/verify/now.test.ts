import assert from "node:assert/strict";
import { STATUS_PATH } from "../../src/live/status.ts";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";
import { BootRefused } from "../../src/boot/network.ts";
import type { AuditMessage } from "../../src/hcs/topic.ts";
import {
  readVerifyNow,
  runVerifyNow,
  verifyNow,
  type Delivery,
  type LiveVerifyIo,
  type SellerOffer,
  type TrialNote,
  type VerifyNowIo,
  type VerifyNowResult,
} from "../../src/verify/now.ts";

const DAY = "2026-12-04T00:00:00.000Z";
const INSIDE = "2026-12-04T23:59:59.999Z";
const LATER = "2026-12-05T00:00:00.000Z";
const HASH = "ab".repeat(32);

function sha(url: string): string {
  return createHash("sha256").update(url, "utf8").digest("hex");
}

function harness(options: {
  env?: { HEDERA_NETWORK?: string };
  listed?: (host: string) => boolean;
  readOffer?: (url: string) => Promise<SellerOffer>;
  runTrial?: (url: string) => Promise<Delivery>;
  seed?: TrialNote[];
} = {}) {
  const notes: TrialNote[] = [...(options.seed ?? [])];
  const written: AuditMessage[] = [];
  const calls = { offer: 0, trial: 0, sign: 0 };
  const sleeps: number[] = [];
  const kept: Array<Promise<void>> = [];
  let now = new Date(DAY);
  let elapsed = 0;
  const io: VerifyNowIo = {
    env: options.env ?? { HEDERA_NETWORK: "testnet" },
    now: () => now,
    stopwatch: () => elapsed,
    sleep: (ms) => {
      sleeps.push(ms);
      return new Promise((resolve) => {
        setTimeout(() => {
          elapsed += ms;
          resolve();
        }, 0);
      });
    },
    listed: options.listed ?? ((host) => host === "listed.example"),
    readOffer: async (url) => {
      calls.offer += 1;
      if (options.readOffer) return options.readOffer(url);
      return { http: 402, x402: true, network: "hedera-testnet", priceUsd: "0.05" };
    },
    trials: () => notes,
    noteTrial: (note) => {
      notes.push(note);
    },
    runTrial: async (url) => {
      calls.trial += 1;
      if (options.runTrial) return options.runTrial(url);
      return { delivered: true, promiseOk: true, latencyMs: 40, responseSha256: HASH };
    },
    writeHcs: (message) => {
      written.push(message);
    },
    signAgent: () => {
      calls.sign += 1;
    },
    save: (id, value) => {
      ioStore.set(id, value);
    },
    load: (id) => ioStore.get(id) ?? null,
    keep: (task) => {
      kept.push(task);
    },
  };
  const ioStore = new Map<string, VerifyNowResult>();
  return {
    io,
    notes,
    written,
    calls,
    sleeps,
    kept,
    setNow(value: string) {
      now = new Date(value);
    },
  };
}

function liveHarness(overrides: Partial<LiveVerifyIo> = {}) {
  const calls: string[] = [];
  let saved = "";
  const io: LiveVerifyIo = {
    env: overrides.env ?? { HEDERA_NETWORK: "testnet" },
    statusText: () => saved,
    saveStatus: (text) => {
      saved = text;
    },
    filesExist: overrides.filesExist ?? (() => ({ A: true, B: true })),
    mirrorAccount: overrides.mirrorAccount ?? (async () => ({ found: true, balance: 1_000_000_000n })),
    runTrial:
      overrides.runTrial ??
      (async () => {
        calls.push("trial");
        throw new Error("trial sent");
      }),
  };
  return { io, calls, saved: () => saved };
}

function purchase(url: string, delivery: Delivery): AuditMessage {
  return {
    kind: "purchase",
    delivered: delivery.delivered,
    promise_ok: delivery.promiseOk,
    latency_ms: delivery.latencyMs,
    response_sha256: delivery.responseSha256,
    paid_by: "vet402",
    rules_version: "v1",
    third_party: sha(url),
  };
}

test("an unreadable url is refused before the offer is read", async () => {
  const urls = ["", "not a url", "ftp://listed.example/a", "https://user:pass@listed.example/a"];
  for (const url of urls) {
    const box = harness({
      listed: () => {
        throw new Error("listed");
      },
      readOffer: async () => {
        throw new Error("offer");
      },
    });
    const result = await verifyNow({ url }, box.io);
    assert.deepEqual(result, { status: 400, code: "invalid_url", paid: false });
    assert.equal(box.calls.trial, 0);
    assert.deepEqual(box.written, []);
  }
});

test("a host outside the ledger or catalog is refused before the offer is read", async () => {
  const box = harness({
    readOffer: async () => {
      throw new Error("offer fetched");
    },
  });
  const result = await verifyNow({ url: "https://evil.example/a" }, box.io);
  assert.deepEqual(result, { status: 422, code: "not_in_ledger", paid: false });
  assert.equal(box.calls.offer, 0);
  assert.equal(box.calls.trial, 0);
  assert.deepEqual(box.written, []);
});

test("a listed host that is not x402 is refused before payment", async () => {
  const box = harness({
    readOffer: async () => ({ http: 200, x402: false }),
  });
  const result = await verifyNow({ url: "https://listed.example/job" }, box.io);
  assert.deepEqual(result, { status: 422, code: "not_x402", paid: false });
  assert.equal(box.calls.trial, 0);
  assert.equal(box.calls.sign, 0);
});

test("a network other than hedera testnet is refused before payment", async () => {
  const offers: SellerOffer[] = [
    { http: 402, x402: true, network: "hedera-mainnet", priceUsd: "0.05" },
    { http: 402, x402: true, network: "base-sepolia", priceUsd: "0.01" },
    { http: 402, x402: true, network: "other", priceUsd: "0.01" },
  ];
  for (const offer of offers) {
    const box = harness({ readOffer: async () => offer });
    const result = await verifyNow({ url: "https://listed.example/job" }, box.io);
    assert.deepEqual(result, { status: 422, code: "unsupported_network", paid: false });
    assert.equal(box.calls.trial, 0);
  }
});

test("a price above the ceiling is refused before payment", async () => {
  const offers: SellerOffer[] = [
    { http: 402, x402: true, network: "hedera-testnet", priceUsd: "0.06" },
    { http: 402, x402: true, network: "hedera-mainnet", priceUsd: "0.06" },
    { http: 402, x402: true, network: "base-sepolia", priceUsd: "0.02" },
  ];
  for (const offer of offers) {
    const box = harness({ readOffer: async () => offer });
    const result = await verifyNow({ url: "https://listed.example/job" }, box.io);
    assert.deepEqual(result, { status: 422, code: "price_above_ceiling", paid: false });
    assert.equal(box.calls.trial, 0);
    assert.deepEqual(box.written, []);
  }
});

test("HTTP 429 is returned with no refusal code and without payment", async () => {
  const box = harness({
    readOffer: async () => ({ http: 429 }),
  });
  const result = await verifyNow({ url: "https://listed.example/job" }, box.io);
  assert.deepEqual(result, { status: 429, paid: false });
  assert.equal(box.calls.trial, 0);
  assert.deepEqual(box.written, []);
});

test("a daily ceiling returns budget_exhausted, stays UNPROVEN, and writes budget_reached", async () => {
  const counted = Array.from({ length: 30 }, (_, index) => ({
    host: `host-${index}.example`,
    at: DAY,
    priceUsd: "0.00",
  }));
  const byCount = harness({
    listed: () => true,
    seed: counted,
  });
  const countResult = await verifyNow({ url: "https://listed.example/job" }, byCount.io);
  assert.deepEqual(countResult, {
    status: 503,
    code: "budget_exhausted",
    verdict: "UNPROVEN",
    paid: false,
    agentSignatures: 0,
    hcs: [{ kind: "budget_reached", cap: "daily-count" }],
  });
  assert.equal(byCount.calls.trial, 0);
  assert.deepEqual(byCount.written, [{ kind: "budget_reached", cap: "daily-count" }]);

  const byDollar = harness({
    listed: () => true,
    seed: [{ host: "other.example", at: DAY, priceUsd: "0.26" }],
  });
  const dollarResult = await verifyNow({ url: "https://listed.example/job" }, byDollar.io);
  assert.deepEqual(dollarResult, {
    status: 503,
    code: "budget_exhausted",
    verdict: "UNPROVEN",
    paid: false,
    agentSignatures: 0,
    hcs: [{ kind: "budget_reached", cap: "daily-usd" }],
  });
  assert.equal(byDollar.calls.trial, 0);

  const atCeiling = harness({
    listed: () => true,
    seed: [{ host: "other.example", at: DAY, priceUsd: "0.25" }],
  });
  const allowed = await verifyNow({ url: "https://listed.example/job" }, atCeiling.io);
  assert.equal("verdict" in allowed && allowed.verdict, "ALLOW");
  assert.equal(atCeiling.calls.trial, 1);

  const stale = harness({
    listed: () => true,
    seed: Array.from({ length: 30 }, (_, index) => ({
      host: `old-${index}.example`,
      at: "2026-12-03T00:00:00.000Z",
      priceUsd: "0.01",
    })),
  });
  const afterWindow = await verifyNow({ url: "https://listed.example/job" }, stale.io);
  assert.equal("verdict" in afterWindow && afterWindow.verdict, "ALLOW");
  assert.equal(stale.calls.trial, 1);
});

test("a second trial of the same host inside 24 hours returns UNPROVEN and writes budget_reached", async () => {
  const box = harness();
  const firstUrl = "https://Listed.Example/a";
  const first = await verifyNow({ url: firstUrl }, box.io);
  assert.equal("verdict" in first && first.verdict, "ALLOW");
  assert.equal(box.calls.trial, 1);
  assert.equal(box.calls.sign, 0);
  assert.deepEqual(box.notes, [{ host: "listed.example", at: DAY, priceUsd: "0.05" }]);
  assert.equal(JSON.stringify(box.written).includes(firstUrl), false);

  box.setNow(INSIDE);
  const second = await verifyNow({ url: "https://listed.example/b" }, box.io);
  assert.deepEqual(second, {
    status: 200,
    verdict: "UNPROVEN",
    paid: false,
    agentSignatures: 0,
    hcs: [{ kind: "budget_reached", cap: "host-24h" }],
  });
  assert.equal(box.calls.trial, 1);
  assert.equal(box.calls.sign, 0);
  assert.deepEqual(box.notes, [{ host: "listed.example", at: DAY, priceUsd: "0.05" }]);
  assert.deepEqual(
    box.written.filter((message) => message.kind === "budget_reached"),
    [{ kind: "budget_reached", cap: "host-24h" }],
  );
});

test("the host cap lifts at 24 hours and does not cover a different host", async () => {
  const box = harness({ listed: (host) => host === "listed.example" || host === "other.example" });
  await verifyNow({ url: "https://listed.example/a" }, box.io);
  box.setNow(LATER);
  const again = await verifyNow({ url: "https://listed.example/a" }, box.io);
  assert.equal("verdict" in again && again.verdict, "ALLOW");
  assert.equal("expiresAt" in again && again.expiresAt, "2026-12-06T00:00:00.000Z");
  assert.equal(box.calls.trial, 2);

  const other = harness({ listed: () => true });
  other.notes.push({ host: "listed.example", at: DAY, priceUsd: "0.05" });
  other.setNow("2026-12-04T00:00:01.000Z");
  const sibling = await verifyNow({ url: "https://other.example/a" }, other.io);
  assert.equal("verdict" in sibling && sibling.verdict, "ALLOW");
  assert.equal(other.calls.trial, 1);
});

test("a call still running at 25 seconds returns pending and an id", { timeout: 2_000 }, async () => {
  let resolveDelivery: (value: Delivery) => void = () => {};
  const hanging = new Promise<Delivery>((resolve) => {
    resolveDelivery = resolve;
  });
  const box = harness({ runTrial: () => hanging });
  const url = "https://listed.example/slow";
  const result = await verifyNow({ url }, box.io);

  assert.equal("pending" in result && result.pending, true);
  assert.equal(typeof result.id, "string");
  assert.ok(result.id.length >= 8);
  assert.equal(box.io.stopwatch() >= 25_000, true);
  assert.ok(box.sleeps.reduce((sum, ms) => sum + ms, 0) >= 25_000);
  assert.equal(box.io.now().toISOString(), DAY);
  assert.equal(box.calls.trial, 1);
  assert.equal(box.calls.sign, 0);
  assert.deepEqual(box.written, []);
  assert.deepEqual(readVerifyNow(result.id, box.io), { pending: true, id: result.id });
  assert.equal(readVerifyNow("missing", box.io), null);

  const delivery: Delivery = { delivered: true, promiseOk: true, latencyMs: 40, responseSha256: HASH };
  resolveDelivery(delivery);
  await Promise.all(box.kept);
  const stored = readVerifyNow(result.id, box.io);
  assert.equal(stored !== null && "verdict" in stored && stored.verdict, "ALLOW");
  assert.equal(stored !== null && "id" in stored && stored.id, result.id);
  assert.deepEqual(box.written, [
    purchase(url, delivery),
    { kind: "verdict", from: "UNPROVEN", to: "ALLOW" },
  ]);
  assert.equal(box.calls.sign, 0);
});

test("delivery returns a provisional ALLOW and the two HCS messages without an agent signature", async () => {
  const box = harness();
  const url = "https://listed.example/job";
  const result = await verifyNow({ url }, box.io);
  const delivery: Delivery = { delivered: true, promiseOk: true, latencyMs: 40, responseSha256: HASH };

  assert.equal("pending" in result, false);
  assert.deepEqual(result.hcs, [purchase(url, delivery), { kind: "verdict", from: "UNPROVEN", to: "ALLOW" }]);
  assert.equal(result.verdict, "ALLOW");
  assert.equal(result.provisional, true);
  assert.equal(result.expiresAt, LATER);
  assert.equal(result.agentSignatures, 0);
  assert.equal(result.nonce, null);
  assert.equal(box.calls.sign, 0);
  assert.equal(box.calls.trial, 1);
  assert.deepEqual(box.written, result.hcs);
  assert.deepEqual(readVerifyNow(result.id, box.io), result);
  assert.equal(JSON.stringify(result.hcs).includes(url), false);
});

test("no delivery returns BLOCK and does not sign", async () => {
  const url = "https://listed.example/job";
  const delivery: Delivery = { delivered: false, promiseOk: false, latencyMs: 12, responseSha256: "cd".repeat(32) };
  const box = harness({ runTrial: async () => delivery });
  const result = await verifyNow({ url }, box.io);

  assert.equal(result.verdict, "BLOCK");
  assert.equal(result.agentSignatures, 0);
  assert.equal(box.calls.sign, 0);
  assert.equal(box.calls.trial, 1);
  assert.deepEqual(result.hcs, [purchase(url, delivery)]);
  assert.equal(box.written.some((message) => message.kind === "verdict"), false);
});

test("a seller failure after the trial starts is BLOCK and does not sign", async () => {
  const url = "https://listed.example/job";
  const box = harness({
    runTrial: async () => {
      throw new Error("seller down");
    },
  });
  const result = await verifyNow({ url }, box.io);
  assert.equal(result.verdict, "BLOCK");
  assert.equal(result.agentSignatures, 0);
  assert.equal(box.calls.sign, 0);
  assert.deepEqual(result.hcs, [
    purchase(url, {
      delivered: false,
      promiseOk: false,
      latencyMs: 0,
      responseSha256: "0".repeat(64),
    }),
  ]);
});

test("an unsettled caller payment does not start the trial", async () => {
  const payments = [
    { settled: false as const },
    { settled: true as const, nonce: "", amountHbar: "0.001", asset: "HBAR" },
    { settled: true as const, nonce: "pay-nonce-1", amountHbar: "0.002", asset: "HBAR" },
    { settled: true as const, nonce: "pay-nonce-1", amountHbar: "0.001", asset: "HTS_USDC" },
  ];
  for (const payment of payments) {
    const box = harness({
      readOffer: async () => {
        throw new Error("offer fetched");
      },
    });
    const result = await verifyNow({ url: "https://listed.example/job", payment }, box.io);
    assert.deepEqual(result, { status: 402, body: { priceHbar: "0.001", asset: "HBAR" }, paid: false });
    assert.equal(box.calls.offer, 0);
    assert.equal(box.calls.trial, 0);
  }
});

test("a settled caller payment starts the trial and keeps the nonce", async () => {
  const box = harness();
  const result = await verifyNow(
    {
      url: "https://listed.example/job",
      payment: { settled: true, nonce: "pay-nonce-1", amountHbar: "0.001", asset: "HBAR" },
    },
    box.io,
  );
  assert.equal(result.verdict, "ALLOW");
  assert.equal(result.nonce, "pay-nonce-1");
  assert.equal(result.hcs[0].paid_by, "vet402");
  assert.equal(box.calls.trial, 1);
  assert.equal(box.calls.sign, 0);
});

test("a missing account, a missing file, a zero balance, or an unreadable balance records waiting and sends nothing", async () => {
  const cases: Partial<LiveVerifyIo>[] = [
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
    const box = liveHarness(partial);
    const result = await runVerifyNow(box.io);
    assert.deepEqual(result, { waiting: true });
    assert.deepEqual(box.calls, []);
    assert.equal(box.saved(), "seq 10 waiting\n");
  }
});

test("a funded account records waiting and does not start a trial", async () => {
  const box = liveHarness();
  const result = await runVerifyNow(box.io);
  assert.deepEqual(result, { waiting: true });
  assert.deepEqual(box.calls, []);
  assert.equal(box.saved(), "seq 10 waiting\n");
});

test("a network other than testnet stops before a trial", async () => {
  const box = harness({
    env: {},
    listed: () => {
      throw new Error("listed");
    },
    readOffer: async () => {
      throw new Error("offer");
    },
    runTrial: async () => {
      throw new Error("trial");
    },
  });
  await assert.rejects(() => verifyNow({ url: "https://listed.example/job" }, box.io), (error: unknown) => error instanceof BootRefused);

  const live = liveHarness({
    env: {},
    filesExist: () => {
      throw new Error("key file");
    },
    mirrorAccount: async () => {
      throw new Error("mirror");
    },
    runTrial: async () => {
      throw new Error("trial sent");
    },
  });
  await assert.rejects(() => runVerifyNow(live.io), (error: unknown) => error instanceof BootRefused);
});

test("the live step records waiting and sends nothing", async () => {
  const result = await runVerifyNow();
  assert.deepEqual(result, { waiting: true });
  const status = readFileSync(STATUS_PATH, "utf8");
  assert.match(status, /^seq 10 waiting$/m);
});
