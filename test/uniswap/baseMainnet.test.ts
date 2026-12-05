import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { getAddress } from "ethers";
import { gasUsdOf } from "../../src/uniswap/quoteSpend.ts";
import {
  MAX_ATTEMPTS,
  PAYER,
  readAttempts,
  SELLER_URL,
  runBaseMainnet,
  vet402CheckUrl,
  type RunEnv,
} from "../../scripts/uniswap-base-mainnet.ts";

const USDC = "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913";
const PAY_TO = "0x5b32c973596078a967562ca652761404f19be0e9";
const NATIVE = "0x0000000000000000000000000000000000000000";
const TRADING = "https://trade-api.gateway.uniswap.org/v1";
const COINBASE = "https://api.coinbase.com/v2/prices/ETH-USD/spot";
const SENTINEL = "SENTINEL_SECRET_DO_NOT_LEAK";
const API_KEY = "fixture-key";
const AMOUNT_IN = "100000000000000";
const TRANSFER = "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";

type Call = { url: string; body: unknown; payment: string | null; apiKey: string | null };

function checkBody(overrides: Record<string, unknown> = {}) {
  return {
    as_of: "2026-12-05T10:00:00.000Z",
    recommendation: "ALLOW",
    reason_codes: ["delivery_confirmed"],
    verified_terms: {
      pay_to: PAY_TO,
      amount: "5000",
      network: "eip155:8453",
      asset: USDC,
      scheme: "exact",
    },
    evidence_age: { age_seconds: 3600 },
    ...overrides,
  };
}

function challenge(amount = "5000", payTo = PAY_TO) {
  return {
    x402Version: 2,
    resource: { url: SELLER_URL },
    accepts: [
      {
        scheme: "exact",
        network: "eip155:8453",
        asset: USDC,
        amount,
        payTo,
        maxTimeoutSeconds: 60,
        extra: { name: "USD Coin", version: "2" },
      },
    ],
  };
}

function quoteBody(amountIn: string, gas = "0.02") {
  return {
    quote: {
      input: { amount: amountIn, token: NATIVE },
      output: { amount: "5000", token: USDC },
      gasUseEstimateUSD: gas,
      tradeType: "EXACT_OUTPUT",
    },
  };
}

function paymentHeader(init?: RequestInit): boolean {
  const headers = new Headers(init?.headers);
  return headers.has("payment-signature") || headers.has("x-payment");
}

function scripted(quoteAmountIn = AMOUNT_IN, payTo = PAY_TO) {
  const calls: Call[] = [];
  const fetchImpl: typeof fetch = async (input, init) => {
    const raw = typeof init?.body === "string" ? init.body : "";
    const headers = new Headers(init?.headers);
    const url = String(input);
    calls.push({
      url,
      body: raw.length > 0 ? JSON.parse(raw) : null,
      payment: new Headers(init?.headers).get("payment-signature"),
      apiKey: headers.get("x-api-key"),
    });
    if (url.startsWith("https://vet402.com/api/v1/check")) {
      return Response.json(checkBody());
    }
    if (url === SELLER_URL && paymentHeader(init)) {
      const payload = Buffer.from(
        JSON.stringify({ success: true, transaction: "0x" + "ef".repeat(32) }),
        "utf8",
      ).toString("base64");
      return new Response("pulse-ok", {
        status: 200,
        headers: { "content-type": "text/plain", "PAYMENT-RESPONSE": payload },
      });
    }
    if (url === SELLER_URL) return Response.json(challenge("5000", payTo), { status: 402 });
    if (url === `${TRADING}/check_approval`) return Response.json({ approval: null, cancel: null });
    if (url === `${TRADING}/quote`) return Response.json(quoteBody(quoteAmountIn));
    if (url === `${TRADING}/swap`) {
      return Response.json({
        swap: {
          to: "0x1111111111111111111111111111111111111111",
          data: "0xswap",
          value: "0x" + BigInt(quoteAmountIn).toString(16),
          chainId: 8453,
        },
      });
    }
    if (url === COINBASE) {
      return Response.json({ data: { base: "ETH", currency: "USD", amount: "3000.00" } });
    }
    throw new Error(`unexpected fetch ${url}`);
  };
  return { calls, fetchImpl };
}

function dryEnv(): RunEnv {
  return {
    DRY_RUN: "1",
    UNISWAP_API_KEY: API_KEY,
    BASE_PAYER_PRIVATE_KEY: SENTINEL,
    HEDERA_NETWORK: "mainnet",
  };
}

function transferLog(to: string, amount: bigint) {
  return {
    address: USDC,
    topics: [TRANSFER, "0x" + "11".repeat(32), "0x" + to.slice(2).toLowerCase().padStart(64, "0")],
    data: "0x" + amount.toString(16).padStart(64, "0"),
  };
}

