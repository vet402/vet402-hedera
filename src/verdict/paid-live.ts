import { AccountId, Client, Hbar, TransferTransaction } from "@hiero-ledger/sdk";
import { gate } from "../boot/network.ts";
import {
  ACCOUNTS,
  loadTestnetPrivateKey,
  mirrorEvmAddress,
  payerDebit,
  readMirrorAccount,
  testnetKeyFilesExist,
  type MirrorAccount,
} from "../live/testnet.ts";
import { addSpend, readStatusFile, seqLine, upsertSeq, withinSpendCap, writeStatusFile } from "../live/status.ts";

const PAYMENT_TINYBARS = 100_000n;
const MAX_FEE_TINYBARS = 100_000_000n;

export type PaidLiveIo = {
  env: { HEDERA_NETWORK?: string };
  statusText: () => string;
  saveStatus: (text: string) => void;
  filesExist: () => { A: boolean; B: boolean };
  mirrorAccount: (accountId: string) => Promise<MirrorAccount>;
  pay: () => Promise<string>;
};

export async function runPaidVerdictPayment(
  io: PaidLiveIo = realPaidLiveIo(),
): Promise<{ waiting: true } | { transactionId: string }> {
  gate(io.env);

  const existing = seqLine(io.statusText(), 4);
  if (existing?.startsWith("seq 4 tx ")) {
    return { transactionId: existing.slice("seq 4 tx ".length).trim() };
  }

  const files = io.filesExist();
  if (!files.A || !files.B) return markWaiting(io);

  let accountA: MirrorAccount;
  let accountB: MirrorAccount;
  try {
    accountA = await io.mirrorAccount(ACCOUNTS.A);
    accountB = await io.mirrorAccount(ACCOUNTS.B);
  } catch {
    return markWaiting(io);
  }
  if (!payable(accountA) || !payable(accountB)) return markWaiting(io);

  const transactionId = await io.pay();
  io.saveStatus(upsertSeq(io.statusText(), 4, `seq 4 tx ${transactionId}`));
  return { transactionId };
}

function realPaidLiveIo(): PaidLiveIo {
  return {
    env: process.env,
    statusText: readStatusFile,
    saveStatus: writeStatusFile,
    filesExist: testnetKeyFilesExist,
    mirrorAccount: readMirrorAccount,
    pay: sendTestnetPayment,
  };
}

async function sendTestnetPayment(): Promise<string> {
  gate({ HEDERA_NETWORK: process.env.HEDERA_NETWORK });
  if (!withinSpendCap(readStatusFile(), "A", PAYMENT_TINYBARS + MAX_FEE_TINYBARS)) {
    throw new Error("spend cap reached");
  }

  const privateKey = loadTestnetPrivateKey("A");
  const derived = privateKey.publicKey.toEvmAddress().toLowerCase().replace(/^0x/, "");
  const onMirror = await mirrorEvmAddress(ACCOUNTS.A);
  if (onMirror === null || onMirror !== derived) {
    throw new Error("testnet key does not match the account");
  }

  const client = Client.forTestnet();
  try {
    client.setOperator(AccountId.fromString(ACCOUNTS.A), privateKey);
    const amount = Hbar.fromTinybars(PAYMENT_TINYBARS.toString());
    const response = await new TransferTransaction()
      .addHbarTransfer(ACCOUNTS.A, amount.negated())
      .addHbarTransfer(ACCOUNTS.B, amount)
      .setMaxTransactionFee(Hbar.fromTinybars(MAX_FEE_TINYBARS.toString()))
      .execute(client);
    const receipt = await response.getReceipt(client);
    const status = receipt.status.toString();
    if (status !== "SUCCESS") throw new Error(`payment failed: ${status}`);
    const transactionId = response.transactionId.toString();
    let debit = PAYMENT_TINYBARS;
    try {
      debit = await payerDebit(ACCOUNTS.A, transactionId);
    } catch {
      debit = PAYMENT_TINYBARS;
    }
    writeStatusFile(addSpend(readStatusFile(), "A", debit));
    return transactionId;
  } catch (error) {
    if (error instanceof Error && error.message.startsWith("payment failed:")) throw error;
    if (error instanceof Error && error.message === "spend cap reached") throw error;
    if (error instanceof Error && error.message === "testnet key does not match the account") throw error;
    throw new Error(`payment failed: ${failureStatus(error)}`);
  } finally {
    client.close();
  }
}

function payable(account: MirrorAccount): boolean {
  return account.found && account.balance !== null && account.balance > 0n;
}

function markWaiting(io: PaidLiveIo): { waiting: true } {
  io.saveStatus(upsertSeq(io.statusText(), 4, "seq 4 waiting"));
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
