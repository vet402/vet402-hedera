import { mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import {
  AccountAllowanceApproveTransaction,
  AccountId,
  Client,
  Hbar,
  PrivateKey,
  ScheduleCreateTransaction,
  ScheduleSignTransaction,
  TransferTransaction,
} from "@hiero-ledger/sdk";
import { BootRefused, gate } from "../src/boot/network.ts";
import { ACCOUNTS, loadKeyFile, loadTestnetPrivateKey, mirrorEvmAddress } from "../src/live/testnet.ts";

const TRANSFER_MAX_FEE = 200_000_000n;
const STATE_PATH = "state/hip336_testnet.json";
const C_PATH = join(homedir(), ".vet402-hedera", "testnet_C.json");
const MIRROR = "https://testnet.mirrornode.hedera.com";
const STEP_ORDER = ["allowance", "spend", "excess", "schedule"] as const;

export const HIP336_TINYBARS = {
  allowance: 200_000n,
  spend: 100_000n,
  excess: 500_000n,
  schedule: 10_000n,
} as const;

export type Hip336Name = (typeof STEP_ORDER)[number];

export type TransferLeg = {
  accountId: string;
  tinybars: bigint;
  approved: boolean;
};

export type Hip336Accounts = {
  operator: string;
  C: string;
  B: string;
};

export type Hip336Approval = {
  ownerAccountId: string;
  spenderAccountId: string;
  tinybars: bigint;
};

export type Hip336Step = {
  name: Hip336Name;
  tinybars: bigint;
  legs: TransferLeg[];
  approval?: Hip336Approval;
};

export type Hip336Record = {
  name: Hip336Name;
  transactionId: string;
  status: string;
  hashscan: string;
  recordedAt: string;
  scheduleId?: string;
};

export type Hip336State = {
  network: "testnet";
  records: Hip336Record[];
};

export type Hip336Io = {
  env: {
    HEDERA_NETWORK?: string;
    VET402_MAINNET_APPROVED?: string;
    VET402_MAINNET_CAP_USD?: string;
  };
  readState: () => string | null;
  writeState: (text: string) => void;
  now: () => Date;
  openKeyFile: () => void;
  accounts: () => Promise<Hip336Accounts>;
  submit: (step: Hip336Step) => Promise<{ transactionId: string; status: string; scheduleId?: string }>;
  mirrorStatus: (transactionId: string) => Promise<string>;
};

export function allowanceApproval(accounts: Hip336Accounts): Hip336Approval {
  return {
    ownerAccountId: accounts.operator,
    spenderAccountId: accounts.C,
    tinybars: HIP336_TINYBARS.allowance,
  };
}

export function approvedTransferLegs(accounts: Hip336Accounts, tinybars: bigint): TransferLeg[] {
  if (tinybars <= 0n) throw new Error("amount must be positive");
  return [
    { accountId: accounts.operator, tinybars: -tinybars, approved: true },
    { accountId: accounts.B, tinybars, approved: false },
  ];
}

export function scheduleTransferLegs(accounts: Hip336Accounts): TransferLeg[] {
  const tinybars = HIP336_TINYBARS.schedule;
  if (tinybars <= 0n) throw new Error("amount must be positive");
  return [
    { accountId: accounts.operator, tinybars: -tinybars, approved: false },
    { accountId: accounts.B, tinybars, approved: false },
  ];
}

export function mirrorTransactionId(transactionId: string): string {
  const at = transactionId.indexOf("@");
  const dot = transactionId.indexOf(".", at);
  if (at < 0 || dot < 0) throw new Error("transaction id is unreadable");
  const account = transactionId.slice(0, at);
  const seconds = transactionId.slice(at + 1, dot);
  const nanos = transactionId
    .slice(dot + 1)
    .replace(/\?scheduled.*$/, "")
    .replace(/\/\d+$/, "")
    .padStart(9, "0");
  return `${account}-${seconds}-${nanos}`;
}

export function hashscanUrl(transactionId: string): string {
  return `https://hashscan.io/testnet/transaction/${mirrorTransactionId(transactionId)}`;
}

export async function runHip336(io: Hip336Io): Promise<{ skipped: boolean; state: Hip336State }> {
  const network = gate(io.env);
  if (network !== "testnet") throw new BootRefused();

  const existing = io.readState();
  const kept = existing === null ? [] : parseState(existing).records;
  const done = new Set(kept.map((row) => row.name));
  const pendingNames = STEP_ORDER.filter((name) => !done.has(name));
  if (pendingNames.length === 0) {
    return { skipped: true, state: { network: "testnet", records: orderRecords(kept) } };
  }

  io.openKeyFile();
  const accounts = await io.accounts();
  const records = [...kept];
  for (const step of stepsFor(accounts)) {
    if (!pendingNames.includes(step.name)) continue;
    const submitted = await io.submit(step);
    const status = await io.mirrorStatus(submitted.transactionId);
    if (step.name === "excess") {
      if (status === "SUCCESS") throw new Error("allowance excess was accepted");
      if (status.length === 0 || status === "unreadable") throw new Error("mirror result unreadable");
    } else if (status !== "SUCCESS") {
      throw new Error(`mirror result ${status}`);
    }
    if (step.name === "schedule" && (submitted.scheduleId === undefined || submitted.scheduleId.length === 0)) {
      throw new Error("schedule id missing");
    }
    const record: Hip336Record = {
      name: step.name,
      transactionId: submitted.transactionId,
      status,
      hashscan: hashscanUrl(submitted.transactionId),
      recordedAt: io.now().toISOString(),
    };
    if (submitted.scheduleId !== undefined && submitted.scheduleId.length > 0) record.scheduleId = submitted.scheduleId;
    records.push(record);
    io.writeState(serialize({ network: "testnet", records: orderRecords(records) }));
  }
  return { skipped: false, state: { network: "testnet", records: orderRecords(records) } };
}

function stepsFor(accounts: Hip336Accounts): Hip336Step[] {
  const approval = allowanceApproval(accounts);
  return [
    { name: "allowance", tinybars: approval.tinybars, legs: [], approval },
    {
      name: "spend",
      tinybars: HIP336_TINYBARS.spend,
      legs: approvedTransferLegs(accounts, HIP336_TINYBARS.spend),
    },
    {
      name: "excess",
      tinybars: HIP336_TINYBARS.excess,
      legs: approvedTransferLegs(accounts, HIP336_TINYBARS.excess),
    },
    { name: "schedule", tinybars: HIP336_TINYBARS.schedule, legs: scheduleTransferLegs(accounts) },
  ];
}

function orderRecords(records: Hip336Record[]): Hip336Record[] {
  const ordered: Hip336Record[] = [];
  for (const name of STEP_ORDER) {
    const row = records.find((item) => item.name === name);
    if (row) ordered.push(row);
  }
  return ordered;
}

function serialize(state: Hip336State): string {
  return `${JSON.stringify(state, null, 2)}\n`;
}

function parseState(text: string): Hip336State {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error("refusing to send over an unreadable state file");
  }
  if (!parsed || typeof parsed !== "object") throw new Error("refusing to send over an unreadable state file");
  const network = (parsed as { network?: unknown }).network;
  const records = (parsed as { records?: unknown }).records;
  if (network !== "testnet" || !Array.isArray(records)) {
    throw new Error("refusing to send over an unreadable state file");
  }
  const kept: Hip336Record[] = [];
  for (const row of records) {
    kept.push(parseRecord(row));
  }
  return { network: "testnet", records: kept };
}

