import fs from "node:fs";
import { Wallet, JsonRpcProvider, getAddress } from "ethers";
import { VetDeliveryPolicy } from "../src/policy/VetDeliveryPolicy.ts";
import { payWithAnyToken, type UnsignedTx } from "../src/uniswap/payWithAnyToken.ts";

const CHAIN_ID = 1301;
const RPC = "https://sepolia.unichain.org";
const EXPLORER = "https://sepolia.uniscan.xyz/tx/";
const WALLET = getAddress("0x6db137549302E9b98abcB2a275b642f485895E2d");
const NATIVE_ETH = "0x0000000000000000000000000000000000000000";
const USDC = "0x31d0220469e10c4E71834a79b1f276d740d3768F";
const AMOUNT_WEI = 10n ** 15n;
const FEE_CAP_WEI = 2n * 10n ** 15n;

// Demo seller: a fixed dependency. readVerdict always returns ALLOW and
// withinCaps always returns true. This is not a live Hedera verdict.
const DEMO_SELLER_URL = "https://demo.example/seller";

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

function demoAllowPolicy(): VetDeliveryPolicy {
  return new VetDeliveryPolicy({
    readVerdict: () => "ALLOW",
    verifyNow: async () => "ALLOW",
    withinCaps: () => true,
  });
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

const key = loadDeployerKey();
const provider = new JsonRpcProvider(RPC, CHAIN_ID, { staticNetwork: true });
await assertChain(provider);
const wallet = new Wallet(key, provider);
if (getAddress(wallet.address) !== WALLET) fail("key does not match deployer address");

const balance = await provider.getBalance(WALLET);
if (balance < AMOUNT_WEI) fail(`balance ${balance} is below 0.001 ETH`);

const policy = demoAllowPolicy();
process.stdout.write("policy demo-seller fixed ALLOW\n");
const built = await payWithAnyToken({
  policy,
  url: DEMO_SELLER_URL,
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
