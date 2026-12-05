import assert from "node:assert/strict";
import test from "node:test";
import { VetDeliveryPolicy } from "../../src/policy/VetDeliveryPolicy.ts";
import { payWithAnyToken } from "../../src/uniswap/payWithAnyToken.ts";

const TRADING_API = "https://trade-api.gateway.uniswap.org/v1";
const BASE = 8453;
const BASE_USDC = "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913";
const WALLET = "0xc9c7b38C0942914fC8EA12063BC92dcd3b581670";
const NATIVE = "0x0000000000000000000000000000000000000000";

test("Base chainId and a caller USDC are quoted as EXACT_OUTPUT with that slippage", async () => {
  const calls: Array<{ url: string; body: Record<string, unknown> }> = [];
  const fetchImpl: typeof fetch = async (input, init) => {
    const raw = typeof init?.body === "string" ? init.body : "";
    calls.push({ url: String(input), body: raw.length > 0 ? JSON.parse(raw) : {} });
    if (calls.length === 1) {
      return Response.json({ approval: null, cancel: null });
    }
    if (calls.length === 2) {
      return Response.json({
        quote: { chainId: BASE, tradeType: "EXACT_OUTPUT", input: { amount: "10" } },
      });
    }
    return Response.json({
      swap: { to: BASE_USDC, data: "0xswap", value: "0x10", chainId: BASE },
    });
  };

  const result = await payWithAnyToken({
    policy: new VetDeliveryPolicy({
      readVerdict: () => "ALLOW",
      verifyNow: async () => "ALLOW",
      withinCaps: () => true,
    }),
    url: "https://horizonpulse.dev/api/market/quote?url=https%3A%2F%2Fhorizonpulse.dev%2Fapi%2Fpulse",
    walletAddress: WALLET,
    tokenIn: NATIVE,
    tokenOut: BASE_USDC,
    type: "EXACT_OUTPUT",
    amount: "5000",
    chainId: BASE,
    slippageTolerance: 1,
    apiKey: "fixture-key",
    env: { HEDERA_NETWORK: "testnet" },
    fetchImpl,
  });

  assert.equal(calls.length, 3);
  assert.equal(calls[0]?.url, `${TRADING_API}/check_approval`);
  assert.equal(calls[0]?.body.chainId, BASE);
  assert.equal(calls[0]?.body.token, NATIVE);
  assert.equal(calls[0]?.body.amount, "5000");
  assert.equal(calls[1]?.url, `${TRADING_API}/quote`);
  assert.equal(calls[1]?.body.type, "EXACT_OUTPUT");
  assert.equal(calls[1]?.body.amount, "5000");
  assert.equal(calls[1]?.body.tokenIn, NATIVE);
  assert.equal(calls[1]?.body.tokenOut, BASE_USDC);
  assert.equal(calls[1]?.body.tokenInChainId, BASE);
  assert.equal(calls[1]?.body.tokenOutChainId, BASE);
  assert.equal(calls[1]?.body.slippageTolerance, 1);
  assert.equal(calls[2]?.url, `${TRADING_API}/swap`);
  assert.deepEqual(result, {
    ready: true,
    sent: false,
    chainId: BASE,
    approval: null,
    swap: { to: BASE_USDC, data: "0xswap", value: "0x10", chainId: BASE },
  });
});
