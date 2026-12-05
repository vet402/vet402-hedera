// Writes one record of the 2026-12-05 Base mainnet run to the existing Hedera testnet topic.
// The payment settled on Base. HCS is the audit log for a payment that settled on another chain.
import { createHash } from "node:crypto";
import { AccountId, Client, Hbar, TopicMessageSubmitTransaction } from "@hiero-ledger/sdk";
import { gate } from "../src/boot/network.ts";
import { loadTestnetPrivateKey } from "../src/live/testnet.ts";

const TOPIC_ID = "0.0.11716583";
const ACCOUNT_A = "0.0.11697046";
const MAX_FEE_TINYBARS = 20_000_000;
const LISTING_URL = "https://horizonpulse.dev/api/market/quote";

export function baseRecord(): Record<string, unknown> {
  return {
    kind: "external_settlement",
    chain: "eip155:8453",
    third_party: createHash("sha256").update(LISTING_URL).digest("hex"),
    verdict: "ALLOW",
    check_as_of: "2026-12-05T11:12:29.667Z",
    swap_tx: "0xff16afa22c74f63f5890790d5ffdc1746a10548c191e17d2bb29044565d87eac",
    payment_tx: "0x8524bc6d7649e9bf7265dd056dc31246538e314bb2c7884e9995df98ef10cfab",
    amount: "5000",
    asset: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913",
    pay_to: "0x5b32c973596078a967562ca652761404f19be0e9",
    paid_by: "vet402",
    settled_on: "base",
    fixture: false,
  };
}

async function main(): Promise<void> {
  if (gate({ HEDERA_NETWORK: process.env.HEDERA_NETWORK }) !== "testnet") throw new Error("refusing to start");
  const text = JSON.stringify(baseRecord());
  const bytes = new TextEncoder().encode(text);
  if (bytes.byteLength > 1024) throw new Error("message exceeds 1024 bytes");
  const client = Client.forTestnet().setOperator(AccountId.fromString(ACCOUNT_A), loadTestnetPrivateKey("A"));
  try {
    const response = await new TopicMessageSubmitTransaction()
      .setTopicId(TOPIC_ID)
      .setMessage(bytes)
      .setMaxTransactionFee(Hbar.fromTinybars(MAX_FEE_TINYBARS))
      .execute(client);
    const receipt = await response.getReceipt(client);
    const status = receipt.status.toString();
    if (status !== "SUCCESS" || receipt.topicSequenceNumber === null) throw new Error(`topic message failed: ${status}`);
    process.stdout.write(`tx=${response.transactionId.toString()} sequence=${receipt.topicSequenceNumber.toString()} bytes=${bytes.byteLength}\n`);
  } finally {
    client.close();
  }
}

if (process.argv[1]?.endsWith("hcs-base-record.ts")) await main();
