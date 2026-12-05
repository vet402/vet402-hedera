// Base mainnet entry. It does not read HEDERA_NETWORK.
// A chain send runs only when BASE_MAINNET_APPROVED is 2026-12-05 and DRY_RUN is 0.
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { JsonRpcProvider, Wallet, getAddress } from "ethers";
import {
  SPEND_CAP_MICROS,
  X402_UNIT_CAP,
  amountInWeiOf,
  ethPriceFromQuote,
  ethUsdFromCoinbase,
  formatUsdMicros,
  gasMicrosOf,
  weiToUsdMicrosCeil,
} from "../src/uniswap/quoteSpend.ts";
import {
  encodeV2PaymentSignature,
  readPaymentResponse,
  transferWithAuthorizationTypedData,
  type AuthorizationMessage,
  type ExactAccept,
} from "../src/x402/exactPayment.ts";

export const SELLER_URL =
  "https://horizonpulse.dev/api/market/quote?url=https%3A%2F%2Fhorizonpulse.dev%2Fapi%2Fpulse";
// vet402 hackathon deployer. The same key sent the Unichain Sepolia swaps. Funded on Base with 0.001 ETH on 2026-12-05.
export const PAYER = "0x6db137549302E9b98abcB2a275b642f485895E2d";
// A live run that reaches the swap counts as one attempt. A fourth attempt stops before any send.
export const MAX_ATTEMPTS = 3;
// vet402 addresses from its wallet registry on 2026-12-05. A payTo on this list is vet402 paying itself, so the run stops.
export const VET402_ADDRESSES: ReadonlySet<string> = new Set(
  [
    "0x6db137549302E9b98abcB2a275b642f485895E2d",
    "0xc9c7b38C0942914fC8EA12063BC92dcd3b581670",
    "0x24d5DD87fB24eC4D923b9c1D1d0dDedD8eeD037d",
    "0xd9dEe7E9382a73b365845CC8A989DF26b2386354",
    "0x2180A4d582B0551c596830320139adb163bd271a",
    "0x01fF7F7BeF75c87F16a1C3De5E0F030829623117",
    "0x6a9fFAa29dbad4176D5b75BB568Cb3a4b2284573",
    "0x8B59b1D354B4b7a285E8cCe232E4C745c619B2c1",
    "0xd8bc35AA0ba18DdBBa4b9D1d49C66F220ADE3a95",
  ].map((address) => address.toLowerCase()),
);
const BASE_USDC = "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913";
const NATIVE_ETH = "0x0000000000000000000000000000000000000000";
const CHAIN_ID = 8453;
const TRADING_API = "https://trade-api.gateway.uniswap.org/v1";
const COINBASE_ETH_USD = "https://api.coinbase.com/v2/prices/ETH-USD/spot";
const BASE_RPC = "https://mainnet.base.org";
const APPROVED = "2026-12-05";
const TRANSFER_TOPIC = "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";

export type RunEnv = {
  DRY_RUN?: string;
  BASE_MAINNET_APPROVED?: string;
  UNISWAP_API_KEY?: string;
  BASE_PAYER_PRIVATE_KEY?: string;
  HEDERA_NETWORK?: string;
};

export type TransferLog = { address?: string; topics?: string[]; data?: string };

export type UnsignedSend = { to: string; data: string; value: string; chainId: number };

export type SendReceipt = { hash: string; status: string; logs: TransferLog[] };

type TypedSign = {
  domain: { name: string; version: string; chainId: number; verifyingContract: string };
  types: { TransferWithAuthorization: Array<{ name: string; type: string }> };
  primaryType: "TransferWithAuthorization";
  message: AuthorizationMessage;
};

export type RunInput = {
  env: RunEnv;
  fetchImpl?: typeof fetch;
  sendTransaction?: (tx: UnsignedSend) => Promise<SendReceipt>;
  readPrivateKey?: () => string;
  addressOfKey?: (key: string) => string;
  signTypedData?: (typed: TypedSign) => Promise<string>;
  nowSec?: () => number;
  nonce?: () => string;
  statePath?: string;
  attemptsPath?: string;
  stdout?: (line: string) => void;
};

// vet402 records a verdict per listing URL. The query string is the request input, so the check uses origin and path.
export function listingUrl(sellerUrl: string): string {
  const parsed = new URL(sellerUrl);
  return `${parsed.origin}${parsed.pathname}`;
}

