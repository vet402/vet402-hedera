import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { PrivateKey } from "@hiero-ledger/sdk";
import { gate, type BootEnv } from "../boot/network.ts";
import {
  appendSentRow,
  assessSpend,
  budgetPosition,
  hbarCoveringUsd,
  headroomTinybars,
  MAINNET_PAYER,
  MainnetStopped,
  pricedTinybars,
  usdExceeds,
  usdFromEquivalents,
  type HbarUsdRate,
  type ResolvedSpend,
  type SpendQuote,
} from "./budget.ts";
import { MAINNET_TOPIC_MEMO, USDC_TOKEN_ID, type MainnetSdk, type SdkCall } from "./tx.ts";

export const OPERATOR_KINDS = ["create_b", "associate_usdc", "hcs_topic", "hcs_message", "verdict_buy"] as const;
export type OperatorKind = (typeof OPERATOR_KINDS)[number];

const BUDGET_KIND = {
  create_b: "account-b-create",
  associate_usdc: "usdc-associate",
  hcs_topic: "hcs-topic",
  hcs_message: "hcs-message",
  verdict_buy: "verdict-purchase",
} as const;

const CEILING_USD = {
  create_b: "0.05",
  associate_usdc: "0.07",
  hcs_topic: "0.01",
  hcs_message: "0.0008",
  verdict_buy: "0.027",
} as const;

export type FetchText = (url: string) => Promise<{ ok: boolean; status: number; body: string }>;

export type OperatorIo = {
  env: BootEnv;
  ledgerPath: string;
  stdout: (chunk: string) => void;
  stderr: (chunk: string) => void;
  fetchText?: FetchText;
  sdk?: MainnetSdk;
  keyFile?: (which: "A" | "B") => string;
  now?: () => string;
};

