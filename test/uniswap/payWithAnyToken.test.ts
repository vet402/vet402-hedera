import assert from "node:assert/strict";
import test from "node:test";
import { BootRefused } from "../../src/boot/network.ts";
import { VetDeliveryPolicy } from "../../src/policy/VetDeliveryPolicy.ts";
import { payWithAnyToken, type PayWithAnyTokenInput } from "../../src/uniswap/payWithAnyToken.ts";

const TRADING_API = "https://trade-api.gateway.uniswap.org/v1";
const UNICHAIN_SEPOLIA = 1301;
const BASE_SEPOLIA = 84532;
const USDC = "0x31d0220469e10c4E71834a79b1f276d740d3768F";
const WALLET = "0x1111111111111111111111111111111111111111";
const HELD = "0x2222222222222222222222222222222222222222";
const PAYEE = "https://fixture.example/seller";
const AMOUNT = "1000000";
const API_KEY = "fixture-key";

const QUOTE = {
  chainId: UNICHAIN_SEPOLIA,
  swapper: WALLET,
  tradeType: "EXACT_INPUT",
};

type Scripted = { status: number; body: unknown };

function policy(verdict: "ALLOW" | "UNPROVEN" | "BLOCK", withinCaps = true): VetDeliveryPolicy {
  return new VetDeliveryPolicy({
    readVerdict: () => verdict,
    verifyNow: async () => verdict,
    withinCaps: () => withinCaps,
  });
}

function scripted(responses: Scripted[]) {
  const calls: Array<{ url: string; body: unknown; apiKey: string | null }> = [];
  const fetchImpl: typeof fetch = async (input, init) => {
    const headers = new Headers(init?.headers);
    const raw = typeof init?.body === "string" ? init.body : "";
    calls.push({
      url: String(input),
      body: raw.length > 0 ? JSON.parse(raw) : null,
      apiKey: headers.get("x-api-key"),
    });
    const next = responses[calls.length - 1];
    if (next === undefined) throw new Error(`unexpected Trading API call ${String(input)}`);
    return new Response(JSON.stringify(next.body), {
      status: next.status,
      headers: { "content-type": "application/json" },
    });
  };
  return { calls, fetchImpl };
}

function input(
  overrides: Partial<PayWithAnyTokenInput> & Pick<PayWithAnyTokenInput, "policy" | "fetchImpl">,
): PayWithAnyTokenInput {
  return {
    url: PAYEE,
    walletAddress: WALLET,
    tokenIn: HELD,
    amount: AMOUNT,
    apiKey: API_KEY,
    env: { HEDERA_NETWORK: "testnet" },
    ...overrides,
  };
}

const approvalBody = {
  requestId: "approval-1",
  approval: {
    to: "0x3333333333333333333333333333333333333333",
    data: "0xapprove",
    value: "0x0",
    chainId: UNICHAIN_SEPOLIA,
  },
  cancel: null,
};

const quoteBody = { requestId: "quote-1", routing: "CLASSIC", quote: QUOTE };

const swapBody = {
  requestId: "swap-1",
  swap: {
    to: "0x4444444444444444444444444444444444444444",
    data: "0xswap",
    value: "0x0",
    chainId: UNICHAIN_SEPOLIA,
  },
};

test("a verdict other than ALLOW does not call the Trading API", async () => {
  for (const verdict of ["BLOCK", "UNPROVEN"] as const) {
    let calls = 0;
    const fetchImpl: typeof fetch = async () => {
      calls += 1;
      throw new Error("Trading API was called");
    };
    const result = await payWithAnyToken(input({ policy: policy(verdict), fetchImpl }));
    assert.deepEqual(result, { ready: false, reason: "verdict" });
    assert.equal(calls, 0);
  }
});

test("ALLOW outside the spend cap does not call the Trading API", async () => {
  let calls = 0;
  const fetchImpl: typeof fetch = async () => {
    calls += 1;
    throw new Error("Trading API was called");
  };
  const result = await payWithAnyToken(
    input({ policy: policy("ALLOW", false), fetchImpl }),
  );
  assert.deepEqual(result, { ready: false, reason: "verdict" });
  assert.equal(calls, 0);
});

test("a chain other than Unichain Sepolia does not call the Trading API", async () => {
  let calls = 0;
  const fetchImpl: typeof fetch = async () => {
    calls += 1;
    throw new Error("Trading API was called");
  };
  const result = await payWithAnyToken(
    input({ policy: policy("ALLOW"), chainId: BASE_SEPOLIA, fetchImpl }),
  );
  assert.deepEqual(result, { ready: false, reason: "chain" });
  assert.equal(calls, 0);
});

