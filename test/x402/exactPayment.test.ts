import assert from "node:assert/strict";
import test from "node:test";
import { Wallet, verifyTypedData } from "ethers";
import {
  TRANSFER_WITH_AUTHORIZATION,
  encodeV2PaymentSignature,
  readPaymentResponse,
  transferWithAuthorizationTypedData,
} from "../../src/x402/exactPayment.ts";

const USDC = "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913";
const FROM = "0xc9c7b38C0942914fC8EA12063BC92dcd3b581670";
const PAY_TO = "0x5b32c973596078a967562ca652761404f19be0e9";
// public Hardhat test key (account 0 of the default Hardhat mnemonic), not a vet402 key
const TEST_KEY = "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80";

const message = {
  from: FROM,
  to: PAY_TO,
  value: "5000",
  validAfter: "1764920000",
  validBefore: "1764920120",
  nonce: "0x" + "ab".repeat(32),
};

test("TransferWithAuthorization typed data uses the Base USDC domain", () => {
  const typed = transferWithAuthorizationTypedData({
    chainId: 8453,
    verifyingContract: USDC,
    message,
  });
  assert.deepEqual(typed.domain, {
    name: "USD Coin",
    version: "2",
    chainId: 8453,
    verifyingContract: USDC,
  });
  assert.equal(typed.primaryType, "TransferWithAuthorization");
  assert.deepEqual(typed.types.TransferWithAuthorization, TRANSFER_WITH_AUTHORIZATION);
  assert.deepEqual(typed.message, message);
});

test("a fixed test key recovers the signer of that typed data", async () => {
  const typed = transferWithAuthorizationTypedData({
    chainId: 8453,
    verifyingContract: USDC,
    message,
  });
  const wallet = new Wallet(TEST_KEY);
  const signature = await wallet.signTypedData(typed.domain, typed.types, typed.message);
  const recovered = verifyTypedData(typed.domain, typed.types, typed.message, signature);
  assert.equal(recovered, wallet.address);
});

test("v2 exact payment uses PAYMENT-SIGNATURE and carries the authorization", () => {
  const encoded = encodeV2PaymentSignature({
    resourceUrl: "https://seller.example/quote",
    accept: {
      scheme: "exact",
      network: "eip155:8453",
      amount: "5000",
      asset: USDC,
      payTo: PAY_TO,
      maxTimeoutSeconds: 60,
    },
    authorization: message,
    signature: "0x" + "11".repeat(65),
  });
  assert.equal(encoded.headerName, "PAYMENT-SIGNATURE");
  const body = JSON.parse(Buffer.from(encoded.headerValue, "base64").toString("utf8"));
  assert.equal(body.x402Version, 2);
  assert.deepEqual(body.resource, { url: "https://seller.example/quote" });
  assert.equal(body.accepted.scheme, "exact");
  assert.equal(body.accepted.network, "eip155:8453");
  assert.equal(body.accepted.amount, "5000");
  assert.equal(body.accepted.payTo, PAY_TO);
  assert.deepEqual(body.payload.authorization, message);
  assert.equal(body.payload.signature, "0x" + "11".repeat(65));
});

test("PAYMENT-RESPONSE and X-PAYMENT-RESPONSE both yield the transaction hash", () => {
  const payload = Buffer.from(
    JSON.stringify({ success: true, transaction: "0x" + "cd".repeat(32), network: "eip155:8453" }),
    "utf8",
  ).toString("base64");
  const fromV2 = readPaymentResponse({
    get(name: string) {
      return name === "PAYMENT-RESPONSE" ? payload : null;
    },
  });
  const fromV1 = readPaymentResponse({
    get(name: string) {
      return name === "X-PAYMENT-RESPONSE" ? payload : null;
    },
  });
  assert.equal(fromV2?.transaction, "0x" + "cd".repeat(32));
  assert.equal(fromV1?.transaction, "0x" + "cd".repeat(32));
});