test("gas USD prefers gasUseEstimateUSD over gasFeeUSD", () => {
  assert.equal(gasUsdOf({ gasUseEstimateUSD: "0.02", gasFeeUSD: "9" }), "0.02");
  assert.equal(gasUsdOf({ gasFeeUSD: "1.25" }), "1.25");
});

test("DRY_RUN=1 does not send or pay, and records the check with the quote", async () => {
  const trading = scripted();
  const lines: string[] = [];
  let keyReads = 0;
  let sends = 0;
  const statePath = join(mkdtempSync(join(tmpdir(), "base-dry-")), "run.json");
  const result = await runBaseMainnet({
    env: dryEnv(),
    fetchImpl: trading.fetchImpl,
    statePath,
    stdout: (line) => lines.push(line),
    readPrivateKey: () => {
      keyReads += 1;
      return SENTINEL;
    },
    sendTransaction: async () => {
      sends += 1;
      throw new Error("send was called");
    },
  });

  assert.equal(result.stopped, "dry_run");
  assert.equal(result.sent, false);
  assert.equal(keyReads, 0);
  assert.equal(sends, 0);
  assert.equal(trading.calls.some((call) => call.payment !== null), false);
  assert.equal(trading.calls.some((call) => call.url.endsWith("/swap")), false);
  assert.equal(trading.calls[0]?.url, vet402CheckUrl(SELLER_URL));
  assert.equal(trading.calls[1]?.url, SELLER_URL);
  assert.equal(trading.calls[2]?.url, `${TRADING}/check_approval`);
  assert.equal(trading.calls[2]?.body.chainId, 8453);
  assert.equal(trading.calls[2]?.body.token, NATIVE);
  assert.equal(trading.calls[2]?.body.amount, "5000");
  assert.equal(trading.calls[2]?.apiKey, API_KEY);
  assert.equal(trading.calls[3]?.url, `${TRADING}/quote`);
  assert.equal(trading.calls[3]?.body.type, "EXACT_OUTPUT");
  assert.equal(trading.calls[3]?.body.amount, "5000");
  assert.equal(trading.calls[3]?.body.tokenIn, NATIVE);
  assert.equal(trading.calls[3]?.body.tokenOut, USDC);
  assert.equal(trading.calls[3]?.body.tokenInChainId, 8453);
  assert.equal(trading.calls[3]?.body.slippageTolerance, 1);
  assert.equal(trading.calls[4]?.url, COINBASE);
  const saved = JSON.parse(readFileSync(statePath, "utf8"));
  assert.equal(saved.check.as_of, "2026-12-05T10:00:00.000Z");
  assert.equal(saved.check.recommendation, "ALLOW");
  assert.deepEqual(saved.check.reason_codes, ["delivery_confirmed"]);
  assert.equal(saved.check.verified_terms.pay_to, PAY_TO);
  assert.equal(saved.check.verified_terms.amount, "5000");
  assert.equal(saved.check.verified_terms.network, "eip155:8453");
  assert.deepEqual(saved.check.evidence_age, { age_seconds: 3600 });
  assert.equal(saved.quote.amount_in_wei, AMOUNT_IN);
  assert.equal(saved.quote.eth_usd, "3000.00");
  const text = lines.join("\n") + JSON.stringify(saved);
  assert.equal(text.includes(SENTINEL), false);
  assert.equal(text.includes(API_KEY), false);
  assert.match(lines.join("\n"), /recommendation=ALLOW/);
  assert.match(lines.join("\n"), new RegExp(`amount_in_wei=${AMOUNT_IN}`));
});

test("a verdict other than ALLOW does not quote or send", async () => {
  let quotes = 0;
  let sends = 0;
  const fetchImpl: typeof fetch = async (input) => {
    const url = String(input);
    if (url.startsWith("https://vet402.com/api/v1/check")) {
      return Response.json(checkBody({ recommendation: "BLOCK" }));
    }
    quotes += 1;
    throw new Error(`fetch after a non-ALLOW verdict ${url}`);
  };
  const result = await runBaseMainnet({
    env: dryEnv(),
    fetchImpl,
    sendTransaction: async () => {
      sends += 1;
      throw new Error("send was called");
    },
  });
  assert.equal(result.stopped, "verdict");
  assert.equal(result.sent, false);
  assert.equal(quotes, 0);
  assert.equal(sends, 0);
});

