import {
  AccountId,
  Client,
  ContractExecuteTransaction,
  ContractFunctionParameters,
  Hbar,
  PrivateKey,
} from "@hiero-ledger/sdk";
import { keccak_256 } from "@noble/hashes/sha3.js";
import { secp256k1 } from "@noble/curves/secp256k1.js";
import BigNumber from "bignumber.js";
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
import { addSpend, readStatusFile, withinSpendCap, writeStatusFile } from "../live/status.ts";

const REGISTER_GAS = 400_000;
const MAX_FEE_TINYBARS = 200_000_000n;
const MIRROR = "https://testnet.mirrornode.hedera.com/api/v1";
const BALANCE_OF = "70a08231";

export type FeedbackAuthFields = {
  agentId: bigint;
  clientAddress: string;
  indexLimit: bigint;
  expiry: bigint;
  chainId: bigint;
  registry: string;
  signerAddress: string;
};

export type FeedbackCall = {
  agentId: bigint;
  score: number;
  tag1: string;
  tag2: string;
  feedbackUri: string;
  feedbackHash: string;
  feedbackAuth: Uint8Array;
};

export type RegisterIo = {
  env: { HEDERA_NETWORK?: string };
  statusText: () => string;
  saveStatus: (text: string) => void;
  filesExist: () => { A: boolean; B: boolean };
  mirrorAccount: (accountId: string) => Promise<MirrorAccount>;
  ownedAgent: () => Promise<{ transactionId: string; agentId: bigint } | null>;
  submit: () => Promise<{ transactionId: string; agentId: bigint }>;
};

export function registerCallData(): Uint8Array {
  return new ContractFunctionParameters()._build("register");
}

export function feedbackCallData(call: FeedbackCall): Uint8Array {
  return new ContractFunctionParameters()
    .addUint256(new BigNumber(call.agentId.toString()))
    .addUint8(call.score)
    .addBytes32(bytes32(call.tag1))
    .addBytes32(bytes32(call.tag2))
    .addString(call.feedbackUri)
    .addBytes32(bytes32(call.feedbackHash))
    .addBytes(call.feedbackAuth)
    ._build("giveFeedback");
}

export function signFeedbackAuth(privateKey: PrivateKey, fields: FeedbackAuthFields): Uint8Array {
  const head = authHead(fields);
  const signature = signDigest(privateKey, ethSignedDigest(head));
  const auth = new Uint8Array(head.length + signature.length);
  auth.set(head, 0);
  auth.set(signature, head.length);
  return auth;
}

export function hashScanTransactionUrl(transactionId: string): string {
  const at = transactionId.indexOf("@");
  const dot = transactionId.indexOf(".", at);
  const account = transactionId.slice(0, at);
  const seconds = transactionId.slice(at + 1, dot);
  const nanos = transactionId.slice(dot + 1);
  return `https://hashscan.io/testnet/transaction/${account}-${seconds}-${nanos}`;
}

export function registerStatusLine(transactionId: string, agentId: bigint): string {
  return `seq 11b register ${transactionId} agent ${agentId} ${hashScanTransactionUrl(transactionId)}`;
}

export function feedbackStatusLine(transactionId: string): string {
  return `seq 11b feedback ${transactionId} ${hashScanTransactionUrl(transactionId)}`;
}

export function appendLine(text: string, line: string): string {
  const rows = text.split("\n").filter((row) => row.length > 0);
  if (!rows.includes(line)) rows.push(line);
  return `${rows.join("\n")}\n`;
}

export function recordedRegister(text: string): { transactionId: string; agentId: bigint } | null {
  for (const row of text.split("\n")) {
    const match = /^seq 11b register (\S+) agent (\d+) https:\/\/hashscan\.io\/testnet\/transaction\/\S+$/.exec(row);
    if (!match) continue;
    return { transactionId: match[1], agentId: BigInt(match[2]) };
  }
  return null;
}

