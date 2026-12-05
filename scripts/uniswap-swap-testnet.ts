import { createHash } from "node:crypto";
import fs, { realpathSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Wallet, JsonRpcProvider, getAddress, Interface } from "ethers";
import { VetDeliveryPolicy, type PayeeVerdict } from "../src/policy/VetDeliveryPolicy.ts";
import { payWithAnyToken, type UnsignedTx } from "../src/uniswap/payWithAnyToken.ts";

const CHAIN_ID = 1301;
const RPC = "https://sepolia.unichain.org";
const EXPLORER = "https://sepolia.uniscan.xyz/tx/";
const WALLET = getAddress("0x6db137549302E9b98abcB2a275b642f485895E2d");
const NATIVE_ETH = "0x0000000000000000000000000000000000000000";
const USDC = "0x31d0220469e10c4E71834a79b1f276d740d3768F";
// 0.01 USDC in 6-decimal base units. EXACT_OUTPUT asks for this tokenOut amount.
export const SELLER_PRICE_USDC_UNITS = 10000n;
const FEE_CAP_WEI = 2n * 10n ** 15n;
const TRANSFER_TOPIC = "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";

// Account B (0.0.11697054) stand-in from docs/agentic-markets-2026/E2E_TESTNET.md.
const SELLER_B = getAddress("0x6a9ffaa29dbad4176d5b75bb568cb3a4b2284573");

const TOPIC_ID = "0.0.11716583";
const MIRROR_ORIGIN = "https://testnet.mirrornode.hedera.com";
const SELLER_URL = "http://127.0.0.1:56212/resource";

const ERC20 = new Interface([
  "function balanceOf(address) view returns (uint256)",
  "function transfer(address to, uint256 amount) returns (bool)",
]);

export type TopicRow = {
  sequence: number;
  kind: string;
  fixtureFalse: boolean;
  to: string;
  thirdParty: string;
};

export type SellerJudgment = {
  sequence: number | null;
  to: PayeeVerdict;
};

export type TransferLog = {
  address?: string;
  topics?: string[];
  data?: string;
};

type MirrorMessage = {
  sequence_number: number;
  message: string;
};

function redact(value: unknown): string {
  return String(value).replace(/0x[a-fA-F0-9]{64}/g, "0x[redacted]");
}

function fail(message: string): never {
  process.stderr.write(`${redact(message)}\n`);
  process.exit(1);
}

export function isScriptEntry(moduleUrl: string, argv1: string | undefined): boolean {
  if (argv1 === undefined || argv1.length === 0) return false;
  try {
    return realpathSync(fileURLToPath(moduleUrl)) === realpathSync(resolve(argv1));
  } catch {
    return false;
  }
}

function asWei(value: string): bigint {
  if (/^0x[0-9a-fA-F]+$/.test(value)) return BigInt(value);
  if (/^[0-9]+$/.test(value)) return BigInt(value);
  fail(`unexpected tx value ${value}`);
}

function sha256(text: string): string {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

function mirrorPage(next: string | null | undefined, topicId: string): string {
  if (next === null || next === undefined || next.length === 0) return "";
  const prefix = `/api/v1/topics/${topicId}/messages`;
  if (next.startsWith(prefix)) return `${MIRROR_ORIGIN}${next}`;
  fail("refusing a non-testnet mirror page");
}

async function readTopic(topicId: string): Promise<TopicRow[]> {
  if (topicId !== TOPIC_ID) fail(`refusing topic ${topicId}`);
  const rows: TopicRow[] = [];
  const seenSequence = new Set<number>();
  let path = `${MIRROR_ORIGIN}/api/v1/topics/${topicId}/messages?limit=100`;
  for (let page = 0; path.length > 0; page += 1) {
    if (page > 20) fail("mirror page limit");
    if (!path.startsWith(`${MIRROR_ORIGIN}/api/v1/topics/${topicId}/messages`)) {
      fail("refusing a non-testnet mirror");
    }
    const response = await fetch(path, { redirect: "error" });
    if (!response.ok) fail(`mirror status ${response.status}`);
    const body = (await response.json()) as {
      messages?: MirrorMessage[];
      links?: { next?: string | null };
    };
    for (const message of body.messages ?? []) {
      if (!Number.isInteger(message.sequence_number)) fail("mirror sequence missing");
      if (seenSequence.has(message.sequence_number)) fail(`duplicate sequence ${message.sequence_number}`);
      seenSequence.add(message.sequence_number);
      const parsed = parseMessage(message);
      if (parsed !== null) rows.push(parsed);
    }
    path = mirrorPage(body.links?.next, topicId);
  }
  return rows;
}

function parseMessage(message: MirrorMessage): TopicRow | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.from(message.message, "base64").toString("utf8"));
  } catch {
    return null;
  }
  if (typeof parsed !== "object" || parsed === null) return null;
  const body = parsed as Record<string, unknown>;
  const kind = typeof body.kind === "string" ? body.kind : "";
  return {
    sequence: message.sequence_number,
    kind,
    fixtureFalse: body.fixture === false,
    to: typeof body.to === "string" ? body.to : "",
    thirdParty: typeof body.third_party === "string" ? body.third_party : "",
  };
}

