import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { MAINNET_CAP_USD } from "../boot/network.ts";

const SCALE = 100_000_000n;

export const MAINNET_PAYER = "0.0.10968738";
export const DEFAULT_LEDGER_PATH = "state/mainnet_ledger.json";

const KINDS = [
  "account-b-create",
  "usdc-associate",
  "hcs-topic",
  "hcs-message",
  "third-party-check",
  "verify-now",
  "verdict-purchase",
] as const;

export type MainnetKind = (typeof KINDS)[number];

export class MainnetStopped extends Error {
  readonly reason: "cap" | "allowlist" | "count" | "amount" | "rate" | "send";

  constructor(reason: "cap" | "allowlist" | "count" | "amount" | "rate" | "send") {
    super("refusing to send");
    this.name = "MainnetStopped";
    this.reason = reason;
  }
}

export type HbarUsdRate = {
  usdPerHbar: string;
  source: string;
  at: string;
};

export type SpendRequest = {
  kind: string;
  payee: string;
  hbar: string;
  rate: HbarUsdRate;
  ledgerPath: string;
  knownPayee?: boolean;
  resolved?: ReadonlyMap<string, ResolvedSpend>;
};

export type ResolvedSpend = {
  result: string;
  actualUsd?: string;
};

export type SpendQuote = {
  kind: MainnetKind;
  payer: typeof MAINNET_PAYER;
  payee: string;
  hbar: string;
  usd: string;
  rate: HbarUsdRate;
};

type Limit = {
  count: number;
  maxUsd?: bigint;
  maxKindUsd?: bigint;
  hbar?: bigint;
};

const LIMITS: Record<MainnetKind, Limit> = {
  "account-b-create": { count: 1, maxUsd: decimal("0.05", "amount") },
  "usdc-associate": { count: 2, maxUsd: decimal("0.07", "amount") },
  "hcs-topic": { count: 1, maxUsd: decimal("0.01", "amount") },
  "hcs-message": { count: 250, maxUsd: decimal("0.0008", "amount") },
  "third-party-check": { count: 1, maxUsd: decimal("0.10", "amount") },
  "verify-now": { count: 2, maxUsd: decimal("0.05", "amount"), maxKindUsd: decimal("0.10", "amount") },
  "verdict-purchase": { count: 5, hbar: decimal("0.5", "amount") },
};

const CAP = decimal(MAINNET_CAP_USD, "cap");

export function assessSpend(input: SpendRequest): SpendQuote {
  const kind = kindOf(input.kind);
  if (input.payee.trim() === "") throw new MainnetStopped("allowlist");
  const rate = rateOf(input.rate);
  const hbar = decimal(input.hbar, "amount");
  if (hbar <= 0n) throw new MainnetStopped("amount");
  const usd = multiply(hbar, rate.units);
  const limit = LIMITS[kind];
  if (limit.hbar !== undefined && hbar !== limit.hbar) throw new MainnetStopped("amount");
  if (limit.maxUsd !== undefined && usd > limit.maxUsd) throw new MainnetStopped("amount");

  const rows = readRows(input.ledgerPath, input.resolved);
  if (kind === "verdict-purchase" && input.knownPayee !== false && !paysAccountB(rows, input.payee)) {
    throw new MainnetStopped("allowlist");
  }
  const sameKind = rows.filter((row) => row.kind === kind);
  const successes = sameKind.filter((row) => row.result === "SUCCESS");
  if (successes.length >= limit.count) throw new MainnetStopped("count");
  if (limit.maxKindUsd !== undefined) {
    const kindSpent = sameKind.reduce((sum, row) => sum + row.usd, 0n);
    if (kindSpent + usd > limit.maxKindUsd) throw new MainnetStopped("amount");
  }
  const spent = rows.reduce((sum, row) => sum + row.usd, 0n);
  if (spent + usd > CAP) throw new MainnetStopped("cap");

  return {
    kind,
    payer: MAINNET_PAYER,
    payee: input.payee,
    hbar: input.hbar,
    usd: formatDecimal(usd),
    rate: { usdPerHbar: input.rate.usdPerHbar, source: input.rate.source, at: input.rate.at },
  };
}