export async function runOperatorPath(argv: string[], io: OperatorIo): Promise<void> {
  const sending = argv.includes("--send");
  if (argv.includes("--dry") === sending) throw new MainnetStopped("send");
  const kind = flag(argv, "--kind");
  if (!isOperatorKind(kind)) throw new MainnetStopped("allowlist");
  if (gate(io.env) !== "mainnet") throw new MainnetStopped("allowlist");

  if (kind === "create_b" && sending && existsSync(keyPath(io, "B"))) throw new MainnetStopped("count");

  const account = flag(argv, "--account");
  const text = flag(argv, "--text");
  if (kind === "associate_usdc" && account !== "A" && account !== "B") throw new MainnetStopped("allowlist");
  if (kind === "hcs_message") {
    if (text === undefined || Buffer.byteLength(text) === 0 || Buffer.byteLength(text) > 1024) {
      throw new MainnetStopped("amount");
    }
  }

  const rateUrl = parseRateUrl(flag(argv, "--rate-url"));
  if (!io.fetchText) throw new MainnetStopped("rate");
  const rate = await loadRate(io.fetchText, rateUrl);
  if (kind === "associate_usdc") await assertUsdc(io.fetchText, rateUrl);

  const rows = readLedger(io.ledgerPath);
  const resolved = await resolveOpenRows(io.fetchText, rateUrl, rows);
  const accountB = payeeOf(rows, "account-b-create");
  const topicId = topicOf(rows);
  if (sending && kind === "associate_usdc" && account === "B" && accountB === undefined) {
    throw new MainnetStopped("allowlist");
  }
  if (sending && kind === "hcs_message" && topicId === undefined) throw new MainnetStopped("allowlist");

  const assessedPayee = payeeForAssess(kind, account, accountB, topicId);
  let quote = assessSpend({
    kind: BUDGET_KIND[kind],
    payee: assessedPayee,
    hbar: kind === "verdict_buy" ? "0.50000000" : hbarCoveringUsd(CEILING_USD[kind], rate.usdPerHbar),
    rate,
    ledgerPath: io.ledgerPath,
    knownPayee: kind === "verdict_buy" ? accountB !== undefined : undefined,
    resolved,
  });
  if (sending && kind === "verdict_buy" && accountB === undefined) throw new MainnetStopped("allowlist");

  const label = payeeLabel(kind, account, accountB, topicId);
  if (!sending) {
    io.stdout(render(kind, label, quote, text, budgetPosition(io.ledgerPath, resolved)));
    return;
  }

  if (!io.sdk) throw new MainnetStopped("send");
  const pending = kind === "create_b" ? PrivateKey.generateECDSA() : undefined;
  let feeHbar = kind === "verdict_buy" ? hbarCoveringUsd(CEILING_USD.verdict_buy, rate.usdPerHbar) : quote.hbar;
  const detail = {
    account,
    accountB,
    topicId,
    text,
    publicKeyHex: pending?.publicKey.toStringRaw(),
  };
  let call = sdkCall(kind, feeHbar, detail);

  let estimated: string | null = null;
  try {
    estimated = await io.sdk.estimateUsd(call);
  } catch {
    estimated = null;
  }
  if (estimated !== null && usableUsd(estimated)) {
    if (kind === "verdict_buy") {
      if (usdExceeds(estimated, CEILING_USD.verdict_buy)) throw new MainnetStopped("amount");
      feeHbar = hbarCoveringUsd(estimated, rate.usdPerHbar);
    } else {
      quote = assessSpend({
        kind: BUDGET_KIND[kind],
        payee: assessedPayee,
        hbar: hbarCoveringUsd(estimated, rate.usdPerHbar),
        rate,
        ledgerPath: io.ledgerPath,
        resolved,
      });
      feeHbar = quote.hbar;
    }
    call = sdkCall(kind, feeHbar, detail);
  }

  if (!existsSync(keyPath(io, "A"))) throw new MainnetStopped("send");
  if (kind === "associate_usdc" && account === "B" && !existsSync(keyPath(io, "B"))) throw new MainnetStopped("send");
  if (pending) saveKey(keyPath(io, "B"), pending);

  let result;
  try {
    result = await io.sdk.execute(call);
  } catch (error) {
    if (error instanceof MainnetStopped) throw error;
    throw new MainnetStopped("send");
  }

  const settled = settledPayee(kind, result, account, accountB, topicId);
  const settlement = await mirrorSettlement(io.fetchText, rateUrl, result.transactionId);
  const priced =
    settlement.result !== "UNAVAILABLE" && settlement.chargedTinybars !== null
      ? pricedTinybars(settlement.chargedTinybars, quote.rate.usdPerHbar)
      : null;
  appendSentRow(io.ledgerPath, {
    kind: quote.kind,
    payer: quote.payer,
    payee: settled,
    hbar: quote.hbar,
    usd: quote.usd,
    rate: quote.rate,
    transactionId: result.transactionId,
    mirrorResult: settlement.result,
    actualHbar: priced?.hbar,
    actualUsd: priced?.usd,
    topicId: quote.kind === "hcs-topic" ? result.topicId : undefined,
  });
  const position = budgetPosition(io.ledgerPath, resolved);
  io.stdout(`${render(kind, settled, quote, text, position)}transaction: ${result.transactionId}\nmirror: ${settlement.result}\n`);
}

function isOperatorKind(kind: string | undefined): kind is OperatorKind {
  return kind !== undefined && (OPERATOR_KINDS as readonly string[]).includes(kind);
}

function payeeForAssess(
  kind: OperatorKind,
  account: string | undefined,
  accountB: string | undefined,
  topicId: string | undefined,
): string {
  if (kind === "associate_usdc") return account === "B" ? (accountB ?? "account B") : MAINNET_PAYER;
  if (kind === "hcs_message") return topicId ?? "ledger topic";
  if (kind === "verdict_buy") return accountB ?? "account B";
  if (kind === "hcs_topic") return "new topic";
  return "new account B";
}