function parseRecord(row: unknown): Hip336Record {
  if (!row || typeof row !== "object") throw new Error("refusing to send over an unreadable state file");
  const name = (row as { name?: unknown }).name;
  const transactionId = (row as { transactionId?: unknown }).transactionId;
  const status = (row as { status?: unknown }).status;
  const hashscan = (row as { hashscan?: unknown }).hashscan;
  const recordedAt = (row as { recordedAt?: unknown }).recordedAt;
  if (!isName(name) || typeof transactionId !== "string" || typeof status !== "string" || typeof hashscan !== "string" || typeof recordedAt !== "string") {
    throw new Error("refusing to send over an unreadable state file");
  }
  const record: Hip336Record = { name, transactionId, status, hashscan, recordedAt };
  const scheduleId = (row as { scheduleId?: unknown }).scheduleId;
  if (typeof scheduleId === "string" && scheduleId.length > 0) record.scheduleId = scheduleId;
  return record;
}

function isName(value: unknown): value is Hip336Name {
  return value === "allowance" || value === "spend" || value === "excess" || value === "schedule";
}

function realIo(): Hip336Io {
  let operatorKey: PrivateKey | null = null;
  let spenderKey: PrivateKey | null = null;
  let resolved: Hip336Accounts | null = null;

  return {
    env: {
      HEDERA_NETWORK: process.env.HEDERA_NETWORK,
      VET402_MAINNET_APPROVED: process.env.VET402_MAINNET_APPROVED,
      VET402_MAINNET_CAP_USD: process.env.VET402_MAINNET_CAP_USD,
    },
    readState: readStateFile,
    writeState: writeStateFile,
    now: () => new Date(),
    openKeyFile() {
      assertTestnetKeyPath(C_PATH);
      assertKeyMode(C_PATH);
      operatorKey = loadTestnetPrivateKey("A");
      spenderKey = loadKeyFile(C_PATH);
    },
    async accounts() {
      if (operatorKey === null || spenderKey === null) throw new Error("keys were not opened");
      await assertOperatorKey(operatorKey);
      const accountC = await accountIdForKey(spenderKey);
      if (accountC === null) throw new Error("account C was not found");
      await assertAccountKey(accountC, spenderKey);
      resolved = { operator: ACCOUNTS.A, C: accountC, B: ACCOUNTS.B };
      return resolved;
    },
    async submit(step) {
      if (operatorKey === null || spenderKey === null || resolved === null) throw new Error("keys were not opened");
      if (step.name === "allowance") {
        const approval = step.approval;
        if (approval === undefined) throw new Error("allowance approval missing");
        const record = await withClient(resolved.operator, operatorKey, async (client) => {
          const response = await new AccountAllowanceApproveTransaction()
            .approveHbarAllowance(
              approval.ownerAccountId,
              approval.spenderAccountId,
              Hbar.fromTinybars(approval.tinybars.toString()),
            )
            .setMaxTransactionFee(maxFee())
            .execute(client);
          return receiptOf(response, client);
        });
        process.stdout.write(`承認 ${record.transactionId}\n`);
        return record;
      }
      if (step.name === "spend" || step.name === "excess") {
        const tx = transferFromLegs(step.legs);
        const record = await withClient(resolved.C, spenderKey, async (client) => {
          const response = await tx.execute(client);
          return receiptOf(response, client);
        });
        process.stdout.write(`${step.name === "spend" ? "送金" : "超過"} ${record.transactionId} ${record.status}\n`);
        return record;
      }
      return scheduleTransfer(resolved.operator, operatorKey, step.legs);
    },
    async mirrorStatus(transactionId) {
      const status = await mirrorResult(transactionId);
      process.stdout.write(`mirror ${transactionId} ${status}\n`);
      return status;
    },
  };
}