export function vet402CheckUrl(sellerUrl: string): string {
  const url = new URL("https://vet402.com/api/v1/check");
  url.searchParams.set("url", listingUrl(sellerUrl));
  url.searchParams.set("method", "GET");
  return url.toString();
}

export function isScriptEntry(moduleUrl: string, argv1: string | undefined): boolean {
  if (argv1 === undefined || argv1.length === 0) return false;
  try {
    return realpathSync(fileURLToPath(moduleUrl)) === realpathSync(resolve(argv1));
  } catch {
    return false;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function integerString(value: unknown): string | null {
  if (typeof value === "bigint" && value >= 0n) return value.toString();
  if (typeof value === "number" && Number.isInteger(value) && value >= 0) return String(value);
  if (typeof value === "string" && /^\d+$/.test(value)) return value;
  return null;
}

// A missing file means no live attempt yet. A file that exists but does not parse counts as the cap, so the run stops.
export function readAttempts(path: string | undefined): number {
  if (path === undefined || !existsSync(path)) return 0;
  try {
    const parsed = JSON.parse(readFileSync(path, "utf8")) as { live_attempts?: unknown };
    return typeof parsed.live_attempts === "number" ? parsed.live_attempts : MAX_ATTEMPTS;
  } catch {
    return MAX_ATTEMPTS;
  }
}

function writeAttempts(path: string | undefined, count: number): void {
  if (path === undefined) return;
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify({ live_attempts: count, max_attempts: MAX_ATTEMPTS }, null, 2)}\n`);
}

function readDeployerKey(env: RunEnv): string {
  if (env.BASE_PAYER_PRIVATE_KEY) return env.BASE_PAYER_PRIVATE_KEY;
  const path = process.env.VET402_KEY_PATH;
  if (!path) return "";
  const file = JSON.parse(readFileSync(path, "utf8")) as { keys?: Array<{ role?: string; private_key?: string }> };
  return file.keys?.find((item) => item.role === "deployer")?.private_key ?? "";
}

function redact(text: string, env: RunEnv): string {
  let out = text;
  for (const secret of [env.UNISWAP_API_KEY, env.BASE_PAYER_PRIVATE_KEY]) {
    if (typeof secret === "string" && secret.length > 0) out = out.split(secret).join("[redacted]");
  }
  return out;
}

function writeState(path: string, record: unknown, env: RunEnv): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, redact(`${JSON.stringify(record, null, 2)}\n`, env));
}

async function readJson(response: Response): Promise<unknown> {
  try {
    return await response.json();
  } catch {
    return null;
  }
}

function topicAddress(topic: string | undefined): string {
  if (typeof topic !== "string" || !/^0x[0-9a-fA-F]{64}$/.test(topic)) return "";
  return `0x${topic.slice(-40).toLowerCase()}`;
}

export function usdcReceived(logs: TransferLog[], recipient: string, minimum: bigint): boolean {
  const want = recipient.toLowerCase();
  const token = BASE_USDC.toLowerCase();
  let total = 0n;
  for (const log of logs) {
    if (String(log.address ?? "").toLowerCase() !== token) continue;
    const topics = log.topics ?? [];
    if (String(topics[0] ?? "").toLowerCase() !== TRANSFER_TOPIC) continue;
    if (topicAddress(topics[2]) !== want) continue;
    if (typeof log.data !== "string" || !/^0x[0-9a-fA-F]+$/.test(log.data)) continue;
    total += BigInt(log.data);
  }
  return total >= minimum;
}

function asWei(value: string): bigint | null {
  if (/^0x[0-9a-fA-F]+$/.test(value)) return BigInt(value);
  if (/^[0-9]+$/.test(value)) return BigInt(value);
  return null;
}

function parseAccept(value: unknown): ExactAccept | null {
  if (!isRecord(value)) return null;
  const scheme = typeof value.scheme === "string" ? value.scheme.toLowerCase() : "";
  const network = typeof value.network === "string" ? value.network : "";
  const amount = integerString(value.amount);
  const asset = typeof value.asset === "string" ? value.asset : "";
  const payTo = typeof value.payTo === "string" ? value.payTo : "";
  if (scheme !== "exact" || network !== "eip155:8453" || amount === null) return null;
  try {
    if (getAddress(asset) !== getAddress(BASE_USDC)) return null;
    getAddress(payTo);
  } catch {
    return null;
  }
  const extra = isRecord(value.extra) ? value.extra : undefined;
  if (typeof extra?.name === "string" && extra.name !== "USD Coin") return null;
  if (typeof extra?.version === "string" && extra.version !== "2") return null;
  const maxTimeoutSeconds =
    typeof value.maxTimeoutSeconds === "number" && Number.isInteger(value.maxTimeoutSeconds)
      ? value.maxTimeoutSeconds
      : undefined;
  return {
    scheme: "exact",
    network,
    amount,
    asset,
    payTo,
    ...(maxTimeoutSeconds !== undefined ? { maxTimeoutSeconds } : {}),
    ...(extra !== undefined ? { extra } : {}),
  };
}

function baseRows(doc: unknown): ExactAccept[] {
  if (!isRecord(doc) || doc.x402Version !== 2 || !Array.isArray(doc.accepts)) return [];
  const rows: ExactAccept[] = [];
  for (const item of doc.accepts) {
    const parsed = parseAccept(item);
    if (parsed !== null) rows.push(parsed);
  }
  return rows;
}

function decodeHeader(header: string | null): unknown {
  if (header === null || header.length === 0) return null;
  try {
    return JSON.parse(Buffer.from(header, "base64").toString("utf8"));
  } catch {
    try {
      return JSON.parse(header);
    } catch {
      return null;
    }
  }
}

function sameRow(left: ExactAccept, right: ExactAccept): boolean {
  return (
    left.amount === right.amount &&
    left.payTo.toLowerCase() === right.payTo.toLowerCase() &&
    left.asset.toLowerCase() === right.asset.toLowerCase()
  );
}

export function baseAccept(status: number, body: unknown, header: string | null): ExactAccept | null {
  if (status !== 402) return null;
  const fromBody = baseRows(body);
  const fromHeader = baseRows(decodeHeader(header));
  const bodyRow = fromBody[0] ?? null;
  const headerRow = fromHeader[0] ?? null;
  if (bodyRow !== null && headerRow !== null && !sameRow(bodyRow, headerRow)) return null;
  const row = bodyRow ?? headerRow;
  if (row === null) return null;
  if (fromBody.some((item) => !sameRow(item, row)) || fromHeader.some((item) => !sameRow(item, row))) return null;
  return row;
}

function termsMatch(terms: unknown, accept: ExactAccept): boolean {
  if (!isRecord(terms)) return false;
  const amount = integerString(terms.amount);
  if (amount === null || BigInt(amount) !== BigInt(accept.amount)) return false;
  if (terms.network !== accept.network) return false;
  if (typeof terms.pay_to !== "string" || terms.pay_to.toLowerCase() !== accept.payTo.toLowerCase()) return false;
  if (typeof terms.asset === "string" && terms.asset.toLowerCase() !== accept.asset.toLowerCase()) return false;
  if (typeof terms.scheme === "string" && terms.scheme.toLowerCase() !== "exact") return false;
  return true;
}

function innerQuote(body: unknown): Record<string, unknown> | null {
  if (!isRecord(body)) return null;
  if (isRecord(body.quote)) return body.quote;
  if (isRecord(body.input)) return body;
  return null;
}

function unsigned(value: unknown): UnsignedSend | null | "bad" {
  if (value === null || value === undefined) return null;
  if (!isRecord(value)) return "bad";
  if (typeof value.to !== "string" || typeof value.data !== "string" || typeof value.value !== "string") return "bad";
  if ("chainId" in value && value.chainId !== CHAIN_ID) return "bad";
  return { to: value.to, data: value.data, value: value.value, chainId: CHAIN_ID };
}

function authWindow(maxTimeoutSeconds: number | undefined): number {
  const requested = Number.isInteger(maxTimeoutSeconds) ? (maxTimeoutSeconds as number) : 120;
  return Math.min(Math.max(requested, 60), 120);
}

function resourceOf(doc: unknown): unknown {
  if (!isRecord(doc) || !isRecord(doc.resource)) return undefined;
  return doc.resource;
}

async function postTrading(
  fetchImpl: typeof fetch,
  path: "/check_approval" | "/quote" | "/swap",
  payload: unknown,
  apiKey: string,
): Promise<{ ok: true; body: unknown } | { ok: false; status: number }> {
  const response = await fetchImpl(`${TRADING_API}${path}`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-api-key": apiKey },
    body: JSON.stringify(payload),
    redirect: "error",
  });
  const body = await readJson(response);
  if (response.status < 200 || response.status >= 300) return { ok: false, status: response.status };
  return { ok: true, body };
}

async function sendOnBase(
  tx: UnsignedSend,
  key: string,
  ethUsd: string,
  gasBudgetMicros: bigint,
): Promise<SendReceipt> {
  if (tx.chainId !== CHAIN_ID) throw new Error("refusing chain");
  if (!tx.data || tx.data === "0x") throw new Error("refusing empty calldata");
  const value = asWei(tx.value);
  if (value === null) throw new Error("unexpected tx value");
  const provider = new JsonRpcProvider(BASE_RPC, CHAIN_ID, { staticNetwork: true });
  const network = await provider.getNetwork();
  if (network.chainId !== BigInt(CHAIN_ID)) throw new Error(`rpc chain ${network.chainId}`);
  const rawChain = await provider.send("eth_chainId", []);
  if (BigInt(rawChain) !== BigInt(CHAIN_ID)) throw new Error(`eth_chainId ${rawChain}`);
  const wallet = new Wallet(key, provider);
  if (getAddress(wallet.address) !== getAddress(PAYER)) throw new Error("payer address mismatch");
  const code = await provider.getCode(tx.to);
  if (code === "0x") throw new Error("refusing an EOA destination");
  const gas = await wallet.estimateGas({ to: tx.to, data: tx.data, value, chainId: CHAIN_ID });
  const fee = await provider.getFeeData();
  const maxFee = fee.maxFeePerGas ?? 0n;
  const feeMicros = weiToUsdMicrosCeil(maxFee * gas, ethUsd);
  if (feeMicros === null || feeMicros > gasBudgetMicros) throw new Error("fee cap exceeded");
  const sent = await wallet.sendTransaction({
    to: tx.to,
    data: tx.data,
    value,
    chainId: CHAIN_ID,
    gasLimit: (gas * 12n) / 10n,
  });
  const receipt = await sent.wait();
  if (receipt === null || receipt.status !== 1) throw new Error(`receipt status ${receipt?.status}`);
  const rpcReceipt = await provider.send("eth_getTransactionReceipt", [sent.hash]);
  if (rpcReceipt?.status !== "0x1") throw new Error(`rpc receipt status ${rpcReceipt?.status}`);
  const logs = Array.isArray(rpcReceipt.logs) ? (rpcReceipt.logs as TransferLog[]) : [];
  return { hash: sent.hash, status: "0x1", logs };
}

export async function runBaseMainnet(input: RunInput): Promise<{ stopped: string; sent: boolean }> {
  const env = input.env;
  const fetchImpl = input.fetchImpl ?? fetch;
  const say = (line: string) => input.stdout?.(redact(line, env));
  const record: Record<string, unknown> = {
    ran_at: new Date().toISOString(),
    seller_url: SELLER_URL,
    payer: PAYER,
    chain_id: CHAIN_ID,
    dry_run: env.DRY_RUN !== "0",
    check: null,
    quote: null,
    caps: null,
    swap_tx: null,
    payment_tx: null,
    payment_status: null,
    stopped: null,
    sent: false,
  };
  const finish = (stopped: string, sent = false) => {
    record.stopped = stopped;
    record.sent = sent;
    if (input.statePath !== undefined) writeState(input.statePath, record, env);
    say(`stopped=${stopped} sent=${sent}`);
    return { stopped, sent };
  };

  const checked = await fetchImpl(vet402CheckUrl(SELLER_URL), { method: "GET", redirect: "error" });
  const checkJson = await readJson(checked);
  if (checked.status !== 200 || !isRecord(checkJson)) return finish("verdict");
  const check = {
    as_of: checkJson.as_of ?? null,
    recommendation: checkJson.recommendation ?? null,
    reason_codes: checkJson.reason_codes ?? null,
    verified_terms: checkJson.verified_terms ?? null,
    evidence_age: checkJson.evidence_age ?? null,
  };
  record.check = check;
  say(`recommendation=${String(check.recommendation)} as_of=${JSON.stringify(check.as_of)}`);
  say(`reason_codes=${JSON.stringify(check.reason_codes)}`);
  say(`verified_terms=${JSON.stringify(check.verified_terms)}`);
  say(`evidence_age=${JSON.stringify(check.evidence_age)}`);
  if (check.recommendation !== "ALLOW") return finish("verdict");

  const first = await fetchImpl(SELLER_URL, { method: "GET", redirect: "error" });
  const firstBody = await readJson(first);
  const accept = baseAccept(first.status, firstBody, first.headers.get("PAYMENT-REQUIRED"));
  if (accept !== null && VET402_ADDRESSES.has(accept.payTo.toLowerCase())) return finish("own_payee");
  if (accept === null || !termsMatch(check.verified_terms, accept)) return finish("terms");
  say(
    `402 match=true scheme=${accept.scheme} network=${accept.network} asset=${accept.asset} amount=${accept.amount} payTo=${accept.payTo}`,
  );
  const units = BigInt(accept.amount);
  if (units > X402_UNIT_CAP) return finish("price");

  const apiKey = env.UNISWAP_API_KEY;
  if (typeof apiKey !== "string" || apiKey.length === 0) return finish("key");

  const approval = await postTrading(
    fetchImpl,
    "/check_approval",
    { walletAddress: PAYER, token: NATIVE_ETH, amount: accept.amount, chainId: CHAIN_ID },
    apiKey,
  );
  if (!approval.ok) {
    say(`trading_status=${approval.status} step=check_approval`);
    return finish("quote");
  }
  const approvalTx = unsigned(isRecord(approval.body) ? approval.body.approval : undefined);
  if (approvalTx === "bad") return finish("quote");

  const quoted = await postTrading(
    fetchImpl,
    "/quote",
    {
      type: "EXACT_OUTPUT",
      amount: accept.amount,
      tokenInChainId: CHAIN_ID,
      tokenOutChainId: CHAIN_ID,
      tokenIn: NATIVE_ETH,
      tokenOut: accept.asset,
      swapper: PAYER,
      slippageTolerance: 1,
    },
    apiKey,
  );
  if (!quoted.ok) {
    say(`trading_status=${quoted.status} step=quote`);
    return finish("quote");
  }
  const quote = innerQuote(quoted.body);
  if (quote === null) return finish("quote");

  let ethUsd = ethPriceFromQuote(quote);
  if (ethUsd === null) {
    const spot = await fetchImpl(COINBASE_ETH_USD, { method: "GET", redirect: "error" });
    ethUsd = ethUsdFromCoinbase(await readJson(spot));
  }
  const amountIn = amountInWeiOf(quote);
  const gasMicros = ethUsd === null ? null : gasMicrosOf(quote, ethUsd);
  const ethMicros = ethUsd === null || amountIn === null ? null : weiToUsdMicrosCeil(amountIn, ethUsd);
  if (ethUsd === null || amountIn === null || gasMicros === null || ethMicros === null) {
    const inputFields = isRecord(quote.input) ? Object.keys(quote.input).join(",") : "";
    say(`quote_fields=${Object.keys(quote).join(",")} quote_input_fields=${inputFields}`);
    return finish("quote");
  }
  const total = ethMicros + gasMicros;
  record.quote = {
    amount_in_wei: amountIn.toString(),
    gas_usd: formatUsdMicros(gasMicros),
    eth_usd: ethUsd,
    eth_input_usd: formatUsdMicros(ethMicros),
    total_usd: formatUsdMicros(total),
  };
  record.caps = {
    x402_units: accept.amount,
    x402_cap_units: X402_UNIT_CAP.toString(),
    total_cap_usd: "4.50",
    within: total <= SPEND_CAP_MICROS,
  };
  say(
    `quote type=EXACT_OUTPUT amount_in_wei=${amountIn.toString()} gas_usd=${formatUsdMicros(gasMicros)} eth_usd=${ethUsd} eth_input_usd=${formatUsdMicros(ethMicros)} total_usd=${formatUsdMicros(total)}`,
  );
  say(
    `caps x402_units=${accept.amount} x402_cap_units=${X402_UNIT_CAP.toString()} total_cap_usd=4.50 within=${total <= SPEND_CAP_MICROS}`,
  );
  if (total > SPEND_CAP_MICROS) return finish("total");
  if (env.DRY_RUN !== "0") return finish("dry_run");
  if (env.BASE_MAINNET_APPROVED !== APPROVED) return finish("approval");

  let key = "";
  try {
    key = (input.readPrivateKey ?? (() => readDeployerKey(env)))();
    const derived = getAddress((input.addressOfKey ?? ((raw: string) => new Wallet(raw).address))(key));
    if (derived !== getAddress(PAYER)) return finish("payer");
  } catch {
    return finish("payer");
  }
  const attempts = readAttempts(input.attemptsPath);
  if (attempts >= MAX_ATTEMPTS) return finish("attempts");
  writeAttempts(input.attemptsPath, attempts + 1);

  const swapped = await postTrading(fetchImpl, "/swap", { quote, simulateTransaction: false }, apiKey);
  if (!swapped.ok) return finish("quote");
  const swapTx = unsigned(isRecord(swapped.body) ? swapped.body.swap : undefined);
  if (swapTx === null || swapTx === "bad") return finish("quote");
  const swapValue = asWei(swapTx.value);
  const swapMicros = swapValue === null ? null : weiToUsdMicrosCeil(swapValue, ethUsd);
  if (swapValue === null || swapValue <= 0n || swapMicros === null || swapMicros + gasMicros > SPEND_CAP_MICROS) {
    return finish("total");
  }

  const gasBudget = SPEND_CAP_MICROS - swapMicros;
  const send = input.sendTransaction ?? ((tx: UnsignedSend) => sendOnBase(tx, key, ethUsd, gasBudget));
  if (approvalTx !== null) {
    const approvalValue = asWei(approvalTx.value);
    if (approvalValue === null || approvalValue !== 0n) return finish("quote");
    const approvalReceipt = await send(approvalTx);
    if (approvalReceipt.status !== "0x1") return finish("receipt", true);
  }
  const receipt = await send(swapTx);
  record.swap_tx = receipt.hash;
  say(`swap_tx=${receipt.hash} receipt_status=${receipt.status}`);
  if (receipt.status !== "0x1" || !usdcReceived(receipt.logs, PAYER, units)) return finish("receipt", true);

  const again = await fetchImpl(SELLER_URL, { method: "GET", redirect: "error" });
  const againBody = await readJson(again);
  const againAccept = baseAccept(again.status, againBody, again.headers.get("PAYMENT-REQUIRED"));
  if (againAccept === null || !termsMatch(check.verified_terms, againAccept) || !sameRow(againAccept, accept)) {
    return finish("terms", true);
  }

  const nowSec = input.nowSec?.() ?? Math.floor(Date.now() / 1000);
  const nonce = input.nonce?.() ?? `0x${randomBytes(32).toString("hex")}`;
  const authorization: AuthorizationMessage = {
    from: getAddress(PAYER),
    to: getAddress(againAccept.payTo),
    value: againAccept.amount,
    validAfter: String(nowSec - 60),
    validBefore: String(nowSec + authWindow(againAccept.maxTimeoutSeconds)),
    nonce,
  };
  const typed = transferWithAuthorizationTypedData({
    chainId: CHAIN_ID,
    verifyingContract: getAddress(againAccept.asset),
    message: authorization,
  });
  const signature = input.signTypedData
    ? await input.signTypedData(typed)
    : await new Wallet(key).signTypedData(typed.domain, typed.types, typed.message);
  const encoded = encodeV2PaymentSignature({
    resourceUrl: SELLER_URL,
    resource: resourceOf(againBody) ?? resourceOf(firstBody),
    accept: againAccept,
    authorization,
    signature,
  });
  const paid = await fetchImpl(SELLER_URL, {
    method: "GET",
    redirect: "error",
    headers: { "PAYMENT-SIGNATURE": encoded.headerValue },
  });
  const paidText = await paid.text();
  const settlement = readPaymentResponse(paid.headers);
  record.payment_status = paid.status;
  record.payment_body = paidText.slice(0, 16_000);
  record.payment_tx = settlement?.transaction ?? null;
  say(`payment_status=${paid.status} payment_tx=${settlement?.transaction ?? ""}`);
  if (paid.status !== 200) return finish("payment", true);
  return finish("paid", true);
}

async function main(): Promise<void> {
  const root = fileURLToPath(new URL("..", import.meta.url));
  const result = await runBaseMainnet({
    env: process.env,
    fetchImpl: fetch,
    // A dry run writes its own file, so it never replaces the record of the live run.
    statePath: join(root, "state", process.env.DRY_RUN === "0" ? "base_mainnet_run.json" : "base_mainnet_dry_run.json"),
    attemptsPath: join(root, "state", "base_mainnet_attempts.json"),
    stdout: (line) => {
      process.stdout.write(`${line}\n`);
    },
  });
  if (result.stopped !== "dry_run" && result.stopped !== "paid") process.exitCode = 1;
}

if (isScriptEntry(import.meta.url, process.argv[1])) {
  try {
    await main();
  } catch (error) {
    const message = error instanceof Error ? error.message : "run failed";
    process.stderr.write(`${redact(message, process.env)}\n`);
    process.exit(1);
  }
}