export async function runRegister(
  io: RegisterIo,
): Promise<{ waiting: true } | { transactionId: string; agentId: bigint }> {
  gate(io.env);

  const recorded = recordedRegister(io.statusText());
  if (recorded) return recorded;
  if (!io.filesExist().A || !io.filesExist().B) return { waiting: true };

  try {
    const account = await io.mirrorAccount(ACCOUNTS.A);
    if (!payable(account)) return { waiting: true };
  } catch {
    return { waiting: true };
  }

  const owned = await io.ownedAgent();
  if (owned) return owned;

  const created = await io.submit();
  io.saveStatus(appendLine(io.statusText(), registerStatusLine(created.transactionId, created.agentId)));
  return created;
}

export function liveRegisterIo(identity: { contractId: string; evmAddress: string }): RegisterIo {
  return {
    env: process.env,
    statusText: readStatusFile,
    saveStatus: writeStatusFile,
    filesExist: testnetKeyFilesExist,
    mirrorAccount: readMirrorAccount,
    ownedAgent: () => ownedAgent(identity),
    submit: () => executeRegister(identity.contractId),
  };
}

export async function executeFeedback(contractId: string, parameters: Uint8Array): Promise<string> {
  const sent = await executeContract("feedback", "B", contractId, 500_000, parameters);
  return sent.transactionId;
}

async function executeRegister(contractId: string): Promise<{ transactionId: string; agentId: bigint }> {
  const sent = await executeContract("register", "A", contractId, REGISTER_GAS, registerCallData());
  if (sent.uint256 === null) throw new Error("register result is missing");
  return { transactionId: sent.transactionId, agentId: sent.uint256 };
}

async function executeContract(
  kind: "register" | "feedback",
  which: "A" | "B",
  contractId: string,
  gas: number,
  parameters: Uint8Array,
): Promise<{ transactionId: string; uint256: bigint | null }> {
  gate({ HEDERA_NETWORK: process.env.HEDERA_NETWORK });
  if (!withinSpendCap(readStatusFile(), which, MAX_FEE_TINYBARS)) throw new Error("spend cap reached");

  const privateKey = loadTestnetPrivateKey(which);
  const derived = privateKey.publicKey.toEvmAddress().toLowerCase().replace(/^0x/, "");
  const onMirror = await mirrorEvmAddress(ACCOUNTS[which]);
  if (onMirror === null || onMirror !== derived) throw new Error("testnet key does not match the account");

  const client = Client.forTestnet();
  try {
    client.setOperator(AccountId.fromString(ACCOUNTS[which]), privateKey);
    const response = await new ContractExecuteTransaction()
      .setContractId(contractId)
      .setGas(gas)
      .setFunctionParameters(parameters)
      .setMaxTransactionFee(Hbar.fromTinybars(MAX_FEE_TINYBARS.toString()))
      .execute(client);
    const receipt = await response.getReceipt(client);
    if (receipt.status.toString() !== "SUCCESS") {
      throw new Error(`${kind} failed: ${receipt.status.toString()}`);
    }
    const record = await response.getRecord(client);
    const transactionId = response.transactionId.toString();
    await recordDebit(which, transactionId);
    return { transactionId, uint256: uint256Result(record.contractFunctionResult) };
  } catch (error) {
    if (error instanceof Error && kept(error.message)) throw error;
    throw new Error(`${kind} failed: ${failureStatus(error)}`);
  } finally {
    client.close();
  }
}

async function ownedAgent(identity: {
  contractId: string;
  evmAddress: string;
}): Promise<{ transactionId: string; agentId: bigint } | null> {
  const recorded = recordedRegister(readStatusFile());
  if (recorded) return recorded;
  const evm = await mirrorEvmAddress(ACCOUNTS.A);
  if (evm === null) return null;
  const balance = await balanceOf(identity.evmAddress, evm);
  if (balance === 0n) return null;
  throw new Error("agent id is missing");
}

async function balanceOf(contractEvm: string, evmAddress: string): Promise<bigint> {
  const data = `0x${BALANCE_OF}${evmAddress.toLowerCase().replace(/^0x/, "").padStart(64, "0")}`;
  const response = await fetch(`${MIRROR}/contracts/call`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ to: contractEvm, data }),
  });
  if (!response.ok) throw new Error("mirror unavailable");
  const body = (await response.json()) as { result?: unknown };
  if (typeof body.result !== "string" || !/^0x[0-9a-fA-F]+$/.test(body.result)) {
    throw new Error("mirror unavailable");
  }
  return BigInt(body.result);
}