function transferFromLegs(legs: TransferLeg[]): TransferTransaction {
  let tx = new TransferTransaction();
  for (const leg of legs) {
    const amount = hbarFromLeg(leg.tinybars);
    tx = leg.approved ? tx.addApprovedHbarTransfer(leg.accountId, amount) : tx.addHbarTransfer(leg.accountId, amount);
  }
  return tx.setMaxTransactionFee(maxFee());
}

function hbarFromLeg(tinybars: bigint): Hbar {
  if (tinybars < 0n) return Hbar.fromTinybars((-tinybars).toString()).negated();
  return Hbar.fromTinybars(tinybars.toString());
}

function maxFee(): Hbar {
  return Hbar.fromTinybars(TRANSFER_MAX_FEE.toString());
}

async function scheduleTransfer(
  operatorId: string,
  operatorKey: PrivateKey,
  legs: TransferLeg[],
): Promise<{ transactionId: string; status: string; scheduleId: string }> {
  return withClient(operatorId, operatorKey, async (client) => {
    const createResponse = await new ScheduleCreateTransaction()
      .setScheduledTransaction(transferFromLegs(legs))
      .setMaxTransactionFee(maxFee())
      .execute(client);
    const createId = createResponse.transactionId.toString();
    const createReceipt = await createResponse.getReceipt(client);
    if (createReceipt.scheduleId === null) throw new Error(`schedule id missing ${createId}`);
    const scheduleId = createReceipt.scheduleId.toString();
    const scheduledOnCreate = createReceipt.scheduledTransactionId?.toString() ?? null;
    process.stdout.write(`予約 ${scheduleId} ${createId}\n`);

    const signResponse = await new ScheduleSignTransaction()
      .setScheduleId(scheduleId)
      .setMaxTransactionFee(maxFee())
      .execute(client);
    const signId = signResponse.transactionId.toString();
    let signStatus = "unknown";
    let scheduledOnSign: string | null = null;
    try {
      const signReceipt = await signResponse.getReceipt(client);
      signStatus = signReceipt.status.toString();
      scheduledOnSign = signReceipt.scheduledTransactionId?.toString() ?? null;
    } catch (error) {
      signStatus = failureStatus(error);
      scheduledOnSign = scheduledIdFrom(error);
    }
    process.stdout.write(`署名 ${signStatus} ${signId}\n`);
    const executedId = scheduledOnSign ?? scheduledOnCreate;
    if (signStatus === "SUCCESS" || (signStatus === "SCHEDULE_ALREADY_EXECUTED" && executedId !== null)) {
      return { transactionId: executedId ?? signId, status: signStatus, scheduleId };
    }
    throw new Error(`schedule sign failed: ${signStatus} ${signId}`);
  });
}

