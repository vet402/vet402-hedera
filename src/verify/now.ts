import { createHash, randomUUID } from "node:crypto";
import { gate } from "../boot/network.ts";
import type { AuditMessage } from "../hcs/topic.ts";
import {
  ACCOUNTS,
  readMirrorAccount,
  testnetKeyFilesExist,
  type MirrorAccount,
} from "../live/testnet.ts";
import { readStatusFile, upsertSeq, writeStatusFile } from "../live/status.ts";

const DAY_MS = 24 * 60 * 60 * 1000;
const PENDING_MS = 25_000;
const DAILY_TRIALS = 30;
const DAILY_CENTS = 30;
const CALLER_PRICE_HBAR = "0.001";
const RULES_VERSION = "v1";

const CEILING_CENTS: Partial<Record<PaymentNetwork, number>> = {
  "hedera-testnet": 5,
  "hedera-mainnet": 5,
  "base-sepolia": 1,
};

const FAILED_DELIVERY: Delivery = {
  delivered: false,
  promiseOk: false,
  latencyMs: 0,
  responseSha256: "0".repeat(64),
};

export type PaymentNetwork = "hedera-testnet" | "hedera-mainnet" | "base-sepolia" | "other";

export type SellerOffer =
  | { http: 429 }
  | { http: 200 | 402 | 404; x402: false }
  | { http: 402; x402: true; network: PaymentNetwork; priceUsd: string };

export type Delivery = {
  delivered: boolean;
  promiseOk: boolean;
  latencyMs: number;
  responseSha256: string;
};

export type TrialNote = {
  host: string;
  at: string;
  priceUsd: string;
};

export type CallerPayment =
  | { settled: false }
  | { settled: true; nonce: string; amountHbar: string; asset: string };

export type VerifyNowRequest = {
  url: string;
  payment?: CallerPayment | null;
};

export type VerifyNowIo = {
  env: { HEDERA_NETWORK?: string };
  now: () => Date;
  stopwatch: () => number;
  sleep: (ms: number) => Promise<void>;
  listed: (host: string) => boolean;
  readOffer: (url: string) => Promise<SellerOffer>;
  trials: () => TrialNote[];
  noteTrial: (note: TrialNote) => void;
  runTrial: (url: string) => Promise<Delivery>;
  writeHcs: (message: AuditMessage) => void | Promise<void>;
  signAgent: () => void;
  save: (id: string, value: VerifyNowResult) => void;
  load: (id: string) => VerifyNowResult | null;
  keep: (task: Promise<void>) => void;
};

export type LiveVerifyIo = {
  env: { HEDERA_NETWORK?: string };
  statusText: () => string;
  saveStatus: (text: string) => void;
  filesExist: () => { A: boolean; B: boolean };
  mirrorAccount: (accountId: string) => Promise<MirrorAccount>;
  runTrial: (url: string) => Promise<Delivery>;
};

type RefusalCode =
  | "invalid_url"
  | "not_in_ledger"
  | "not_x402"
  | "unsupported_network"
  | "price_above_ceiling"
  | "budget_exhausted";

type Refusal = {
  status: 400 | 422 | 503;
  code: RefusalCode;
  paid: false;
  verdict?: "UNPROVEN";
  agentSignatures?: 0;
  hcs?: AuditMessage[];
};

type PricedOffer = { http: 402; x402: true; network: PaymentNetwork; priceUsd: string };

type SettledTrial = {
  id: string;
  verdict: "ALLOW" | "BLOCK";
  provisional?: true;
  expiresAt?: string;
  agentSignatures: 0;
  nonce: string | null;
  hcs: AuditMessage[];
};

export type VerifyNowResult =
  | { status: 400; code: "invalid_url"; paid: false }
  | { status: 422; code: "not_in_ledger" | "not_x402" | "unsupported_network" | "price_above_ceiling"; paid: false }
  | {
      status: 503;
      code: "budget_exhausted";
      verdict: "UNPROVEN";
      paid: false;
      agentSignatures: 0;
      hcs: AuditMessage[];
    }
  | { status: 429; paid: false }
  | { status: 402; body: { priceHbar: "0.001"; asset: "HBAR" }; paid: false }
  | { status: 200; verdict: "UNPROVEN"; paid: false; agentSignatures: 0; hcs: AuditMessage[] }
  | { pending: true; id: string }
  | SettledTrial;

export function readVerifyNow(id: string, io: VerifyNowIo): VerifyNowResult | null {
  return io.load(id);
}