function payeeLabel(
  kind: OperatorKind,
  account: string | undefined,
  accountB: string | undefined,
  topicId: string | undefined,
): string {
  if (kind === "create_b") return "new account B";
  if (kind === "hcs_topic") return "new topic";
  return payeeForAssess(kind, account, accountB, topicId);
}

function sdkCall(
  kind: OperatorKind,
  hbar: string,
  detail: {
    account: string | undefined;
    accountB: string | undefined;
    topicId: string | undefined;
    text: string | undefined;
    publicKeyHex: string | undefined;
  },
): SdkCall {
  const maxFeeTinybars = headroomTinybars(hbar);
  if (kind === "create_b") {
    if (detail.publicKeyHex === undefined) throw new MainnetStopped("send");
    return { kind, publicKeyHex: detail.publicKeyHex, maxFeeTinybars };
  }
  if (kind === "associate_usdc") {
    const accountId = detail.account === "B" ? detail.accountB : MAINNET_PAYER;
    if (accountId === undefined) throw new MainnetStopped("allowlist");
    return { kind, accountId, signer: detail.account === "B" ? "B" : undefined, maxFeeTinybars };
  }
  if (kind === "hcs_topic") return { kind, maxFeeTinybars };
  if (kind === "hcs_message") {
    if (detail.topicId === undefined || detail.text === undefined) throw new MainnetStopped("allowlist");
    return { kind, topicId: detail.topicId, text: detail.text, maxFeeTinybars };
  }
  if (detail.accountB === undefined) throw new MainnetStopped("allowlist");
  return { kind: "verdict_buy", toAccount: detail.accountB, maxFeeTinybars };
}

function settledPayee(
  kind: OperatorKind,
  result: { accountId?: string; topicId?: string },
  account: string | undefined,
  accountB: string | undefined,
  topicId: string | undefined,
): string {
  if (kind === "create_b") {
    if (result.accountId === undefined) throw new MainnetStopped("send");
    return result.accountId;
  }
  if (kind === "hcs_topic") {
    if (result.topicId === undefined) throw new MainnetStopped("send");
    return result.topicId;
  }
  if (kind === "associate_usdc") return account === "B" ? (accountB as string) : MAINNET_PAYER;
  if (kind === "hcs_message") return topicId as string;
  return accountB as string;
}

function render(
  kind: OperatorKind,
  payee: string,
  quote: SpendQuote,
  text: string | undefined,
  position: { spent: string; remaining: string },
): string {
  const lines = [
    "network: mainnet",
    `kind: ${kind}`,
    `payee: ${payee}`,
    `amount: ${quote.hbar} HBAR (${quote.usd} USD)`,
    `spent: ${position.spent} USD`,
    `remaining: ${position.remaining} USD`,
    `rate: ${quote.rate.usdPerHbar} USD/HBAR`,
    `source: ${quote.rate.source}`,
    `at: ${quote.rate.at}`,
  ];
  if (kind === "create_b") lines.push("initial: 0 HBAR");
  if (kind === "associate_usdc") {
    lines.push(`token: ${USDC_TOKEN_ID}`, "symbol: USDC", `account: ${payee === MAINNET_PAYER ? "A" : "B"}`);
  }
  if (kind === "hcs_topic") {
    lines.push(`memo: ${MAINNET_TOPIC_MEMO}`, "submit key: account A", "admin key: none");
  }
  if (kind === "hcs_message") lines.push(`bytes: ${Buffer.byteLength(text ?? "")}`);
  return `${lines.join("\n")}\n`;
}

function saveKey(path: string, key: PrivateKey): void {
  if (existsSync(path)) throw new MainnetStopped("count");
  const body = `${JSON.stringify({ data: [{ private_key: key.toStringRaw() }] }, null, 2)}\n`;
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  writeFileSync(path, body, { mode: 0o600, flag: "wx" });
  chmodSync(path, 0o600);
}

function keyPath(io: OperatorIo, which: "A" | "B"): string {
  if (!io.keyFile) throw new MainnetStopped("send");
  return io.keyFile(which);
}