function nearestPurchaseBefore(rows: TopicRow[], sequence: number): TopicRow | null {
  let nearest: TopicRow | null = null;
  for (const row of rows) {
    if (row.kind !== "purchase" || !row.fixtureFalse) continue;
    if (row.sequence >= sequence || row.thirdParty.length === 0) continue;
    if (nearest === null || row.sequence > nearest.sequence) nearest = row;
  }
  return nearest;
}

export function verdictAfterSellerPurchase(rows: TopicRow[], sellerHash: string): SellerJudgment {
  const wanted = sellerHash.toLowerCase();
  const verdicts = rows
    .filter((row) => row.kind === "verdict" && row.fixtureFalse)
    .sort((left, right) => right.sequence - left.sequence);
  for (const verdict of verdicts) {
    const prior = nearestPurchaseBefore(rows, verdict.sequence);
    if (prior === null || prior.thirdParty.toLowerCase() !== wanted) continue;
    if (verdict.to !== "ALLOW" && verdict.to !== "UNPROVEN" && verdict.to !== "BLOCK") {
      return { sequence: null, to: "UNPROVEN" };
    }
    return { sequence: verdict.sequence, to: verdict.to };
  }
  return { sequence: null, to: "UNPROVEN" };
}

function topicAddress(topic: string | undefined): string {
  if (typeof topic !== "string") return "";
  const hex = topic.toLowerCase();
  if (!/^0x[0-9a-f]{64}$/.test(hex)) return "";
  return `0x${hex.slice(-40)}`;
}

export function transferPaysSeller(
  logs: TransferLog[],
  token: string,
  seller: string,
  amount: bigint,
): boolean {
  const tokenHex = token.toLowerCase();
  const sellerHex = seller.toLowerCase();
  for (const log of logs) {
    if (String(log.address ?? "").toLowerCase() !== tokenHex) continue;
    const topics = log.topics ?? [];
    if (String(topics[0] ?? "").toLowerCase() !== TRANSFER_TOPIC) continue;
    if (topicAddress(topics[2]) !== sellerHex) continue;
    if (typeof log.data !== "string" || !/^0x[0-9a-fA-F]+$/.test(log.data)) continue;
    if (BigInt(log.data) === amount) return true;
  }
  return false;
}

function loadDeployerKey(): string {
  const keyPath = process.env.VET402_KEY_PATH;
  if (!keyPath) fail("VET402_KEY_PATH is required");
  if (keyPath.includes("mainnet")) fail("refusing a mainnet key path");
  const file = JSON.parse(fs.readFileSync(keyPath, "utf8")) as {
    keys?: Array<{ role?: string; address?: string; private_key?: string }>;
  };
  const deployer = file.keys?.find((item) => item.role === "deployer");
  if (!deployer?.address || !deployer.private_key) fail("deployer key missing");
  if (getAddress(deployer.address) !== WALLET) fail("deployer address mismatch");
  return deployer.private_key;
}

async function assertChain(provider: JsonRpcProvider): Promise<void> {
  const network = await provider.getNetwork();
  if (network.chainId !== BigInt(CHAIN_ID)) fail(`rpc chain ${network.chainId}`);
  const raw = await provider.send("eth_chainId", []);
  if (BigInt(raw) !== BigInt(CHAIN_ID)) fail(`eth_chainId ${raw}`);
}

async function sendOnUnichain(wallet: Wallet, tx: UnsignedTx, value: bigint): Promise<string> {
  if (tx.chainId !== CHAIN_ID) fail(`refusing chain ${tx.chainId}`);
  if (!tx.data || tx.data === "0x") fail("refusing empty calldata");
  const code = await wallet.provider!.getCode(tx.to);
  if (code === "0x") fail(`refusing an EOA destination ${tx.to}`);
  const gas = await wallet.estimateGas({ to: tx.to, data: tx.data, value, chainId: CHAIN_ID });
  const fee = await wallet.provider!.getFeeData();
  const maxFee = fee.maxFeePerGas ?? 0n;
  if (maxFee * gas > FEE_CAP_WEI) fail("fee cap exceeded");
  const sent = await wallet.sendTransaction({
    to: tx.to,
    data: tx.data,
    value,
    chainId: CHAIN_ID,
    gasLimit: (gas * 12n) / 10n,
  });
  const receipt = await sent.wait();
  if (receipt === null || receipt.status !== 1) fail(`receipt status ${receipt?.status}`);
  const rpcReceipt = await wallet.provider!.send("eth_getTransactionReceipt", [sent.hash]);
  if (rpcReceipt?.status !== "0x1") fail(`rpc receipt status ${rpcReceipt?.status}`);
  process.stdout.write(
    `receipt status=${receipt.status} rpc_status=${rpcReceipt.status} tx=${sent.hash}\n`,
  );
  return sent.hash;
}