async function receiptOf(
  response: { transactionId: { toString(): string }; getReceipt(client: Client): Promise<{ status: { toString(): string } }> },
  client: Client,
): Promise<{ transactionId: string; status: string }> {
  const transactionId = response.transactionId.toString();
  try {
    const receipt = await response.getReceipt(client);
    return { transactionId, status: receipt.status.toString() };
  } catch (error) {
    return { transactionId, status: failureStatus(error) };
  }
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

async function assertOperatorKey(key: PrivateKey): Promise<void> {
  const derived = key.publicKey.toEvmAddress().toLowerCase().replace(/^0x/, "");
  const onMirror = await mirrorEvmAddress(ACCOUNTS.A);
  if (onMirror === null || onMirror !== derived) throw new Error("testnet key does not match the account");
}

async function assertAccountKey(accountId: string, key: PrivateKey): Promise<void> {
  const response = await fetch(`${MIRROR}/api/v1/accounts/${accountId}`);
  if (!response.ok) throw new Error("mirror unavailable");
  const body = (await response.json()) as { key?: { key?: string } };
  const want = key.publicKey.toStringRaw().toLowerCase();
  if ((body.key?.key ?? "").toLowerCase() !== want) throw new Error("testnet key does not match the account");
}

async function accountIdForKey(key: PrivateKey): Promise<string | null> {
  const material = key.publicKey.toStringRaw();
  const response = await fetch(`${MIRROR}/api/v1/accounts?account.publickey=${material}&limit=5`);
  if (!response.ok) throw new Error("mirror unavailable");
  const body = (await response.json()) as { accounts?: Array<{ account?: string }> };
  const ids = (body.accounts ?? []).map((row) => row.account).filter((id): id is string => typeof id === "string");
  if (ids.length > 1) throw new Error("public key matched more than one testnet account");
  return ids[0] ?? null;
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

function assertTestnetKeyPath(path: string): void {
  if (path.toLowerCase().includes("mainnet")) throw new Error("refusing a mainnet key path");
}

function assertKeyMode(path: string): void {
  let mode: number;
  try {
    mode = statSync(path).mode & 0o777;
  } catch {
    throw new Error("testnet key file is unreadable");
  }
  if (mode !== 0o600) throw new Error(`key file mode is ${mode.toString(8)}`);
}

function readStateFile(): string | null {
  try {
    return readFileSync(STATE_PATH, "utf8");
  } catch (error) {
    if (isEnoent(error)) return null;
    throw error;
  }
}

function writeStateFile(text: string): void {
  mkdirSync(dirname(STATE_PATH), { recursive: true });
  writeFileSync(STATE_PATH, text);
}

function failureStatus(error: unknown): string {
  const status = statusText(error);
  if (status !== null) return status;
  if (error instanceof Error) return error.name;
  return "unknown";
}

function statusText(error: unknown): string | null {
  if (error && typeof error === "object" && "status" in error) {
    const status = (error as { status?: { toString?: () => string } }).status;
    if (status && typeof status.toString === "function") return status.toString();
  }
  return null;
}

function scheduledIdFrom(error: unknown): string | null {
  if (!error || typeof error !== "object" || !("transactionReceipt" in error)) return null;
  const receipt = (error as { transactionReceipt?: { scheduledTransactionId?: { toString?: () => string } | null } })
    .transactionReceipt;
  const id = receipt?.scheduledTransactionId;
  if (id && typeof id.toString === "function") return id.toString();
  return null;
}

function publicError(error: unknown): string {
  const status = statusText(error);
  if (status !== null) return status;
  if (error instanceof Error) return error.message;
  return "unknown";
}

function redact(text: string): string {
  return text
    .replace(/0x[a-fA-F0-9]{64,}/g, "0x[redacted]")
    .replace(/(?<![0-9A-Fa-f])[a-fA-F0-9]{64,}(?![0-9A-Fa-f])/g, "[redacted]");
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isEnoent(error: unknown): boolean {
  return Boolean(error && typeof error === "object" && "code" in error && error.code === "ENOENT");
}

function isDirectRun(): boolean {
  const entry = process.argv[1];
  if (entry === undefined) return false;
  return import.meta.url === pathToFileURL(entry).href;
}

async function main(): Promise<void> {
  const result = await runHip336(realIo());
  if (result.skipped) process.stdout.write("状態ファイルがあるため再送しません\n");
  process.stdout.write(serialize(result.state));
}

if (isDirectRun()) {
  main().catch((error: unknown) => {
    if (error instanceof BootRefused) {
      process.stderr.write("refusing to start\n");
      process.exit(1);
    }
    process.stderr.write(`${redact(publicError(error))}\n`);
    process.exit(1);
  });
}