async function loadRate(fetchText: FetchText, url: URL): Promise<HbarUsdRate> {
  const response = await fetchText(url.href);
  if (!response.ok) throw new MainnetStopped("rate");
  let parsed: unknown;
  try {
    parsed = JSON.parse(response.body);
  } catch {
    throw new MainnetStopped("rate");
  }
  if (!parsed || typeof parsed !== "object") throw new MainnetStopped("rate");
  const current = (parsed as { current_rate?: unknown }).current_rate;
  if (!current || typeof current !== "object") throw new MainnetStopped("rate");
  const cent = (current as { cent_equivalent?: unknown }).cent_equivalent;
  const hbar = (current as { hbar_equivalent?: unknown }).hbar_equivalent;
  if (typeof cent !== "number" || typeof hbar !== "number" || !Number.isSafeInteger(cent) || !Number.isSafeInteger(hbar)) {
    throw new MainnetStopped("rate");
  }
  return {
    usdPerHbar: usdFromEquivalents(BigInt(cent), BigInt(hbar)),
    source: url.href,
    at: exchangeTime((parsed as { timestamp?: unknown }).timestamp),
  };
}

async function assertUsdc(fetchText: FetchText, rateUrl: URL): Promise<void> {
  const response = await fetchText(`${rateUrl.origin}/api/v1/tokens/${USDC_TOKEN_ID}`);
  if (!response.ok) throw new MainnetStopped("allowlist");
  let parsed: unknown;
  try {
    parsed = JSON.parse(response.body);
  } catch {
    throw new MainnetStopped("allowlist");
  }
  const symbol = parsed && typeof parsed === "object" ? (parsed as { symbol?: unknown }).symbol : undefined;
  if (symbol !== "USDC") throw new MainnetStopped("allowlist");
}

async function resolveOpenRows(
  fetchText: FetchText,
  rateUrl: URL,
  rows: Array<Record<string, unknown>>,
): Promise<Map<string, ResolvedSpend>> {
  const resolved = new Map<string, ResolvedSpend>();
  for (const row of rows) {
    if (typeof row.result === "string" && row.result !== "") continue;
    if (typeof row.transactionId !== "string" || row.transactionId === "") continue;
    const settlement = await mirrorSettlement(fetchText, rateUrl, row.transactionId);
    if (settlement.result === "UNAVAILABLE") throw new MainnetStopped("cap");
    const priced = settlement.chargedTinybars === null ? null : pricedTinybars(settlement.chargedTinybars, rowRate(row));
    const entry: ResolvedSpend = { result: settlement.result };
    if (priced !== null) entry.actualUsd = priced.usd;
    resolved.set(row.transactionId, entry);
  }
  return resolved;
}

function rowRate(row: Record<string, unknown>): string {
  const rate = row.rate;
  if (!rate || typeof rate !== "object") throw new MainnetStopped("cap");
  const usdPerHbar = (rate as { usdPerHbar?: unknown }).usdPerHbar;
  if (typeof usdPerHbar !== "string") throw new MainnetStopped("cap");
  return usdPerHbar;
}

async function mirrorSettlement(
  fetchText: FetchText,
  rateUrl: URL,
  transactionId: string,
): Promise<{ result: string; chargedTinybars: bigint | null }> {
  const endpoint = `${rateUrl.origin}/api/v1/transactions/${mirrorTransactionId(transactionId)}`;
  for (let attempt = 0; attempt < 8; attempt += 1) {
    try {
      const response = await fetchText(endpoint);
      if (response.ok) {
        const parsed = JSON.parse(response.body) as {
          transactions?: Array<{ result?: unknown; charged_tx_fee?: unknown }>;
        };
        const tx = parsed.transactions?.[0];
        const result = tx?.result;
        if (typeof result === "string" && result !== "") {
          return { result, chargedTinybars: chargedTinybars(tx?.charged_tx_fee) };
        }
      }
    } catch (error) {
      if (error instanceof MainnetStopped) throw error;
    }
    if (attempt < 7) await new Promise((resolve) => setTimeout(resolve, 500));
  }
  return { result: "UNAVAILABLE", chargedTinybars: null };
}

