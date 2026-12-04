import { createHash } from "node:crypto";
import fs from "node:fs";
import { Wallet, JsonRpcProvider, getAddress } from "ethers";
import { VetDeliveryPolicy, type PayeeVerdict } from "../src/policy/VetDeliveryPolicy.ts";
import { payWithAnyToken, type UnsignedTx } from "../src/uniswap/payWithAnyToken.ts";

const CHAIN_ID = 1301;
const RPC = "https://sepolia.unichain.org";
const EXPLORER = "https://sepolia.uniscan.xyz/tx/";
const WALLET = getAddress("0x6db137549302E9b98abcB2a275b642f485895E2d");
const NATIVE_ETH = "0x0000000000000000000000000000000000000000";
const USDC = "0x31d0220469e10c4E71834a79b1f276d740d3768F";
const AMOUNT_WEI = 10n ** 15n;
const FEE_CAP_WEI = 2n * 10n ** 15n;

// Account B (0.0.11697054) stand-in from docs/agentic-markets-2026/E2E_TESTNET.md.
// readVerdict uses the latest HCS verdict on this topic with fixture false.
const TOPIC_ID = "0.0.11716583";
const MIRROR_ORIGIN = "https://testnet.mirrornode.hedera.com";
const SELLER_URL = "http://127.0.0.1:56212/resource";

type MirrorMessage = {
  sequence_number: number;
  message: string;
};

type TopicRow = {
  sequence: number;
  kind: string;
  fixtureFalse: boolean;
  to: string;
  thirdParty: string;
};

type LiveVerdict = {
  sequence: number;
  to: PayeeVerdict;
  sellerHash: string;
};

function redact(value: unknown): string {
  return String(value).replace(/0x[a-fA-F0-9]{64}/g, "0x[redacted]");
}

function fail(message: string): never {
  process.stderr.write(`${redact(message)}\n`);
  process.exit(1);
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

function latestFixtureFalseVerdict(rows: TopicRow[]): LiveVerdict {
  const verdicts = rows.filter((row) => row.kind === "verdict" && row.fixtureFalse);
  if (verdicts.length === 0) fail("no fixture-false verdict");
  const latest = verdicts.reduce((left, right) => (left.sequence > right.sequence ? left : right));
  if (latest.to !== "ALLOW" && latest.to !== "UNPROVEN" && latest.to !== "BLOCK") {
    fail(`verdict sequence ${latest.sequence} is not a payee verdict`);
  }
  const purchases = rows.filter(
    (row) =>
      row.kind === "purchase" && row.fixtureFalse && row.sequence < latest.sequence && row.thirdParty.length > 0,
  );
  if (purchases.length === 0) fail(`verdict sequence ${latest.sequence} has no seller`);
  const purchase = purchases.reduce((left, right) => (left.sequence > right.sequence ? left : right));
  return { sequence: latest.sequence, to: latest.to, sellerHash: purchase.thirdParty };
}

function verdictForSeller(live: LiveVerdict, url: string): PayeeVerdict {
  if (sha256(url) !== live.sellerHash) return "UNPROVEN";
  return live.to;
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

async function sendOnUnichain(
  wallet: Wallet,
  tx: UnsignedTx,
  value: bigint,
): Promise<string> {
  if (tx.chainId !== CHAIN_ID) fail(`refusing chain ${tx.chainId}`);
  if (!tx.data || tx.data === "0x") fail("refusing a swap with empty calldata");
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

if (process.env.HEDERA_NETWORK !== "testnet") fail("refusing to start");

const topicRows = await readTopic(TOPIC_ID);
const live = latestFixtureFalseVerdict(topicRows);
const verdict = verdictForSeller(live, SELLER_URL);
process.stdout.write(`hcs sequence=${live.sequence} verdict=${verdict}\n`);
if (verdict !== "ALLOW") {
  fail(`stopping before Trading API sequence=${live.sequence} verdict=${verdict}`);
}

const key = loadDeployerKey();
const provider = new JsonRpcProvider(RPC, CHAIN_ID, { staticNetwork: true });
await assertChain(provider);
const wallet = new Wallet(key, provider);
if (getAddress(wallet.address) !== WALLET) fail("key does not match deployer address");

const balance = await provider.getBalance(WALLET);
if (balance < AMOUNT_WEI) fail(`balance ${balance} is below 0.001 ETH`);

const policy = new VetDeliveryPolicy({
  readVerdict: (url) => verdictForSeller(live, url),
  verifyNow: async () => fail("refusing verify-now after the live HCS read"),
  withinCaps: () => true,
});
const built = await payWithAnyToken({
  policy,
  url: SELLER_URL,
  walletAddress: WALLET,
  tokenIn: NATIVE_ETH,
  tokenOut: USDC,
  amount: AMOUNT_WEI.toString(),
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
if (swapValue !== AMOUNT_WEI) fail(`refusing swap value ${swapValue}`);
process.stdout.write(`swap to=${built.swap.to} value_wei=${swapValue}\n`);
const hash = await sendOnUnichain(wallet, built.swap, swapValue);
process.stdout.write(`explorer ${EXPLORER}${hash}\n`);
