import { AccountId, Client, Hbar, TopicCreateTransaction, TopicMessageSubmitTransaction } from "@hiero-ledger/sdk";
import { gate } from "../boot/network.ts";
import { encodeMessage, fixtureMessages, TOPIC_MEMO, topicCreateSpec } from "./topic.ts";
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

const SELLER = "https://fixture.example/seller";
const TOPIC_MAX_FEE = 200_000_000n;
const MESSAGE_MAX_FEE = 100_000_000n;

export type TopicView = {
  topicId: string;
  memo: string;
  adminKey: null | "present";
  submitKeyPresent: boolean;
  messageCount: number;
};

export type TopicIo = {
  env: { HEDERA_NETWORK?: string };
  statusText: () => string;
  saveStatus: (text: string) => void;
  filesExist: () => { A: boolean; B: boolean };
  mirrorAccount: (accountId: string) => Promise<MirrorAccount>;
  createAndSubmit: () => Promise<TopicView>;
  readTopic: (topicId: string) => Promise<TopicView>;
};

export async function runTopicAudit(io: TopicIo = realTopicIo()): Promise<{ waiting: true } | TopicView> {
  gate(io.env);

  const existing = seqLine(io.statusText(), 8);
  if (existing?.startsWith("seq 8 topic ")) {
    return io.readTopic(existing.slice("seq 8 topic ".length).trim());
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

  const view = await io.createAndSubmit();
  io.saveStatus(upsertSeq(io.statusText(), 8, `seq 8 topic ${view.topicId}`));
  return view;
}

function realTopicIo(): TopicIo {
  return {
    env: process.env,
    statusText: readStatusFile,
    saveStatus: writeStatusFile,
    filesExist: testnetKeyFilesExist,
    mirrorAccount: readMirrorAccount,
    createAndSubmit,
    readTopic,
  };
}

async function createAndSubmit(): Promise<TopicView> {
  gate({ HEDERA_NETWORK: process.env.HEDERA_NETWORK });
  const spec = topicCreateSpec("vet402");
  if (spec.adminKey !== null || spec.memo !== TOPIC_MEMO) throw new Error("topic spec drifted");

  const privateKey = loadTestnetPrivateKey("A");
  const derived = privateKey.publicKey.toEvmAddress().toLowerCase().replace(/^0x/, "");
  const onMirror = await mirrorEvmAddress(ACCOUNTS.A);
  if (onMirror === null || onMirror !== derived) throw new Error("testnet key does not match the account");

  assertRoom(TOPIC_MAX_FEE);
  const client = Client.forTestnet();
  let topicId = "";
  try {
    client.setOperator(AccountId.fromString(ACCOUNTS.A), privateKey);
    const created = await new TopicCreateTransaction()
      .setTopicMemo(spec.memo)
      .setSubmitKey(privateKey.publicKey)
      .setMaxTransactionFee(Hbar.fromTinybars(TOPIC_MAX_FEE.toString()))
      .execute(client);
    const receipt = await created.getReceipt(client);
    if (receipt.status.toString() !== "SUCCESS" || receipt.topicId === null) {
      throw new Error(`topic create failed: ${receipt.status.toString()}`);
    }
    topicId = receipt.topicId.toString();
    writeStatusFile(upsertSeq(readStatusFile(), 8, `seq 8 topic ${topicId}`));
    await recordDebit(created.transactionId.toString());

    for (const message of fixtureMessages(SELLER)) {
      assertRoom(MESSAGE_MAX_FEE);
      const submitted = await new TopicMessageSubmitTransaction()
        .setTopicId(topicId)
        .setMessage(encodeMessage(message))
        .setMaxTransactionFee(Hbar.fromTinybars(MESSAGE_MAX_FEE.toString()))
        .execute(client);
      const messageReceipt = await submitted.getReceipt(client);
      if (messageReceipt.status.toString() !== "SUCCESS") {
        throw new Error(`topic message failed: ${messageReceipt.status.toString()}`);
      }
      await recordDebit(submitted.transactionId.toString());
    }
  } finally {
    client.close();
  }

  return readTopic(topicId);
}

async function readTopic(topicId: string): Promise<TopicView> {
  for (let attempt = 0; attempt < 40; attempt += 1) {
    const view = await fetchTopic(topicId);
    if (view && view.memo === TOPIC_MEMO && view.messageCount >= 6) return view;
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  const last = await fetchTopic(topicId);
  if (!last) throw new Error("topic is not on the mirror");
  return last;
}

async function fetchTopic(topicId: string): Promise<TopicView | null> {
  const topicResponse = await fetch(`https://testnet.mirrornode.hedera.com/api/v1/topics/${topicId}`);
  if (topicResponse.status === 404) return null;
  if (!topicResponse.ok) throw new Error("mirror unavailable");
  const topic = (await topicResponse.json()) as {
    memo?: unknown;
    admin_key?: unknown;
    submit_key?: unknown;
  };
  const messagesResponse = await fetch(
    `https://testnet.mirrornode.hedera.com/api/v1/topics/${topicId}/messages?limit=100`,
  );
  if (!messagesResponse.ok) throw new Error("mirror unavailable");
  const messages = (await messagesResponse.json()) as { messages?: unknown[] };
  return {
    topicId,
    memo: typeof topic.memo === "string" ? topic.memo : "",
    adminKey: topic.admin_key == null ? null : "present",
    submitKeyPresent: topic.submit_key != null,
    messageCount: Array.isArray(messages.messages) ? messages.messages.length : 0,
  };
}

function assertRoom(nextTinybars: bigint): void {
  if (!withinSpendCap(readStatusFile(), "A", nextTinybars)) throw new Error("spend cap reached");
}

async function recordDebit(transactionId: string): Promise<void> {
  try {
    const debit = await payerDebit(ACCOUNTS.A, transactionId);
    writeStatusFile(addSpend(readStatusFile(), "A", debit));
  } catch {
    writeStatusFile(addSpend(readStatusFile(), "A", MESSAGE_MAX_FEE));
  }
}

function payable(account: MirrorAccount): boolean {
  return account.found && account.balance !== null && account.balance > 0n;
}

function markWaiting(io: TopicIo): { waiting: true } {
  io.saveStatus(upsertSeq(io.statusText(), 8, "seq 8 waiting"));
  return { waiting: true };
}