test("verified_terms that differ from the 402 do not quote or send", async () => {
  const calls: string[] = [];
  let sends = 0;
  const fetchImpl: typeof fetch = async (input) => {
    const url = String(input);
    calls.push(url);
    if (url.startsWith("https://vet402.com/api/v1/check")) {
      return Response.json(
        checkBody({
          verified_terms: {
            pay_to: "0x1111111111111111111111111111111111111111",
            amount: "5000",
            network: "eip155:8453",
            asset: USDC,
            scheme: "exact",
          },
        }),
      );
    }
    if (url === SELLER_URL) return Response.json(challenge(), { status: 402 });
    throw new Error(`unexpected fetch ${url}`);
  };
  const result = await runBaseMainnet({
    env: dryEnv(),
    fetchImpl,
    sendTransaction: async () => {
      sends += 1;
      throw new Error("send was called");
    },
  });
  assert.equal(result.stopped, "terms");
  assert.equal(result.sent, false);
  assert.equal(sends, 0);
  assert.deepEqual(calls, [vet402CheckUrl(SELLER_URL), SELLER_URL]);
});

test("an x402 price above 0.50 USDC stops before the quote and before send", async () => {
  const calls: string[] = [];
  let sends = 0;
  const fetchImpl: typeof fetch = async (input) => {
    const url = String(input);
    calls.push(url);
    if (url.startsWith("https://vet402.com/api/v1/check")) {
      return Response.json(
        checkBody({
          verified_terms: {
            pay_to: PAY_TO,
            amount: "500001",
            network: "eip155:8453",
            asset: USDC,
            scheme: "exact",
          },
        }),
      );
    }
    if (url === SELLER_URL) return Response.json(challenge("500001"), { status: 402 });
    throw new Error(`unexpected fetch ${url}`);
  };
  const result = await runBaseMainnet({
    env: dryEnv(),
    fetchImpl,
    sendTransaction: async () => {
      sends += 1;
      throw new Error("send was called");
    },
  });
  assert.equal(result.stopped, "price");
  assert.equal(result.sent, false);
  assert.equal(sends, 0);
  assert.equal(calls.some((url) => url.includes("uniswap.org")), false);
});

test("ETH input plus gas above 4.50 USD stops before send", async () => {
  const trading = scripted("2000000000000000000");
  let sends = 0;
  const result = await runBaseMainnet({
    env: dryEnv(),
    fetchImpl: trading.fetchImpl,
    sendTransaction: async () => {
      sends += 1;
      throw new Error("send was called");
    },
  });
  assert.equal(result.stopped, "total");
  assert.equal(result.sent, false);
  assert.equal(sends, 0);
  assert.equal(trading.calls.some((call) => call.payment !== null), false);
  assert.equal(trading.calls.some((call) => call.url.endsWith("/quote")), true);
  assert.equal(trading.calls.some((call) => call.url.endsWith("/swap")), false);
});

test("DRY_RUN=0 without the approval stamp does not read the key or send", async () => {
  const trading = scripted();
  let keyReads = 0;
  let sends = 0;
  const result = await runBaseMainnet({
    env: { ...dryEnv(), DRY_RUN: "0" },
    fetchImpl: trading.fetchImpl,
    readPrivateKey: () => {
      keyReads += 1;
      return "0x" + "ab".repeat(32);
    },
    sendTransaction: async () => {
      sends += 1;
      throw new Error("send was called");
    },
  });
  assert.equal(result.stopped, "approval");
  assert.equal(sends, 0);
  assert.equal(keyReads, 0);
  assert.equal(trading.calls.some((call) => call.url.endsWith("/swap")), false);
});

test("a key that is not the Base payer does not send", async () => {
  const trading = scripted();
  let sends = 0;
  const result = await runBaseMainnet({
    env: { ...dryEnv(), DRY_RUN: "0", BASE_MAINNET_APPROVED: "2026-12-05" },
    fetchImpl: trading.fetchImpl,
    readPrivateKey: () => "test-key",
    addressOfKey: () => "0x1111111111111111111111111111111111111111",
    sendTransaction: async () => {
      sends += 1;
      throw new Error("send was called");
    },
  });
  assert.equal(result.stopped, "payer");
  assert.equal(sends, 0);
  assert.equal(trading.calls.some((call) => call.payment !== null), false);
});

test("receipt USDC below the 402 amount does not pay", async () => {
  const trading = scripted();
  let payments = 0;
  const fetchImpl: typeof fetch = async (input, init) => {
    if (paymentHeader(init)) payments += 1;
    return trading.fetchImpl(input, init);
  };
  const result = await runBaseMainnet({
    env: { ...dryEnv(), DRY_RUN: "0", BASE_MAINNET_APPROVED: "2026-12-05" },
    fetchImpl,
    readPrivateKey: () => "test-key",
    addressOfKey: () => PAYER,
    sendTransaction: async () => ({
      hash: "0x" + "ab".repeat(32),
      status: "0x1",
      logs: [transferLog(PAYER, 4999n)],
    }),
  });
  assert.equal(result.stopped, "receipt");
  assert.equal(result.sent, true);
  assert.equal(payments, 0);
});

