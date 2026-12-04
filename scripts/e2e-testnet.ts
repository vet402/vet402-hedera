import { createECDH, createHash } from "node:crypto";
import { chmodSync, existsSync, statSync, writeFileSync } from "node:fs";
import { createServer, type ServerResponse } from "node:http";
import { homedir } from "node:os";
import { join } from "node:path";
import { AccountCreateTransaction, AccountId, Client, Hbar, PrivateKey, TopicMessageSubmitTransaction, TransferTransaction } from "@hiero-ledger/sdk";
import { gate } from "../src/boot/network.ts";
import { auditRowsMatch, runMirrorVerify, type MirrorMessage } from "../src/hcs/verify.ts";
import { fixtureMessages, type AuditMessage } from "../src/hcs/topic.ts";
import { ACCOUNT_MIRROR } from "../src/live/mirror.ts";
import { addSpend, readStatusFile, withinSpendCap, writeStatusFile } from "../src/live/status.ts";
import {
  ACCOUNTS,
  loadKeyFile,
  loadTestnetPrivateKey,
  mirrorEvmAddress,
  payerDebit,
} from "../src/live/testnet.ts";
import { VetDeliveryPolicy } from "../src/policy/VetDeliveryPolicy.ts";
import { decideSpend } from "../src/spend/spend.ts";
import { verifyNow, type Delivery, type SellerOffer, type TrialNote, type VerifyNowIo, type VerifyNowResult } from "../src/verify/now.ts";

const TOPIC_ID = "0.0.11716583";
const FIXTURE_SELLER = "https://fixture.example/seller";
const MIRROR = "https://testnet.mirrornode.hedera.com";
const TRIAL_TINYBARS = 100_000n;
const CREATE_INITIAL = 20_000_000n;
const CREATE_MAX_FEE = 200_000_000n;
const TRANSFER_MAX_FEE = 20_000_000n;
const MESSAGE_MAX_FEE = 20_000_000n;
const C_PATH = join(homedir(), ".vet402-hedera", "testnet_C.json");
const DOC_PATH = "docs/agentic-markets-2026/E2E_TESTNET.md";
const SELLER_BODY =
  "local x402 seller started by scripts/e2e-testnet.ts. This seller is our own stand-in, not an independent third party.";

type StageRow = {
  stage: string;
  transactionId: string;
  hashscan: string;
  sequence: string;
  mirrorResult: string;
};

type Submitted = {
  transactionId: string;
  sequence: number;
  text: string;
};

const rows: StageRow[] = [];
const submitted: Submitted[] = [];

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function redact(text: string): string {
  return text.replace(/0x[a-fA-F0-9]{64}/g, "0x[redacted]").replace(/(?<![0-9A-Fa-f])[a-fA-F0-9]{64}(?![0-9A-Fa-f])/g, "[redacted]");
}

function publicError(error: unknown): string {
  if (error && typeof error === "object" && "status" in error) {
    const status = (error as { status?: { toString?: () => string } }).status;
    if (status && typeof status.toString === "function") return status.toString();
  }
  if (error instanceof Error) return error.message;
  return "unknown";
}

function assertTestnetKeyPath(path: string): void {
  if (path.toLowerCase().includes("mainnet")) throw new Error("refusing a mainnet key path");
}

function mirrorTransactionId(transactionId: string): string {
  const at = transactionId.indexOf("@");
  const dot = transactionId.indexOf(".", at);
  const account = transactionId.slice(0, at);
  const seconds = transactionId.slice(at + 1, dot);
  const nanos = transactionId.slice(dot + 1).padStart(9, "0");
  return `${account}-${seconds}-${nanos}`;
}

function hashscan(transactionId: string): string {
  return `https://hashscan.io/testnet/transaction/${mirrorTransactionId(transactionId)}`;
}

function assertRoom(nextTinybars: bigint): void {
  if (!withinSpendCap(readStatusFile(), "A", nextTinybars)) throw new Error("spend cap reached");
}

async function recordDebit(transactionId: string, fallback: bigint): Promise<void> {
  let debit: bigint | null = null;
  try {
    debit = await payerDebit(ACCOUNTS.A, transactionId);
  } catch {
    debit = null;
  }
  writeStatusFile(addSpend(readStatusFile(), "A", debit ?? fallback));
}