export function commitSpend(input: SpendRequest): SpendQuote {
  const quote = assessSpend(input);
  const rows = readRaw(input.ledgerPath);
  rows.push({
    kind: quote.kind,
    payer: quote.payer,
    payee: quote.payee,
    hbar: quote.hbar,
    usd: quote.usd,
    rate: quote.rate,
  });
  mkdirSync(dirname(input.ledgerPath), { recursive: true });
  writeFileSync(input.ledgerPath, `${JSON.stringify({ rows }, null, 2)}\n`);
  return quote;
}

export function hbarCoveringUsd(usd: string, usdPerHbar: string): string {
  const target = decimal(usd, "amount");
  const rate = decimal(usdPerHbar, "rate");
  if (target <= 0n || rate <= 0n) throw new MainnetStopped("amount");
  let hbar = (target * SCALE) / rate;
  if (hbar <= 0n) throw new MainnetStopped("amount");
  while (multiply(hbar, rate) > target) {
    hbar -= 1n;
    if (hbar <= 0n) throw new MainnetStopped("amount");
  }
  return formatDecimal(hbar);
}

export function usdExceeds(left: string, right: string): boolean {
  return decimal(left, "amount") > decimal(right, "amount");
}

export function tinybarsOf(hbar: string): string {
  return decimal(hbar, "amount").toString();
}

export function headroomTinybars(hbar: string): string {
  const tiny = decimal(hbar, "amount");
  return ((tiny * 5n + 3n) / 4n).toString();
}

export function pricedTinybars(tinybars: bigint, usdPerHbar: string): { hbar: string; usd: string } | null {
  if (tinybars <= 0n) return null;
  const rate = decimal(usdPerHbar, "rate");
  if (rate <= 0n) throw new MainnetStopped("rate");
  return { hbar: formatDecimal(tinybars), usd: formatDecimal(multiply(tinybars, rate)) };
}

export function budgetPosition(
  ledgerPath: string,
  resolved?: ReadonlyMap<string, ResolvedSpend>,
): { spent: string; remaining: string } {
  const spent = readRows(ledgerPath, resolved).reduce((sum, row) => sum + row.usd, 0n);
  return { spent: formatDecimal(spent), remaining: formatDecimal(CAP - spent) };
}

export function usdFromTinycents(tinycents: bigint): string | null {
  if (tinycents <= 0n) return null;
  const scaled = tinycents / 100n;
  if (scaled <= 0n) return null;
  return formatDecimal(scaled);
}

export function usdFromEquivalents(centEquivalent: bigint, hbarEquivalent: bigint): string {
  if (centEquivalent <= 0n || hbarEquivalent <= 0n) throw new MainnetStopped("rate");
  const scaled = (centEquivalent * 1_000_000n) / hbarEquivalent;
  if (scaled <= 0n) throw new MainnetStopped("rate");
  return formatDecimal(scaled);
}

export type SentRow = {
  kind: MainnetKind;
  payer: string;
  payee: string;
  hbar: string;
  usd: string;
  rate: HbarUsdRate;
  transactionId: string;
  mirrorResult: string;
  actualHbar?: string;
  actualUsd?: string;
  topicId?: string;
};