function chargedTinybars(value: unknown): bigint | null {
  if (typeof value === "number" && Number.isSafeInteger(value) && value > 0) return BigInt(value);
  if (typeof value === "string" && /^\d+$/.test(value)) {
    const parsed = BigInt(value);
    return parsed > 0n ? parsed : null;
  }
  return null;
}

function mirrorTransactionId(transactionId: string): string {
  const at = transactionId.indexOf("@");
  const dot = transactionId.indexOf(".", at + 1);
  if (at < 0 || dot < 0) throw new MainnetStopped("send");
  const account = transactionId.slice(0, at);
  const seconds = transactionId.slice(at + 1, dot);
  const nanos = transactionId.slice(dot + 1).padStart(9, "0");
  if (account === "" || !/^\d+$/.test(seconds) || !/^\d+$/.test(nanos)) throw new MainnetStopped("send");
  return `${account}-${seconds}-${nanos}`;
}

function exchangeTime(timestamp: unknown): string {
  const text = typeof timestamp === "number" && Number.isFinite(timestamp) ? String(Math.trunc(timestamp)) : timestamp;
  if (typeof text !== "string") throw new MainnetStopped("rate");
  const seconds = text.split(".")[0];
  if (!/^\d+$/.test(seconds)) throw new MainnetStopped("rate");
  const ms = Number(seconds) * 1000;
  if (!Number.isSafeInteger(ms)) throw new MainnetStopped("rate");
  return new Date(ms).toISOString();
}

function parseRateUrl(value: string | undefined): URL {
  if (value === undefined) throw new MainnetStopped("rate");
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new MainnetStopped("rate");
  }
  if (url.protocol !== "https:" || url.pathname !== "/api/v1/network/exchangerate" || url.username !== "" || url.password !== "") {
    throw new MainnetStopped("rate");
  }
  return url;
}

function usableUsd(value: string): boolean {
  return /^\d+(\.\d{1,8})?$/.test(value) && !/^0+(\.0+)?$/.test(value);
}

function readLedger(path: string): Array<Record<string, unknown>> {
  let text: string;
  try {
    text = readFileSync(path, "utf8");
  } catch (error) {
    if (isEnoent(error)) return [];
    throw new MainnetStopped("cap");
  }
  try {
    const parsed = JSON.parse(text) as { rows?: unknown };
    if (!parsed || typeof parsed !== "object" || !Array.isArray(parsed.rows)) throw new MainnetStopped("cap");
    return parsed.rows.filter((row): row is Record<string, unknown> => Boolean(row) && typeof row === "object");
  } catch (error) {
    if (error instanceof MainnetStopped) throw error;
    throw new MainnetStopped("cap");
  }
}

function payeeOf(rows: Array<Record<string, unknown>>, kind: string): string | undefined {
  const found = rows.filter((row) => row.kind === kind && typeof row.payee === "string");
  if (found.length !== 1) return undefined;
  return found[0].payee as string;
}

function topicOf(rows: Array<Record<string, unknown>>): string | undefined {
  const found = rows.filter((row) => row.kind === "hcs-topic");
  if (found.length !== 1) return undefined;
  const row = found[0];
  if (typeof row.topicId === "string" && row.topicId !== "") return row.topicId;
  if (typeof row.payee === "string" && row.payee !== "" && row.payee !== "new topic") return row.payee;
  return undefined;
}

function flag(argv: string[], name: string): string | undefined {
  const index = argv.indexOf(name);
  if (index < 0) return undefined;
  const value = argv[index + 1];
  if (value === undefined || value.startsWith("--")) return undefined;
  return value;
}

function isEnoent(error: unknown): boolean {
  return Boolean(error) && typeof error === "object" && "code" in error && (error as { code?: unknown }).code === "ENOENT";
}
