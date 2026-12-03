import {
  AccountAllowanceApproveTransaction,
  AccountId,
  Client,
  Hbar,
  TransferTransaction,
} from "@hiero-ledger/sdk";
import { gate } from "../boot/network.ts";
import {
  ACCOUNTS,
  accountIsHollow,
  loadTestnetPrivateKey,
  mirrorEvmAddress,
  payerDebit,
  readMirrorAccount,
  testnetKeyFilesExist,
  type MirrorAccount,
} from "../live/testnet.ts";
import { addSpend, readStatusFile, seqLine, upsertSeq, withinSpendCap, writeStatusFile } from "../live/status.ts";

const ALLOWANCE_TINYBARS = 1n;
const ATTEMPT_TINYBARS = 2n;
const MAX_FEE_TINYBARS = 100_000_000n;

export type AllowanceRecord = {
  transactionId: string;
  status: string;
};

export type AllowanceIo = {
  env: { HEDERA_NETWORK?: string };
  statusText: () => string;
  saveStatus: (text: string) => void;
  filesExist: () => { A: boolean; B: boolean };
  mirrorAccount: (accountId: string) => Promise<MirrorAccount>;
  submit: () => Promise<AllowanceRecord>;
};

export function retainAllowanceFailure(input: {
  allowanceTinybars: bigint;
  attemptedTinybars: bigint;
  submit: () => AllowanceRecord;
  retain: (record: AllowanceRecord) => void;
}): { retained: true; transactionId: string; status: string } {
  if (input.attemptedTinybars <= input.allowanceTinybars) {
    throw new Error("attempt does not exceed the allowance");
  }
  const record = input.submit();
  if (record.status === "SUCCESS") throw new Error("allowance excess was accepted");
  input.retain(record);
  return { retained: true, transactionId: record.transactionId, status: record.status };
}

export async function runAllowanceExcess(
  io: AllowanceIo = realAllowanceIo(),
): Promise<{ waiting: true } | AllowanceRecord> {
  gate(io.env);

  const existing = seqLine(io.statusText(), 7);
  if (existing?.startsWith("seq 7 failed ")) {
    const rest = existing.slice("seq 7 failed ".length);
    const splitAt = rest.indexOf(" ");
    return { transactionId: rest.slice(0, splitAt), status: rest.slice(splitAt + 1) };
  }

  const files = io.filesExist();
  if (!files.A || !files.B) return markWaiting(io);

  try {
    const accountA = await io.mirrorAccount(ACCOUNTS.A);
    const accountB = await io.mirrorAccount(ACCOUNTS.B);
    if (!payable(accountA) || !payable(accountB)) return markWaiting(io);
  } catch {
    return markWaiting(io);
  }

  const record = await io.submit();
  const retained: AllowanceRecord[] = [];
  const decision = retainAllowanceFailure({
    allowanceTinybars: ALLOWANCE_TINYBARS,
    attemptedTinybars: ATTEMPT_TINYBARS,
    submit: () => record,
    retain: (item) => retained.push(item),
  });
  io.saveStatus(upsertSeq(io.statusText(), 7, `seq 7 failed ${decision.transactionId} ${decision.status}`));
  return { transactionId: decision.transactionId, status: decision.status };
}

function realAllowanceIo(): AllowanceIo {
  return {
    env: process.env,
    statusText: readStatusFile,
    saveStatus: writeStatusFile,
    filesExist: testnetKeyFilesExist,
    mirrorAccount: readMirrorAccount,
    submit: submitAllowanceExcess,
  };
}

async function submitAllowanceExcess(): Promise<AllowanceRecord> {
  gate({ HEDERA_NETWORK: process.env.HEDERA_NETWORK });
  await assertKeyMatches("A");
  await assertKeyMatches("B");
  if (await accountIsHollow(ACCOUNTS.B)) {
    await transferTinybar("B", "A", 1n);
  }
  await approveOneTinybar();
  return spendTwoTinybars();
}

async function assertKeyMatches(which: "A" | "B"): Promise<void> {
  const derived = loadTestnetPrivateKey(which).publicKey.toEvmAddress().toLowerCase().replace(/^0x/, "");
  const onMirror = await mirrorEvmAddress(ACCOUNTS[which]);
  if (onMirror === null || onMirror !== derived) throw new Error("testnet key does not match the account");
}

