import assert from "node:assert/strict";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
  SELLER_PRICE_USDC_UNITS,
  isScriptEntry,
  transferPaysSeller,
  verdictAfterSellerPurchase,
  type TopicRow,
  type TransferLog,
} from "../../scripts/uniswap-swap-testnet.ts";

const seller = "a".repeat(64);
const other = "b".repeat(64);
const USDC = "0x31d0220469e10c4E71834a79b1f276d740d3768F";
const SELLER_B = "0x6a9ffaa29dbad4176d5b75bb568cb3a4b2284573";
const TRANSFER_TOPIC = "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";

function purchase(sequence: number, thirdParty: string, fixtureFalse = true): TopicRow {
  return { sequence, kind: "purchase", fixtureFalse, to: "", thirdParty };
}

function verdict(sequence: number, to: string, fixtureFalse = true): TopicRow {
  return { sequence, kind: "verdict", fixtureFalse, to, thirdParty: "" };
}

function transferLog(to: string, amount: bigint, token = USDC): TransferLog {
  return {
    address: token,
    topics: [
      TRANSFER_TOPIC,
      "0x" + "11".repeat(32),
      "0x" + to.slice(2).toLowerCase().padStart(64, "0"),
    ],
    data: "0x" + amount.toString(16).padStart(64, "0"),
  };
}

test("a verdict whose seller hash does not match stays UNPROVEN", () => {
  const judged = verdictAfterSellerPurchase([purchase(7, other), verdict(8, "ALLOW")], seller);
  assert.deepEqual(judged, { sequence: null, to: "UNPROVEN" });
});

test("a later verdict for another seller does not replace this seller", () => {
  const judged = verdictAfterSellerPurchase(
    [purchase(7, seller), verdict(8, "ALLOW"), purchase(9, other), verdict(10, "BLOCK")],
    seller,
  );
  assert.deepEqual(judged, { sequence: 8, to: "ALLOW" });
});

test("a newer purchase of this seller without a verdict keeps the earlier ALLOW", () => {
  const judged = verdictAfterSellerPurchase(
    [purchase(7, seller), verdict(8, "ALLOW"), purchase(9, seller)],
    seller,
  );
  assert.deepEqual(judged, { sequence: 8, to: "ALLOW" });
});

test("the seller price constant is 0.01 USDC", () => {
  assert.equal(SELLER_PRICE_USDC_UNITS, 10000n);
});

test("the transfer log pays the seller address exactly 10000", () => {
  assert.equal(
    transferPaysSeller([transferLog(SELLER_B, 10000n)], USDC, SELLER_B, 10000n),
    true,
  );
  assert.equal(
    transferPaysSeller([transferLog(SELLER_B, 9999n)], USDC, SELLER_B, 10000n),
    false,
  );
  assert.equal(
    transferPaysSeller(
      [transferLog("0x1111111111111111111111111111111111111111", 10000n)],
      USDC,
      SELLER_B,
      10000n,
    ),
    false,
  );
});

test("the test runner is not the swap script entry", () => {
  const scriptUrl = new URL("../../scripts/uniswap-swap-testnet.ts", import.meta.url).href;
  assert.equal(isScriptEntry(scriptUrl, process.argv[1]), false);
  assert.equal(isScriptEntry(scriptUrl, fileURLToPath(scriptUrl)), true);
});