async function usdcBalance(provider: JsonRpcProvider): Promise<bigint> {
  const data = ERC20.encodeFunctionData("balanceOf", [WALLET]);
  const raw = await provider.call({ to: USDC, data });
  return BigInt(raw);
}

function sellerTransfer(): UnsignedTx {
  return {
    to: USDC,
    data: ERC20.encodeFunctionData("transfer", [SELLER_B, SELLER_PRICE_USDC_UNITS]),
    value: "0x0",
    chainId: CHAIN_ID,
  };
}

async function main(): Promise<void> {
  if (process.env.HEDERA_NETWORK !== "testnet") fail("refusing to start");

  const topicRows = await readTopic(TOPIC_ID);
  const live = verdictAfterSellerPurchase(topicRows, sha256(SELLER_URL));
  const sequence = live.sequence === null ? "none" : String(live.sequence);
  process.stdout.write(`hcs sequence=${sequence} verdict=${live.to}\n`);
  if (live.to !== "ALLOW") {
    fail(`stopping before Trading API sequence=${sequence} verdict=${live.to}`);
  }

  const key = loadDeployerKey();
  const provider = new JsonRpcProvider(RPC, CHAIN_ID, { staticNetwork: true });
  await assertChain(provider);
  const wallet = new Wallet(key, provider);
  if (getAddress(wallet.address) !== WALLET) fail("key does not match deployer address");

  const policy = new VetDeliveryPolicy({
    readVerdict: (url) => verdictAfterSellerPurchase(topicRows, sha256(url)).to,
    verifyNow: async () => fail("refusing verify-now after the live HCS read"),
    withinCaps: () => true,
  });
  const built = await payWithAnyToken({
    policy,
    url: SELLER_URL,
    walletAddress: WALLET,
    tokenIn: NATIVE_ETH,
    tokenOut: USDC,
    type: "EXACT_OUTPUT",
    amount: SELLER_PRICE_USDC_UNITS.toString(),
    chainId: CHAIN_ID,
    env: { HEDERA_NETWORK: "testnet" },
  });

  if (!built.ready) {
    const status = "status" in built ? ` status=${built.status}` : "";
    fail(`swap not built reason=${built.reason}${status}`);
  }
  if (built.chainId !== CHAIN_ID || built.sent !== false) fail("unexpected payWithAnyToken result");

  if (built.approval !== null) {
    const approvalValue = asWei(built.approval.value);
    if (approvalValue !== 0n) fail("refusing an approval that moves ETH");
    process.stdout.write(`approval to=${built.approval.to}\n`);
    await sendOnUnichain(wallet, built.approval, 0n);
  }

  const swapValue = asWei(built.swap.value);
  if (swapValue <= 0n) fail("refusing a native swap that sends no ETH");
  const balance = await provider.getBalance(WALLET);
  if (balance < swapValue + FEE_CAP_WEI) {
    fail(`balance ${balance} cannot cover swap value ${swapValue} and the fee cap`);
  }
  process.stdout.write(`swap to=${built.swap.to} value_wei=${swapValue} amount_usdc=${SELLER_PRICE_USDC_UNITS}\n`);
  const swapHash = await sendOnUnichain(wallet, built.swap, swapValue);
  process.stdout.write(`swap explorer ${EXPLORER}${swapHash}\n`);

  // The transfer amount is the seller price in USDC base units.
  const held = await usdcBalance(provider);
  if (held < SELLER_PRICE_USDC_UNITS) fail(`USDC balance ${held} is below the seller price`);
  const payment = sellerTransfer();
  process.stdout.write(`transfer to=${SELLER_B} amount=${SELLER_PRICE_USDC_UNITS}\n`);
  const transferHash = await sendOnUnichain(wallet, payment, 0n);
  const transferReceipt = await provider.send("eth_getTransactionReceipt", [transferHash]);
  if (transferReceipt?.status !== "0x1") fail(`transfer rpc receipt status ${transferReceipt?.status}`);
  const logs = Array.isArray(transferReceipt.logs) ? (transferReceipt.logs as TransferLog[]) : [];
  if (!transferPaysSeller(logs, USDC, SELLER_B, SELLER_PRICE_USDC_UNITS)) {
    fail("transfer log did not pay the seller price");
  }
  process.stdout.write(`transfer explorer ${EXPLORER}${transferHash}\n`);
}

if (isScriptEntry(import.meta.url, process.argv[1])) {
  await main();
}