async function assertKeyMatches(which: "A" | "B"): Promise<void> {
  const derived = loadTestnetPrivateKey(which).publicKey.toEvmAddress().toLowerCase().replace(/^0x/, "");
  const onMirror = await mirrorEvmAddress(ACCOUNTS[which]);
  if (onMirror === null || onMirror !== derived) throw new Error("testnet key does not match the account");
}

async function mirrorResult(transactionId: string): Promise<string> {
  const id = mirrorTransactionId(transactionId);
  for (let attempt = 0; attempt < 60; attempt += 1) {
    const response = await fetch(`${MIRROR}/api/v1/transactions/${id}`);
    if (response.ok) {
      const body = (await response.json()) as { transactions?: Array<{ result?: string }> };
      const result = body.transactions?.[0]?.result;
      if (typeof result === "string" && result.length > 0) return result;
    }
    await sleep(500);
  }
  return "unreadable";
}

async function readRaw(topicId: string): Promise<MirrorMessage[]> {
  const rowsOut: MirrorMessage[] = [];
  let path = `${MIRROR}/api/v1/topics/${topicId}/messages?limit=100&order=asc`;
  while (path.length > 0) {
    const response = await fetch(path);
    if (!response.ok) throw new Error("mirror unavailable");
    const body = (await response.json()) as {
      messages?: MirrorMessage[];
      links?: { next?: string | null };
    };
    rowsOut.push(...(body.messages ?? []));
    path = body.links?.next ? `${MIRROR}${body.links.next}` : "";
  }
  return rowsOut;
}

async function readDecoded(topicId: string): Promise<Array<{ sequence: number; message: string }>> {
  const raw = await readRaw(topicId);
  return raw
    .map((row) => ({
      sequence: row.sequence_number,
      message: Buffer.from(row.message, "base64").toString("utf8"),
    }))
    .sort((left, right) => left.sequence - right.sequence);
}

function withClient<T>(accountId: string, key: PrivateKey, run: (client: Client) => Promise<T>): Promise<T> {
  const client = Client.forTestnet();
  return (async () => {
    try {
      client.setOperator(AccountId.fromString(accountId), key);
      return await run(client);
    } finally {
      client.close();
    }
  })();
}

async function accountIdForKey(key: PrivateKey): Promise<string | null> {
  const material = key.publicKey.toStringRaw();
  const response = await fetch(`${MIRROR}/api/v1/accounts?account.publickey=${material}&limit=5`);
  if (!response.ok) throw new Error("mirror unavailable");
  const body = (await response.json()) as { accounts?: Array<{ account?: string }> };
  const ids = (body.accounts ?? [])
    .map((row) => row.account)
    .filter((id): id is string => typeof id === "string");
  if (ids.length > 1) throw new Error("public key matched more than one testnet account");
  return ids[0] ?? null;
}

function writeKeyFile(key: PrivateKey): void {
  assertTestnetKeyPath(C_PATH);
  if (existsSync(C_PATH)) throw new Error("refusing to overwrite testnet_C.json");
  const raw = key.toStringRaw();
  const hex = raw.startsWith("0x") ? raw.slice(2) : raw;
  let publicKey = key.publicKey.toStringRaw();
  try {
    const ecdh = createECDH("secp256k1");
    ecdh.setPrivateKey(Buffer.from(hex, "hex"));
    publicKey = ecdh.getPublicKey("hex", "uncompressed");
  } catch {
    publicKey = key.publicKey.toStringRaw();
  }
  const file = {
    schema_version: 1,
    success: true,
    data: [
      {
        address: `0x${key.publicKey.toEvmAddress()}`,
        public_key: publicKey,
        private_key: `0x${hex}`,
      },
    ],
    errors: [],
    warnings: [],
  };
  writeFileSync(C_PATH, JSON.stringify(file), { flag: "wx", mode: 0o600 });
  chmodSync(C_PATH, 0o600);
  const mode = statSync(C_PATH).mode & 0o777;
  if (mode !== 0o600) throw new Error(`key file mode is ${mode.toString(8)}`);
}