async function transferTinybar(from: "A" | "B", to: "A" | "B", tinybars: bigint): Promise<void> {
  assertRoom(from, tinybars + MAX_FEE_TINYBARS);
  const responseId = await withClient(from, async (client) => {
    const amount = Hbar.fromTinybars(tinybars.toString());
    const response = await new TransferTransaction()
      .addHbarTransfer(ACCOUNTS[from], amount.negated())
      .addHbarTransfer(ACCOUNTS[to], amount)
      .setMaxTransactionFee(Hbar.fromTinybars(MAX_FEE_TINYBARS.toString()))
      .execute(client);
    const receipt = await response.getReceipt(client);
    const status = receipt.status.toString();
    if (status !== "SUCCESS") throw new Error(`account completion failed: ${status}`);
    return response.transactionId.toString();
  });
  await recordDebit(from, responseId);
}

async function approveOneTinybar(): Promise<void> {
  assertRoom("A", MAX_FEE_TINYBARS);
  const transactionId = await withClient("A", async (client) => {
    const response = await new AccountAllowanceApproveTransaction()
      .approveHbarAllowance(ACCOUNTS.A, ACCOUNTS.B, Hbar.fromTinybars(ALLOWANCE_TINYBARS.toString()))
      .setMaxTransactionFee(Hbar.fromTinybars(MAX_FEE_TINYBARS.toString()))
      .execute(client);
    const receipt = await response.getReceipt(client);
    const status = receipt.status.toString();
    if (status !== "SUCCESS") throw new Error(`allowance approval failed: ${status}`);
    return response.transactionId.toString();
  });
  await recordDebit("A", transactionId);
}

async function spendTwoTinybars(): Promise<AllowanceRecord> {
  assertRoom("B", ATTEMPT_TINYBARS + MAX_FEE_TINYBARS);
  const record = await withClient("B", async (client) => {
    const amount = Hbar.fromTinybars(ATTEMPT_TINYBARS.toString());
    const response = await new TransferTransaction()
      .addApprovedHbarTransfer(ACCOUNTS.A, amount.negated())
      .addHbarTransfer(ACCOUNTS.B, amount)
      .setMaxTransactionFee(Hbar.fromTinybars(MAX_FEE_TINYBARS.toString()))
      .execute(client);
    const transactionId = response.transactionId.toString();
    try {
      const receipt = await response.getReceipt(client);
      return { transactionId, status: receipt.status.toString() };
    } catch (error) {
      return { transactionId, status: failureStatus(error) };
    }
  });
  await recordDebit("B", record.transactionId);
  return record;
}

async function withClient<T>(which: "A" | "B", run: (client: Client) => Promise<T>): Promise<T> {
  const client = Client.forTestnet();
  try {
    client.setOperator(AccountId.fromString(ACCOUNTS[which]), loadTestnetPrivateKey(which));
    return await run(client);
  } finally {
    client.close();
  }
}

function assertRoom(which: "A" | "B", nextTinybars: bigint): void {
  if (!withinSpendCap(readStatusFile(), which, nextTinybars)) throw new Error("spend cap reached");
}

async function recordDebit(which: "A" | "B", transactionId: string): Promise<void> {
  try {
    const debit = await payerDebit(ACCOUNTS[which], transactionId);
    writeStatusFile(addSpend(readStatusFile(), which, debit));
  } catch {
    writeStatusFile(addSpend(readStatusFile(), which, MAX_FEE_TINYBARS));
  }
}

function payable(account: MirrorAccount): boolean {
  return account.found && account.balance !== null && account.balance > 0n;
}

function markWaiting(io: AllowanceIo): { waiting: true } {
  io.saveStatus(upsertSeq(io.statusText(), 7, "seq 7 waiting"));
  return { waiting: true };
}

function failureStatus(error: unknown): string {
  if (error && typeof error === "object" && "status" in error) {
    const status = (error as { status?: { toString?: () => string } }).status;
    if (status && typeof status.toString === "function") return status.toString();
  }
  if (error instanceof Error) return error.name;
  return "unknown";
}