test("both send gates call swap once, then one payment GET whose signer domain is Base USDC", async () => {
  const trading = scripted();
  const sent: Array<{ chainId: number; value: string }> = [];
  let typed: { domain: { name: string; version: string; chainId: number; verifyingContract: string } } | null = null;
  const result = await runBaseMainnet({
    env: { DRY_RUN: "0", BASE_MAINNET_APPROVED: "2026-12-05", UNISWAP_API_KEY: API_KEY },
    fetchImpl: trading.fetchImpl,
    nowSec: () => 1_764_920_000,
    nonce: () => "0x" + "ab".repeat(32),
    readPrivateKey: () => "test-key",
    addressOfKey: () => PAYER,
    signTypedData: async (data) => {
      typed = data;
      return "0x" + "12".repeat(65);
    },
    sendTransaction: async (tx) => {
      sent.push({ chainId: tx.chainId, value: tx.value });
      return {
        hash: "0x" + "ab".repeat(32),
        status: "0x1",
        logs: [transferLog(PAYER, 5000n)],
      };
    },
  });
  assert.equal(result.stopped, "paid");
  assert.equal(result.sent, true);
  assert.equal(sent.length, 1);
  assert.equal(sent[0]?.chainId, 8453);
  assert.equal(BigInt(sent[0]?.value ?? "0"), BigInt(AMOUNT_IN));
  const paid = trading.calls.filter((call) => call.payment !== null);
  assert.equal(paid.length, 1);
  assert.equal(paid[0]?.url, SELLER_URL);
  const body = JSON.parse(Buffer.from(paid[0]?.payment ?? "", "base64").toString("utf8"));
  assert.equal(body.x402Version, 2);
  assert.equal(body.accepted.amount, "5000");
  assert.equal(body.accepted.payTo, PAY_TO);
  assert.equal(body.payload.authorization.to, getAddress(PAY_TO));
  assert.equal(body.payload.authorization.value, "5000");
  assert.equal(typed?.domain.name, "USD Coin");
  assert.equal(typed?.domain.version, "2");
  assert.equal(typed?.domain.chainId, 8453);
  assert.equal(typed?.domain.verifyingContract, USDC);
});

test("a payTo that is a vet402 address stops before the quote and before send", async () => {
  const trading = scripted(AMOUNT_IN, PAYER);
  let sent = 0;
  const result = await runBaseMainnet({
    env: { DRY_RUN: "0", BASE_MAINNET_APPROVED: "2026-12-05", UNISWAP_API_KEY: API_KEY },
    fetchImpl: trading.fetchImpl,
    readPrivateKey: () => "test-key",
    addressOfKey: () => PAYER,
    sendTransaction: async () => {
      sent += 1;
      throw new Error("must not send");
    },
  });
  assert.equal(result.stopped, "own_payee");
  assert.equal(sent, 0);
  assert.equal(trading.calls.some((call) => call.url.startsWith(TRADING)), false);
});

test("a fourth live attempt stops before send", async () => {
  const dir = mkdtempSync(join(tmpdir(), "vet402-attempts-"));
  const attemptsPath = join(dir, "attempts.json");
  writeFileSync(attemptsPath, JSON.stringify({ live_attempts: MAX_ATTEMPTS }));
  const trading = scripted();
  let sent = 0;
  const result = await runBaseMainnet({
    env: { DRY_RUN: "0", BASE_MAINNET_APPROVED: "2026-12-05", UNISWAP_API_KEY: API_KEY },
    fetchImpl: trading.fetchImpl,
    readPrivateKey: () => "test-key",
    addressOfKey: () => PAYER,
    attemptsPath,
    sendTransaction: async () => {
      sent += 1;
      throw new Error("must not send");
    },
  });
  assert.equal(result.stopped, "attempts");
  assert.equal(sent, 0);
  assert.equal(JSON.parse(readFileSync(attemptsPath, "utf8")).live_attempts, MAX_ATTEMPTS);
});

test("a broken attempts file counts as the cap, and a missing one as zero", () => {
  const dir = mkdtempSync(join(tmpdir(), "vet402-attempts-"));
  const broken = join(dir, "broken.json");
  writeFileSync(broken, "{not json");
  assert.equal(readAttempts(broken), MAX_ATTEMPTS);
  assert.equal(readAttempts(join(dir, "missing.json")), 0);
});