async function waitUntilKeyMatches(accountId: string, key: PrivateKey): Promise<void> {
  const want = key.publicKey.toStringRaw().toLowerCase();
  for (let attempt = 0; attempt < 60; attempt += 1) {
    const response = await fetch(`${ACCOUNT_MIRROR}${accountId}`);
    if (response.ok) {
      const body = (await response.json()) as { key?: { key?: string } };
      if ((body.key?.key ?? "").toLowerCase() === want) return;
    }
    await sleep(500);
  }
  throw new Error("new account key does not match the mirror");
}

async function ensureAccountC(): Promise<{ accountId: string; transactionId: string | null }> {
  assertTestnetKeyPath(C_PATH);
  if (existsSync(C_PATH)) {
    const mode = statSync(C_PATH).mode & 0o777;
    if (mode !== 0o600) throw new Error(`key file mode is ${mode.toString(8)}`);
    const key = loadKeyFile(C_PATH);
    const accountId = await accountIdForKey(key);
    if (accountId === null) return createAccount(key);
    await waitUntilKeyMatches(accountId, key);
    process.stdout.write(`口座 C は既存の testnet_C.json を読みました ${accountId}\n`);
    return { accountId, transactionId: null };
  }
  const generated = PrivateKey.generateECDSA();
  writeKeyFile(generated);
  const loaded = loadKeyFile(C_PATH);
  if (loaded.toStringRaw() !== generated.toStringRaw()) throw new Error("testnet_C.json did not load");
  return createAccount(loaded);
}

async function createAccount(key: PrivateKey): Promise<{ accountId: string; transactionId: string }> {
  assertRoom(CREATE_INITIAL + CREATE_MAX_FEE);
  const operator = loadTestnetPrivateKey("A");
  const created = await withClient(ACCOUNTS.A, operator, async (client) => {
    const response = await new AccountCreateTransaction()
      .setKey(key.publicKey)
      .setInitialBalance(Hbar.fromTinybars(CREATE_INITIAL.toString()))
      .setMaxTransactionFee(Hbar.fromTinybars(CREATE_MAX_FEE.toString()))
      .execute(client);
    const receipt = await response.getReceipt(client);
    const status = receipt.status.toString();
    const transactionId = response.transactionId.toString();
    if (status !== "SUCCESS" || receipt.accountId === null) {
      throw new Error(`account create failed: ${status} ${transactionId}`);
    }
    return { accountId: receipt.accountId.toString(), transactionId };
  });
  await recordDebit(created.transactionId, CREATE_INITIAL + CREATE_MAX_FEE);
  await waitUntilKeyMatches(created.accountId, key);
  process.stdout.write(`口座 C を作りました ${created.accountId} ${created.transactionId}\n`);
  return created;
}

async function transferTinybars(from: "A" | { accountId: string }, to: string, tinybars: bigint): Promise<string> {
  const maxFee = TRANSFER_MAX_FEE;
  if (from === "A") assertRoom(tinybars + maxFee);
  const accountId = from === "A" ? ACCOUNTS.A : from.accountId;
  const key = from === "A" ? loadTestnetPrivateKey("A") : loadKeyFile(C_PATH);
  const transactionId = await withClient(accountId, key, async (client) => {
    const amount = Hbar.fromTinybars(tinybars.toString());
    const response = await new TransferTransaction()
      .addHbarTransfer(accountId, amount.negated())
      .addHbarTransfer(to, amount)
      .setMaxTransactionFee(Hbar.fromTinybars(maxFee.toString()))
      .execute(client);
    const receipt = await response.getReceipt(client);
    const status = receipt.status.toString();
    if (status !== "SUCCESS") throw new Error(`payment failed: ${status}`);
    return response.transactionId.toString();
  });
  if (from === "A") await recordDebit(transactionId, tinybars + maxFee);
  process.stdout.write(`支払い ${transactionId}\n`);
  return transactionId;
}

function encodeReal(message: AuditMessage): { bytes: Uint8Array; text: string } {
  const text = JSON.stringify({ ...message, fixture: false });
  const bytes = new TextEncoder().encode(text);
  if (bytes.byteLength > 1024) throw new Error("message exceeds 1024 bytes");
  return { bytes, text };
}