test("429 stops before quote and swap", async () => {
  const trading = scripted([{ status: 429, body: { errorCode: "RequestBlocked" } }]);
  const result = await payWithAnyToken(
    input({ policy: policy("ALLOW"), fetchImpl: trading.fetchImpl }),
  );
  assert.deepEqual(result, { ready: false, reason: "rate-limit", status: 429 });
  assert.deepEqual(
    trading.calls.map((call) => call.url),
    [`${TRADING_API}/check_approval`],
  );
});

test("a 5xx quote stops before swap", async () => {
  const trading = scripted([
    { status: 200, body: approvalBody },
    { status: 504, body: { errorCode: "UpstreamTimeoutError" } },
  ]);
  const result = await payWithAnyToken(
    input({ policy: policy("ALLOW"), fetchImpl: trading.fetchImpl }),
  );
  assert.deepEqual(result, { ready: false, reason: "upstream", status: 504 });
  assert.deepEqual(
    trading.calls.map((call) => call.url),
    [`${TRADING_API}/check_approval`, `${TRADING_API}/quote`],
  );
});

test("an allowed payee gets an unsigned approval and swap on chain 1301", async () => {
  const trading = scripted([
    { status: 200, body: approvalBody },
    { status: 200, body: quoteBody },
    { status: 200, body: swapBody },
  ]);
  const result = await payWithAnyToken(
    input({ policy: policy("ALLOW"), fetchImpl: trading.fetchImpl }),
  );

  assert.equal(trading.calls.length, 3);
  assert.equal(trading.calls[0]?.body.chainId, UNICHAIN_SEPOLIA);
  assert.equal(trading.calls[0]?.body.token, HELD);
  assert.equal(trading.calls[0]?.body.amount, AMOUNT);
  assert.equal(trading.calls[0]?.apiKey, API_KEY);
  assert.equal(trading.calls[1]?.body.tokenInChainId, UNICHAIN_SEPOLIA);
  assert.equal(trading.calls[1]?.body.tokenOutChainId, UNICHAIN_SEPOLIA);
  assert.equal(trading.calls[1]?.body.tokenOut, USDC);
  assert.equal(trading.calls[1]?.body.type, "EXACT_INPUT");
  assert.deepEqual(trading.calls[2]?.body.quote, QUOTE);
  assert.equal(trading.calls[2]?.body.simulateTransaction, false);
  assert.deepEqual(result, {
    ready: true,
    sent: false,
    chainId: UNICHAIN_SEPOLIA,
    approval: {
      to: "0x3333333333333333333333333333333333333333",
      data: "0xapprove",
      value: "0x0",
      chainId: UNICHAIN_SEPOLIA,
    },
    swap: {
      to: "0x4444444444444444444444444444444444444444",
      data: "0xswap",
      value: "0x0",
      chainId: UNICHAIN_SEPOLIA,
    },
  });
});

test("EXACT_OUTPUT quote asks for the tokenOut amount", async () => {
  const sellerUsdc = "10000";
  const trading = scripted([
    { status: 200, body: approvalBody },
    { status: 200, body: { ...quoteBody, quote: { ...QUOTE, tradeType: "EXACT_OUTPUT" } } },
    { status: 200, body: swapBody },
  ]);
  const result = await payWithAnyToken(
    input({
      policy: policy("ALLOW"),
      fetchImpl: trading.fetchImpl,
      type: "EXACT_OUTPUT",
      amount: sellerUsdc,
      tokenOut: USDC,
    }),
  );

  assert.equal(trading.calls[1]?.url, `${TRADING_API}/quote`);
  assert.equal(trading.calls[1]?.body.type, "EXACT_OUTPUT");
  assert.equal(trading.calls[1]?.body.amount, sellerUsdc);
  assert.equal(trading.calls[1]?.body.tokenOut, USDC);
  assert.equal(trading.calls[1]?.body.tokenIn, HELD);
  assert.equal(trading.calls[1]?.body.tokenInChainId, UNICHAIN_SEPOLIA);
  assert.equal(trading.calls[1]?.body.tokenOutChainId, UNICHAIN_SEPOLIA);
  assert.equal(result.ready, true);
});

test("a network other than testnet does not call the Trading API", async () => {
  let calls = 0;
  const fetchImpl: typeof fetch = async () => {
    calls += 1;
    throw new Error("Trading API was called");
  };
  await assert.rejects(
    () =>
      payWithAnyToken(
        input({
          policy: policy("ALLOW"),
          env: { HEDERA_NETWORK: "mainnet" },
          fetchImpl,
        }),
      ),
    (error: unknown) => error instanceof BootRefused,
  );
  assert.equal(calls, 0);
});