async function recordDebit(which: "A" | "B", transactionId: string): Promise<void> {
  try {
    const debit = await payerDebit(ACCOUNTS[which], transactionId);
    writeStatusFile(addSpend(readStatusFile(), which, debit));
  } catch {
    writeStatusFile(addSpend(readStatusFile(), which, MAX_FEE_TINYBARS));
  }
}

function uint256Result(result: { asBytes: () => Uint8Array; getUint256: (index?: number) => BigNumber } | null): bigint | null {
  if (!result || result.asBytes().length < 32) return null;
  return BigInt(result.getUint256(0).toFixed(0));
}

function authHead(fields: FeedbackAuthFields): Uint8Array {
  const words = [
    fields.agentId,
    BigInt(fields.clientAddress),
    fields.indexLimit,
    fields.expiry,
    fields.chainId,
    BigInt(fields.registry),
    BigInt(fields.signerAddress),
  ];
  const head = new Uint8Array(224);
  words.forEach((value, index) => head.set(word(value), index * 32));
  return head;
}

function ethSignedDigest(head: Uint8Array): Uint8Array {
  const payloadHash = keccak_256(head);
  const prefix = new TextEncoder().encode("\x19Ethereum Signed Message:\n32");
  const framed = new Uint8Array(prefix.length + payloadHash.length);
  framed.set(prefix, 0);
  framed.set(payloadHash, prefix.length);
  return keccak_256(framed);
}

function signDigest(privateKey: PrivateKey, digest: Uint8Array): Uint8Array {
  const secret = new Uint8Array(privateKey.toBytesRaw());
  try {
    const compact = secp256k1.sign(digest, secret, { prehash: false });
    const pub = secp256k1.getPublicKey(secret, false);
    let recovery = -1;
    for (let bit = 0; bit < 2; bit += 1) {
      try {
        const candidate = secp256k1.Signature.fromBytes(compact, "compact").addRecoveryBit(bit);
        if (equalBytes(candidate.recoverPublicKey(digest).toBytes(false), pub)) {
          recovery = bit;
          break;
        }
      } catch {
        // The other recovery bit is tried next.
      }
    }
    if (recovery < 0) throw new Error("signature recovery failed");
    const signature = new Uint8Array(65);
    signature.set(compact, 0);
    signature[64] = recovery + 27;
    return signature;
  } finally {
    secret.fill(0);
  }
}

function word(value: bigint): Uint8Array {
  const out = new Uint8Array(32);
  let rest = value;
  for (let index = 31; index >= 0; index -= 1) {
    out[index] = Number(rest & 0xffn);
    rest >>= 8n;
  }
  return out;
}

function bytes32(value: string): Uint8Array {
  const body = value.toLowerCase().replace(/^0x/, "");
  const out = new Uint8Array(32);
  for (let index = 0; index < 32; index += 1) {
    out[index] = Number.parseInt(body.slice(index * 2, index * 2 + 2), 16);
  }
  return out;
}

function payable(account: MirrorAccount): boolean {
  return account.found && account.balance !== null && account.balance > 0n;
}

function equalBytes(left: Uint8Array, right: Uint8Array): boolean {
  if (left.length !== right.length) return false;
  for (let index = 0; index < left.length; index += 1) {
    if (left[index] !== right[index]) return false;
  }
  return true;
}

function kept(message: string): boolean {
  return (
    message.startsWith("register failed:") ||
    message.startsWith("feedback failed:") ||
    message === "spend cap reached" ||
    message === "testnet key does not match the account" ||
    message === "register result is missing" ||
    message === "signature recovery failed"
  );
}

function failureStatus(error: unknown): string {
  if (error && typeof error === "object" && "status" in error) {
    const status = (error as { status?: { toString?: () => string } }).status;
    if (status && typeof status.toString === "function") {
      const text = status.toString();
      const detail = error instanceof Error ? error.message : "";
      return detail && !detail.includes(text) ? `${text} ${detail}` : text;
    }
  }
  if (error instanceof Error) return error.message;
  return "unknown";
}