async function submitMessage(message: AuditMessage): Promise<Submitted> {
  if (message.kind === "purchase" && message.delivered !== true) {
    throw new Error("refusing to record a failed delivery");
  }
  assertRoom(MESSAGE_MAX_FEE);
  const encoded = encodeReal(message);
  const operator = loadTestnetPrivateKey("A");
  const submittedRow = await withClient(ACCOUNTS.A, operator, async (client) => {
    const response = await new TopicMessageSubmitTransaction()
      .setTopicId(TOPIC_ID)
      .setMessage(encoded.bytes)
      .setMaxTransactionFee(Hbar.fromTinybars(MESSAGE_MAX_FEE.toString()))
      .execute(client);
    const receipt = await response.getReceipt(client);
    const status = receipt.status.toString();
    if (status !== "SUCCESS" || receipt.topicSequenceNumber === null) {
      throw new Error(`topic message failed: ${status}`);
    }
    const sequence = Number(receipt.topicSequenceNumber.toString());
    if (!Number.isInteger(sequence)) throw new Error("topic sequence missing");
    return { transactionId: response.transactionId.toString(), sequence, text: encoded.text };
  });
  await recordDebit(submittedRow.transactionId, MESSAGE_MAX_FEE);
  submitted.push(submittedRow);
  process.stdout.write(`HCS sequence ${submittedRow.sequence} ${submittedRow.transactionId}\n`);
  return submittedRow;
}

async function latestCreditTimestamp(): Promise<string> {
  const response = await fetch(
    `${MIRROR}/api/v1/transactions?account.id=${ACCOUNTS.B}&limit=1&order=desc`,
  );
  if (!response.ok) throw new Error("mirror unavailable");
  const body = (await response.json()) as { transactions?: Array<{ consensus_timestamp?: string }> };
  const timestamp = body.transactions?.[0]?.consensus_timestamp;
  return typeof timestamp === "string" ? timestamp : "0.0";
}

async function creditIdsSince(baseline: string): Promise<string[]> {
  const response = await fetch(
    `${MIRROR}/api/v1/transactions?account.id=${ACCOUNTS.B}&limit=25&order=asc&transactiontype=cryptotransfer&timestamp=gt:${baseline}`,
    { signal: AbortSignal.timeout(8_000) },
  );
  if (!response.ok) return [];
  const body = (await response.json()) as {
    transactions?: Array<{ transaction_id?: string; result?: string; transfers?: Array<{ account?: string; amount?: number }> }>;
  };
  const ids: string[] = [];
  for (const tx of body.transactions ?? []) {
    if (tx.result !== "SUCCESS" || typeof tx.transaction_id !== "string") continue;
    const paid = (tx.transfers ?? []).some(
      (row) => row.account === ACCOUNTS.B && Number(row.amount) === Number(TRIAL_TINYBARS),
    );
    if (paid) ids.push(tx.transaction_id);
  }
  return ids;
}

function startSeller(): Promise<{ url: string; close: () => Promise<void> }> {
  let baseline: string | null = null;
  let served = 0;
  let tail: Promise<void> = Promise.resolve();
  const server = createServer((request, response) => {
    const path = new URL(request.url ?? "/", "http://127.0.0.1").pathname;
    const run = tail.then(async () => {
      if (path !== "/resource") {
        response.writeHead(404);
        response.end();
        return;
      }
      try {
        if (baseline === null) baseline = await latestCreditTimestamp();
        const credits = await creditIdsSince(baseline);
        if (credits.length <= served) {
          send402(response);
          return;
        }
        served += 1;
        response.writeHead(200, { "content-type": "text/plain; charset=utf-8" });
        response.end(SELLER_BODY);
      } catch {
        send402(response);
      }
    });
    tail = run.then(
      () => undefined,
      () => undefined,
    );
  });
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      if (address === null || typeof address === "string") {
        reject(new Error("seller port missing"));
        return;
      }
      resolve({
        url: `http://127.0.0.1:${address.port}/resource`,
        close: () =>
          new Promise((done, fail) => {
            server.close((error) => (error ? fail(error) : done()));
          }),
      });
    });
  });
}