export function appendSentRow(ledgerPath: string, row: SentRow): void {
  const rows = readRaw(ledgerPath);
  const saved: RawRow = {
    kind: row.kind,
    payer: row.payer,
    payee: row.payee,
    hbar: row.hbar,
    usd: row.usd,
    rate: row.rate,
    transactionId: row.transactionId,
    mirror: { result: row.mirrorResult },
  };
  if (row.mirrorResult !== "UNAVAILABLE") saved.result = row.mirrorResult;
  if (row.actualHbar !== undefined) saved.actualHbar = row.actualHbar;
  if (row.actualUsd !== undefined) saved.actualUsd = row.actualUsd;
  if (row.topicId !== undefined) saved.topicId = row.topicId;
  rows.push(saved);
  mkdirSync(dirname(ledgerPath), { recursive: true });
  writeFileSync(ledgerPath, `${JSON.stringify({ rows }, null, 2)}\n`);
}

function kindOf(kind: string): MainnetKind {
  if ((KINDS as readonly string[]).includes(kind)) return kind as MainnetKind;
  throw new MainnetStopped("allowlist");
}

function rateOf(rate: HbarUsdRate): { units: bigint } {
  if (typeof rate.source !== "string" || rate.source.trim() === "") throw new MainnetStopped("rate");
  if (typeof rate.at !== "string" || rate.at.trim() === "") throw new MainnetStopped("rate");
  const units = decimal(rate.usdPerHbar, "rate");
  if (units <= 0n) throw new MainnetStopped("rate");
  return { units };
}

function paysAccountB(rows: Array<{ kind: string; payee: string }>, payee: string): boolean {
  const created = rows.filter((row) => row.kind === "account-b-create");
  return created.length === 1 && created[0].payee === payee;
}

type RawRow = Record<string, unknown>;

function readRaw(path: string): RawRow[] {
  let text: string;
  try {
    text = readFileSync(path, "utf8");
  } catch (error) {
    if (isEnoent(error)) return [];
    throw new MainnetStopped("cap");
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new MainnetStopped("cap");
  }
  if (!parsed || typeof parsed !== "object" || !("rows" in parsed) || !Array.isArray((parsed as { rows?: unknown }).rows)) {
    throw new MainnetStopped("cap");
  }
  return (parsed as { rows: RawRow[] }).rows;
}

function readRows(
  path: string,
  resolved?: ReadonlyMap<string, ResolvedSpend>,
): Array<{ kind: string; payee: string; usd: bigint; result: string }> {
  return readRaw(path).map((row) => {
    if (typeof row.kind !== "string" || typeof row.payee !== "string" || typeof row.usd !== "string") {
      throw new MainnetStopped("cap");
    }
    const transactionId = typeof row.transactionId === "string" ? row.transactionId : "";
    let result = typeof row.result === "string" ? row.result : "";
    const overlay = result === "" && transactionId !== "" ? resolved?.get(transactionId) : undefined;
    if (result === "" && overlay !== undefined && overlay.result !== "") result = overlay.result;
    const fileActual = typeof row.actualUsd === "string" ? row.actualUsd : undefined;
    const usdText = fileActual ?? overlay?.actualUsd ?? row.usd;
    return { kind: row.kind, payee: row.payee, usd: decimal(usdText, "cap"), result };
  });
}

function decimal(value: string, reason: "cap" | "amount" | "rate"): bigint {
  if (typeof value !== "string" || !/^\d+(\.\d{1,8})?$/.test(value)) throw new MainnetStopped(reason);
  const [whole, frac = ""] = value.split(".");
  const padded = `${frac}00000000`.slice(0, 8);
  return BigInt(whole) * SCALE + BigInt(padded);
}

function formatDecimal(value: bigint): string {
  const negative = value < 0n;
  const abs = negative ? -value : value;
  const whole = abs / SCALE;
  const frac = (abs % SCALE).toString().padStart(8, "0");
  return `${negative ? "-" : ""}${whole.toString()}.${frac}`;
}

function multiply(hbar: bigint, rate: bigint): bigint {
  return (hbar * rate + SCALE - 1n) / SCALE;
}

function isEnoent(error: unknown): boolean {
  return Boolean(error) && typeof error === "object" && "code" in error && (error as { code?: unknown }).code === "ENOENT";
}