export async function verifyNow(request: VerifyNowRequest, io: VerifyNowIo): Promise<VerifyNowResult> {
  gate(io.env);
  const issuedAt = io.now();
  const seller = parseSeller(request.url);
  if (seller === null) return { status: 400, code: "invalid_url", paid: false };
  if (callerUnpaid(request.payment)) {
    return { status: 402, body: { priceHbar: CALLER_PRICE_HBAR, asset: "HBAR" }, paid: false };
  }

  const host = seller.hostname.toLowerCase();
  if (!io.listed(host)) return { status: 422, code: "not_in_ledger", paid: false };

  const offer = await io.readOffer(request.url);
  if (offer.http === 429) return { status: 429, paid: false };
  if (!isPriced(offer)) return { status: 422, code: "not_x402", paid: false };

  const cents = usdCents(offer.priceUsd);
  const ceiling = CEILING_CENTS[offer.network];
  if (cents === null || (ceiling !== undefined && cents > ceiling)) {
    return { status: 422, code: "price_above_ceiling", paid: false };
  }
  if (offer.network !== "hedera-testnet") return { status: 422, code: "unsupported_network", paid: false };

  const recent = io.trials().filter((note) => insideWindow(note.at, issuedAt));
  if (recent.length >= DAILY_TRIALS) return budgetReached(io, "daily-count");
  const spent = recent.reduce((sum, note) => sum + (usdCents(note.priceUsd) ?? 0), 0);
  if (spent + cents > DAILY_CENTS) return budgetReached(io, "daily-usd");
  if (recent.some((note) => note.host === host)) return hostReached(io);

  io.noteTrial({ host, at: issuedAt.toISOString(), priceUsd: offer.priceUsd });
  const id = randomUUID();
  const nonce = request.payment != null && request.payment.settled === true ? request.payment.nonce : null;
  const trial = io.runTrial(request.url).then(
    (delivery) => delivery,
    () => FAILED_DELIVERY,
  );
  let delivery: Delivery | undefined;
  const tracked = trial.then((value) => {
    delivery = value;
  });
  const started = io.stopwatch();

  while (delivery === undefined) {
    const waited = io.stopwatch() - started;
    if (waited >= PENDING_MS) {
      const pending = { pending: true as const, id };
      io.save(id, pending);
      io.keep(
        (async () => {
          await publish(io, settle(id, request.url, nonce, issuedAt, await trial));
        })(),
      );
      return pending;
    }
    await Promise.race([tracked, io.sleep(PENDING_MS - waited)]);
  }

  return await publish(io, settle(id, request.url, nonce, issuedAt, delivery));
}

export async function runVerifyNow(io: LiveVerifyIo = realLiveIo()): Promise<{ waiting: true }> {
  gate(io.env);
  const files = io.filesExist();
  if (!files.A || !files.B) return markWaiting(io);

  try {
    const accountA = await io.mirrorAccount(ACCOUNTS.A);
    const accountB = await io.mirrorAccount(ACCOUNTS.B);
    if (!payable(accountA) || !payable(accountB)) return markWaiting(io);
  } catch {
    return markWaiting(io);
  }

  return markWaiting(io);
}

function realLiveIo(): LiveVerifyIo {
  return {
    env: process.env,
    statusText: readStatusFile,
    saveStatus: writeStatusFile,
    filesExist: testnetKeyFilesExist,
    mirrorAccount: readMirrorAccount,
    runTrial: async () => {
      throw new Error("trial sent");
    },
  };
}

function budgetReached(io: VerifyNowIo, cap: "daily-count" | "daily-usd"): Refusal {
  const message: AuditMessage = { kind: "budget_reached", cap };
  io.writeHcs(message);
  return {
    status: 503,
    code: "budget_exhausted",
    verdict: "UNPROVEN",
    paid: false,
    agentSignatures: 0,
    hcs: [message],
  };
}

function hostReached(io: VerifyNowIo): VerifyNowResult {
  const message: AuditMessage = { kind: "budget_reached", cap: "host-24h" };
  io.writeHcs(message);
  return {
    status: 200,
    verdict: "UNPROVEN",
    paid: false,
    agentSignatures: 0,
    hcs: [message],
  };
}

function settle(
  id: string,
  url: string,
  nonce: string | null,
  issuedAt: Date,
  delivery: Delivery,
): SettledTrial {
  const purchase: AuditMessage = {
    kind: "purchase",
    delivered: delivery.delivered,
    promise_ok: delivery.promiseOk,
    latency_ms: delivery.latencyMs,
    response_sha256: delivery.responseSha256,
    paid_by: "vet402",
    rules_version: RULES_VERSION,
    third_party: createHash("sha256").update(url, "utf8").digest("hex"),
  };
  if (!delivery.delivered) {
    return { id, verdict: "BLOCK", agentSignatures: 0, nonce, hcs: [purchase] };
  }
  return {
    id,
    verdict: "ALLOW",
    provisional: true,
    expiresAt: new Date(issuedAt.getTime() + DAY_MS).toISOString(),
    agentSignatures: 0,
    nonce,
    hcs: [purchase, { kind: "verdict", from: "UNPROVEN", to: "ALLOW" }],
  };
}

async function publish(io: VerifyNowIo, view: SettledTrial): Promise<SettledTrial> {
  for (const message of view.hcs) await io.writeHcs(message);
  io.save(view.id, view);
  return view;
}

function parseSeller(raw: string): URL | null {
  if (raw.length === 0) return null;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return null;
  if (url.username !== "" || url.password !== "") return null;
  if (url.hostname === "") return null;
  return url;
}

function callerUnpaid(payment: VerifyNowRequest["payment"]): boolean {
  if (payment == null) return false;
  if (payment.settled !== true) return true;
  return payment.nonce.trim() === "" || payment.amountHbar !== CALLER_PRICE_HBAR || payment.asset !== "HBAR";
}

function isPriced(offer: SellerOffer): offer is PricedOffer {
  return "x402" in offer && offer.x402 === true;
}

function usdCents(value: string): number | null {
  const match = /^(\d+)\.(\d{2})$/.exec(value);
  if (match === null) return null;
  return Number(match[1]) * 100 + Number(match[2]);
}

function insideWindow(at: string, now: Date): boolean {
  const time = Date.parse(at);
  const end = now.getTime();
  return time > end - DAY_MS && time <= end;
}

function payable(account: MirrorAccount): boolean {
  return account.found && account.balance !== null && account.balance > 0n;
}

function markWaiting(io: LiveVerifyIo): { waiting: true } {
  io.saveStatus(upsertSeq(io.statusText(), 10, "seq 10 waiting"));
  return { waiting: true };
}