function send402(response: ServerResponse): void {
  response.writeHead(402, { "content-type": "application/json; charset=utf-8" });
  response.end(
    JSON.stringify({
      x402Version: 1,
      ownSeller: true,
      note: "scripts/e2e-testnet.ts started this seller locally. It is not an independent third party.",
      accepts: [
        {
          scheme: "exact",
          network: "hedera-testnet",
          maxAmountRequired: TRIAL_TINYBARS.toString(),
          payTo: ACCOUNTS.B,
          asset: "HBAR",
          description: SELLER_BODY,
          outputSchema: { body: "text/plain" },
        },
      ],
    }),
  );
}

async function waitForBody(url: string): Promise<{ body: string; latencyMs: number }> {
  const started = Date.now();
  const deadline = started + 90_000;
  while (Date.now() < deadline) {
    const response = await fetch(url);
    if (response.status === 200) {
      return { body: await response.text(), latencyMs: Date.now() - started };
    }
    await sleep(500);
  }
  throw new Error("seller did not deliver");
}

function sha256(text: string): string {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

function addRow(stage: string, transactionId = "—", sequence = "—"): StageRow {
  const row: StageRow = {
    stage,
    transactionId,
    hashscan: transactionId === "—" ? "—" : hashscan(transactionId),
    sequence,
    mirrorResult: transactionId === "—" ? "取引なし" : "pending",
  };
  rows.push(row);
  return row;
}

async function preflight(): Promise<Array<{ sequence: number; message: string }>> {
  gate({ HEDERA_NETWORK: process.env.HEDERA_NETWORK });
  if (!ACCOUNT_MIRROR.startsWith("https://testnet.mirrornode.hedera.com/")) {
    throw new Error("refusing a non-testnet mirror");
  }
  await assertKeyMatches("A");
  await assertKeyMatches("B");
  const prefix = await readDecoded(TOPIC_ID);
  const expected = fixtureMessages(FIXTURE_SELLER).map((message) => JSON.stringify(message));
  if (prefix.length < 6 || expected.some((text, index) => prefix[index]?.message !== text)) {
    throw new Error("fixture messages on the topic do not match");
  }
  return prefix;
}

function renderDoc(input: {
  accountC: string;
  sellerUrl: string;
  audit: boolean;
  rowsMatch: boolean;
  real: Array<{ sequence: number; text: string }>;
}): string {
  const header = [
    "# E2E testnet",
    "",
    "Hedera testnet で、UNPROVEN の売り手に対する verify-now から、HCS の purchase と verdict、ALLOW、VetDeliveryPolicy、エージェントの支払い、その後の HCS 照合までを1回通した記録です。topic は既存の `0.0.11716583` で、新しい topic は作っていません。sequence 1〜6 は試験の fixture（`latency_ms` 42）のままです。",
    "",
    "売り手は `scripts/e2e-testnet.ts` がローカルで起こした自前の x402 売り手です。第三者のホストではありません。HTTP 402 を返し、口座 B に 0.001 HBAR（100000 tinybar）が届いてから本文を返します。",
    "",
    `- vet402: 口座 A \`${ACCOUNTS.A}\``,
    `- 売り手の受取: 口座 B \`${ACCOUNTS.B}\``,
    `- エージェント: 口座 C \`${input.accountC}\``,
    `- 売り手 URL: \`${input.sellerUrl}\``,
    `- 本文: \`${SELLER_BODY}\``,
    "",
    "| 段 | tx id | HashScan URL | HCS sequence | mirror の result |",
    "|---|---|---|---|---|",
    ...rows.map(
      (row) => `| ${row.stage} | ${row.transactionId} | ${row.hashscan} | ${row.sequence} | ${row.mirrorResult} |`,
    ),
    "",
    "## 本物のメッセージ",
    "",
    "fixture の6件と区別する印は `\"fixture\": false`、測った `latency_ms`、応答本文の sha256 です。",
    "",
    "| sequence | fixture | latency_ms | response_sha256 | paid_by | kind |",
    "|---|---|---|---|---|---|",
  ];
  const body = input.real.map((row) => {
    const parsed = JSON.parse(row.text) as {
      kind?: string;
      fixture?: boolean;
      latency_ms?: number;
      response_sha256?: string;
      paid_by?: string;
      from?: string;
      to?: string;
    };
    const kind = parsed.kind === "verdict" ? `verdict ${parsed.from}→${parsed.to}` : (parsed.kind ?? "—");
    return `| ${row.sequence} | ${String(parsed.fixture)} | ${parsed.latency_ms ?? "—"} | ${parsed.response_sha256 ?? "—"} | ${parsed.paid_by ?? "—"} | ${kind} |`;
  });
  const footer = [
    "",
    "## 照合",
    "",
    `runMirrorVerify の行と、この実行が送ったメッセージを含む期待列は ${input.rowsMatch ? "一致" : "不一致"}。auditRowsMatch は ${input.audit ? "true" : "false"}。`,
    "",
  ];
  return [...header, ...body, ...footer].join("\n");
}

async function main(): Promise<void> {
  if (process.env.HEDERA_NETWORK !== "testnet") {
    process.stderr.write("refusing to start\n");
    process.exit(1);
  }
  const prefix = await preflight();
  const accountC = await ensureAccountC();
  const createRow = addRow("口座 C を作る", accountC.transactionId ?? "—");
  if (accountC.transactionId === null) createRow.mirrorResult = "既存の口座";

  const seller = await startSeller();
  let sellerUrl = seller.url;
  try {
    addRow("売り手は UNPROVEN");
    const notes: TrialNote[] = [];
    const kept: Array<Promise<void>> = [];
    const store = new Map<string, VerifyNowResult>();
    let settled: VerifyNowResult | null = null;
    const spend = decideSpend({
      amountUsd: "0.01",
      asset: "HBAR",
      verdict: "ALLOW",
      payer: "agent",
      daySpentUsd: "0.00",
    });
    if (!spend.accepted || !spend.signed) throw new Error("agent payment is outside the cap");

    const io: VerifyNowIo = {
      env: process.env,
      now: () => new Date(),
      stopwatch: () => Date.now(),
      sleep,
      listed: (host) => host === "127.0.0.1",
      readOffer: async (url): Promise<SellerOffer> => {
        const response = await fetch(url);
        if (response.status !== 402) return { http: 200, x402: false };
        const body = (await response.json()) as {
          accepts?: Array<{ network?: string; payTo?: string; maxAmountRequired?: string }>;
        };
        const accept = body.accepts?.[0];
        if (
          accept?.network !== "hedera-testnet" ||
          accept.payTo !== ACCOUNTS.B ||
          accept.maxAmountRequired !== TRIAL_TINYBARS.toString()
        ) {
          return { http: 402, x402: false };
        }
        return { http: 402, x402: true, network: "hedera-testnet", priceUsd: "0.01" };
      },
      trials: () => notes,
      noteTrial: (note) => {
        notes.push(note);
      },
      runTrial: async (url): Promise<Delivery> => {
        const paid = await transferTinybars("A", ACCOUNTS.B, TRIAL_TINYBARS);
        addRow("verify-now の試し払い", paid);
        const delivery = await waitForBody(url);
        if (delivery.body !== SELLER_BODY) throw new Error("seller body mismatch");
        return {
          delivered: true,
          promiseOk: true,
          latencyMs: delivery.latencyMs,
          responseSha256: sha256(delivery.body),
        };
      },
      writeHcs: async (message) => {
        const row = await submitMessage(message);
        const stage = message.kind === "purchase" ? "HCS purchase（vet402）" : "HCS verdict";
        addRow(stage, row.transactionId, String(row.sequence));
      },
      signAgent: () => {
        throw new Error("agent signature during verify-now");
      },
      save: (id, value) => {
        store.set(id, value);
      },
      load: (id) => store.get(id) ?? null,
      keep: (task) => {
        kept.push(task);
      },
    };

    let verdict: "ALLOW" | "UNPROVEN" | "BLOCK" = "UNPROVEN";
    const policy = new VetDeliveryPolicy({
      readVerdict: () => verdict,
      verifyNow: async (url) => {
        const result = await verifyNow({ url }, io);
        await Promise.all(kept);
        settled = "pending" in result && result.pending ? io.load(result.id) : result;
        if (settled === null || !("verdict" in settled)) throw new Error("verify-now did not settle");
        return settled.verdict;
      },
      withinCaps: () => spend.accepted && spend.signed,
    });

    const hook = {
      context: {},
      rawParams: { url: sellerUrl },
      client: {},
      toolType: "transaction" as const,
    };
    let blocked = false;
    try {
      await policy.preToolExecutionHook(hook, "transfer_hbar_tool");
    } catch (error) {
      if (!(error instanceof Error) || !error.message.includes("blocked by policy")) throw error;
      blocked = true;
    }
    if (!blocked) throw new Error("UNPROVEN seller was not blocked");
    if (settled === null || !("verdict" in settled) || settled.verdict !== "ALLOW") {
      throw new Error("verify-now did not ALLOW");
    }
    if (settled.agentSignatures !== 0) throw new Error("verify-now signed for the agent");
    verdict = "ALLOW";
    await policy.preToolExecutionHook(hook, "transfer_hbar_tool");
    addRow("VetDeliveryPolicy が ALLOW を通す");

    const started = Date.now();
    const agentTx = await transferTinybars({ accountId: accountC.accountId }, ACCOUNTS.B, TRIAL_TINYBARS);
    addRow("エージェントの支払い", agentTx);
    const agentDelivery = await waitForBody(sellerUrl);
    if (agentDelivery.body !== SELLER_BODY) throw new Error("seller body mismatch");
    const agentMessage: AuditMessage = {
      kind: "purchase",
      delivered: true,
      promise_ok: true,
      latency_ms: Date.now() - started,
      response_sha256: sha256(agentDelivery.body),
      paid_by: "agent",
      rules_version: "v1",
      third_party: sha256(sellerUrl),
    };
    const agentHcs = await submitMessage(agentMessage);
    addRow("HCS purchase（agent）", agentHcs.transactionId, String(agentHcs.sequence));

    for (const row of rows) {
      if (row.transactionId === "—") continue;
      row.mirrorResult = await mirrorResult(row.transactionId);
      process.stdout.write(`mirror ${row.transactionId} ${row.mirrorResult}\n`);
    }
    const failed = rows.filter((row) => row.transactionId !== "—" && row.mirrorResult !== "SUCCESS");
    if (failed.length > 0) throw new Error(`mirror result ${failed.map((row) => row.mirrorResult).join(",")}`);

    const expected = [
      ...prefix,
      ...submitted.map((row) => ({ sequence: row.sequence, message: row.text })),
    ].sort((left, right) => left.sequence - right.sequence);
    let audit = false;
    let raw: MirrorMessage[] = [];
    for (let attempt = 0; attempt < 60; attempt += 1) {
      raw = await readRaw(TOPIC_ID);
      audit = auditRowsMatch(expected, raw);
      if (audit) break;
      await sleep(500);
    }
    const live = await runMirrorVerify();
    const rowsMatch =
      !("waiting" in live) &&
      live.rows.length === expected.length &&
      expected.every(
        (row, index) => live.rows[index]?.sequence === row.sequence && live.rows[index]?.message === row.message,
      );
    addRow("mirror 照合", "—", expected.map((row) => row.sequence).join(","));
    const reconcile = rows[rows.length - 1];
    if (reconcile) reconcile.mirrorResult = rowsMatch && audit ? "SUCCESS" : "mismatch";

    const doc = renderDoc({
      accountC: accountC.accountId,
      sellerUrl,
      audit,
      rowsMatch,
      real: submitted.map((row) => ({ sequence: row.sequence, text: row.text })),
    });
    writeFileSync(DOC_PATH, doc);
    process.stdout.write(doc);
    if (!rowsMatch || !audit) throw new Error("mirror reconcile mismatch");
  } finally {
    sellerUrl = seller.url;
    await seller.close();
  }
}

main().catch((error: unknown) => {
  process.stderr.write(`${redact(publicError(error))}\n`);
  process.exit(1);
});
