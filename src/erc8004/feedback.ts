import { gate } from "../boot/network.ts";
import { ACCOUNTS, loadTestnetPrivateKey, mirrorEvmAddress, readMirrorAccount, testnetKeyFilesExist, type MirrorAccount } from "../live/testnet.ts";
import { readStatusFile, seqLine, upsertSeq, writeStatusFile } from "../live/status.ts";
import {
  appendLine,
  executeFeedback,
  feedbackCallData,
  feedbackStatusLine,
  liveRegisterIo,
  runRegister,
  signFeedbackAuth,
} from "./register.ts";

export const IDENTITY_CONTRACT = {
  contractId: "0.0.7098846",
  evmAddress: "0x4c74ebd72921d537159ed2053f46c12a7d8e5923",
} as const;

export const REPUTATION_CONTRACT = {
  contractId: "0.0.7098848",
  evmAddress: "0xc565edcba77e3abeade40bfd6cf6bf583b3293e0",
} as const;

const TESTNET_CHAIN_ID = 296n;
const GIVE_FEEDBACK_TYPES = ["uint256", "uint8", "bytes32", "bytes32", "string", "bytes32", "bytes"] as const;
const AUTH_HEAD_BYTES = 224;
const MIN_AUTH_BYTES = 289;
const BALANCE_OF = "70a08231";
const MIRROR = "https://testnet.mirrornode.hedera.com/api/v1";
const HASHSCAN_VERIFIER = "https://sourcify.dev/server/v2/contract/296/";
const DELIVERY_TOPIC = "0.0.11716583";
const GET_LAST_INDEX = "f2d81759";

export const DELIVERY_SCORE_RULE =
  "If delivered is true and the verdict is ALLOW, the score is 100. If delivered is false, the score is 0. Any other result scores 50.";

export const FEEDBACK_URI =
  "https://raw.githubusercontent.com/vet402/vet402-hedera/main/docs/agentic-markets-2026/erc8004/feedback-delivery.json";

export function scoreFromDelivery(delivered: boolean, verdict: string): number {
  if (delivered === false) return 0;
  if (delivered === true && verdict === "ALLOW") return 100;
  return 50;
}

export type PublishedContract = {
  contractId: string;
  evmAddress: string;
};

export type FeedbackInput = {
  agentId: bigint;
  clientAddress: string;
  score: number;
  tag1: string;
  tag2: string;
  feedbackUri: string;
  feedbackHash: string;
  feedbackAuth: string;
};

export type VerifiedProxy = {
  address?: string;
  proxyResolution?: {
    isProxy?: boolean;
    implementations?: Array<{ name?: string; address?: string }>;
  };
  implementationAbi?: unknown;
};

export type FeedbackIo = {
  env: { HEDERA_NETWORK?: string };
  statusText: () => string;
  saveStatus: (text: string) => void;
  filesExist: () => { A: boolean; B: boolean };
  mirrorAccount: (accountId: string) => Promise<MirrorAccount>;
  mirrorContract: (contractId: string) => Promise<PublishedContract | null>;
  verifiedAbi: () => Promise<unknown>;
  canSubmit: () => Promise<boolean>;
  submit: () => Promise<string>;
};

export function publishedContractsMatch(
  identity: PublishedContract | null,
  reputation: PublishedContract | null,
): boolean {
  if (!identity || !reputation) return false;
  return (
    identity.contractId === IDENTITY_CONTRACT.contractId &&
    sameAddress(identity.evmAddress, IDENTITY_CONTRACT.evmAddress) &&
    reputation.contractId === REPUTATION_CONTRACT.contractId &&
    sameAddress(reputation.evmAddress, REPUTATION_CONTRACT.evmAddress)
  );
}

export function reputationAbiAligns(abi: unknown): boolean {
  if (!Array.isArray(abi)) return false;
  return abi.some((item) => {
    if (!item || typeof item !== "object") return false;
    const fn = item as { type?: unknown; name?: unknown; stateMutability?: unknown; inputs?: unknown };
    if (fn.type !== "function" || fn.name !== "giveFeedback" || fn.stateMutability !== "nonpayable") return false;
    if (!Array.isArray(fn.inputs)) return false;
    const types = fn.inputs.map((input) =>
      input && typeof input === "object" && "type" in input ? (input as { type?: unknown }).type : undefined,
    );
    return GIVE_FEEDBACK_TYPES.every((type, index) => types[index] === type) && types.length === GIVE_FEEDBACK_TYPES.length;
  });
}

export function implementationAbi(payload: VerifiedProxy): unknown {
  const implementation = payload.proxyResolution?.implementations?.[0];
  if (!sameAddress(payload.address, REPUTATION_CONTRACT.evmAddress)) return null;
  if (payload.proxyResolution?.isProxy !== true) return null;
  if (implementation?.name !== "ReputationRegistryUpgradeable") return null;
  if (!reputationAbiAligns(payload.implementationAbi)) return null;
  return payload.implementationAbi;
}

export async function readVerifiedReputationAbi(fetchImpl: typeof fetch): Promise<unknown> {
  const proxyResponse = await fetchImpl(
    `${HASHSCAN_VERIFIER}${REPUTATION_CONTRACT.evmAddress}?fields=proxyResolution`,
  );
  if (!proxyResponse.ok) return null;
  const proxy = (await proxyResponse.json()) as VerifiedProxy;
  const implementation = proxy.proxyResolution?.implementations?.[0];
  if (typeof implementation?.address !== "string") return null;
  const abiResponse = await fetchImpl(`${HASHSCAN_VERIFIER}${implementation.address}?fields=abi`);
  if (!abiResponse.ok) return null;
  const body = (await abiResponse.json()) as { abi?: unknown };
  return implementationAbi({ ...proxy, implementationAbi: body.abi });
}

export function inspectFeedbackInput(input: FeedbackInput): void {
  if (!Number.isInteger(input.score) || input.score < 0 || input.score > 100) {
    throw new Error("score>100");
  }
  if (input.feedbackUri.trim() === "") throw new Error("feedbackUri is empty");
  for (const field of [input.tag1, input.tag2, input.feedbackHash]) {
    if (!/^0x[0-9a-fA-F]{64}$/.test(field)) throw new Error("bytes32 is required");
  }
  const auth = hexBytes(input.feedbackAuth);
  if (auth === null || auth.length < MIN_AUTH_BYTES) throw new Error("Invalid auth length");
  const decodedAgent = word(auth, 0);
  const decodedClient = addressAt(auth, 1);
  const indexLimit = word(auth, 2);
  const expiry = word(auth, 3);
  const chainId = word(auth, 4);
  const registry = addressAt(auth, 5);
  if (decodedAgent !== input.agentId) throw new Error("AgentId mismatch");
  if (!sameAddress(decodedClient, input.clientAddress)) throw new Error("Client mismatch");
  if (indexLimit < 1n || indexLimit > 0xffffffffffffffffn) throw new Error("IndexLimit exceeded");
  if (expiry === 0n) throw new Error("Auth expired");
  if (chainId !== TESTNET_CHAIN_ID) throw new Error("ChainId mismatch");
  if (!sameAddress(registry, IDENTITY_CONTRACT.evmAddress)) throw new Error("Registry mismatch");
  if (addressAt(auth, 6) === "0x0000000000000000000000000000000000000000") {
    throw new Error("Signer not authorized");
  }
  if (auth.length < AUTH_HEAD_BYTES) throw new Error("Invalid auth length");
}

export function feedbackRolesReady(ownedByA: bigint, ownedByB: bigint): boolean {
  return (ownedByA > 0n) !== (ownedByB > 0n);
}

export async function runFeedback(io: FeedbackIo = realFeedbackIo()): Promise<{ waiting: true } | { transactionId: string }> {
  gate(io.env);

  const existing = seqLine(io.statusText(), 11);
  if (existing?.startsWith("seq 11 tx ")) {
    return { transactionId: existing.slice("seq 11 tx ".length).trim() };
  }

  let identity: PublishedContract | null;
  let reputation: PublishedContract | null;
  try {
    identity = await io.mirrorContract(IDENTITY_CONTRACT.contractId);
    reputation = await io.mirrorContract(REPUTATION_CONTRACT.contractId);
  } catch {
    return markWaiting(io);
  }
  if (!publishedContractsMatch(identity, reputation)) return markWaiting(io);

  let abi: unknown;
  try {
    abi = await io.verifiedAbi();
  } catch {
    return markWaiting(io);
  }
  if (!reputationAbiAligns(abi)) return markWaiting(io);

  if (!io.filesExist().A || !io.filesExist().B) return markWaiting(io);

  try {
    const accountA = await io.mirrorAccount(ACCOUNTS.A);
    const accountB = await io.mirrorAccount(ACCOUNTS.B);
    if (!payable(accountA) || !payable(accountB)) return markWaiting(io);
  } catch {
    return markWaiting(io);
  }

  let ready = false;
  try {
    ready = await io.canSubmit();
  } catch {
    return markWaiting(io);
  }
  if (!ready) return markWaiting(io);

  const transactionId = await io.submit();
  io.saveStatus(upsertSeq(io.statusText(), 11, `seq 11 tx ${transactionId}`));
  return { transactionId };
}

function realFeedbackIo(): FeedbackIo {
  return {
    env: process.env,
    statusText: readStatusFile,
    saveStatus: writeStatusFile,
    filesExist: testnetKeyFilesExist,
    mirrorAccount: readMirrorAccount,
    mirrorContract: readPublishedContract,
    verifiedAbi: () => readVerifiedReputationAbi(fetch),
    canSubmit: feedbackCanBeSubmitted,
    submit: submitPreparedFeedback,
  };
}

async function readPublishedContract(contractId: string): Promise<PublishedContract | null> {
  const response = await fetch(`${MIRROR}/contracts/${contractId}`);
  if (response.status === 404) return null;
  if (!response.ok) throw new Error("mirror unavailable");
  const body = (await response.json()) as { contract_id?: unknown; evm_address?: unknown };
  if (typeof body.contract_id !== "string" || typeof body.evm_address !== "string") return null;
  return { contractId: body.contract_id, evmAddress: body.evm_address };
}

async function feedbackCanBeSubmitted(): Promise<boolean> {
  const [evmA, evmB] = await Promise.all([mirrorEvmAddress(ACCOUNTS.A), mirrorEvmAddress(ACCOUNTS.B)]);
  if (evmA === null || evmB === null) return false;
  const [ownedA, ownedB] = await Promise.all([identityBalance(evmA), identityBalance(evmB)]);
  return ownedA === 0n || ownedB === 0n;
}

export async function submitPreparedFeedback(): Promise<string> {
  gate({ HEDERA_NETWORK: process.env.HEDERA_NETWORK });
  const registered = await runRegister(liveRegisterIo(IDENTITY_CONTRACT));
  if ("waiting" in registered) throw new Error("register waiting");

  const ownerKey = loadTestnetPrivateKey("A");
  const signer = `0x${ownerKey.publicKey.toEvmAddress().toLowerCase().replace(/^0x/, "")}`;
  const evmB = await mirrorEvmAddress(ACCOUNTS.B);
  if (evmB === null) throw new Error("mirror unavailable");
  const clientAddress = `0x${evmB}`;
  const tag = `0x${"11".repeat(32)}`;
  const lastIndex = await feedbackLastIndex(registered.agentId, clientAddress);
  if (lastIndex >= 2n) throw new Error("feedback already stored");
  const indexLimit = lastIndex + 1n;
  const auth = signFeedbackAuth(ownerKey, {
    agentId: registered.agentId,
    clientAddress,
    indexLimit,
    expiry: 2_000_000_000n,
    chainId: TESTNET_CHAIN_ID,
    registry: IDENTITY_CONTRACT.evmAddress,
    signerAddress: signer,
  });
  const score = await readDeliveryScore();
  const input = {
    agentId: registered.agentId,
    clientAddress,
    score,
    tag1: tag,
    tag2: tag,
    feedbackUri: FEEDBACK_URI,
    feedbackHash: tag,
    feedbackAuth: `0x${Buffer.from(auth).toString("hex")}`,
  };
  inspectFeedbackInput(input);
  if ((await feedbackScore(registered.agentId, clientAddress, indexLimit)) > 0n) {
    throw new Error("feedback already stored");
  }

  const transactionId = await executeFeedback(REPUTATION_CONTRACT.contractId, feedbackCallData({ ...input, feedbackAuth: auth }));
  writeStatusFile(appendLine(readStatusFile(), feedbackStatusLine(transactionId)));
  return transactionId;
}

async function readDeliveryScore(): Promise<number> {
  const purchase = await readTopicMessage(DELIVERY_TOPIC, 7);
  const verdict = await readTopicMessage(DELIVERY_TOPIC, 8);
  if (purchase.kind !== "purchase" || typeof purchase.delivered !== "boolean") {
    throw new Error("purchase message is missing");
  }
  if (verdict.kind !== "verdict" || typeof verdict.to !== "string") {
    throw new Error("verdict message is missing");
  }
  return scoreFromDelivery(purchase.delivered, verdict.to);
}

async function readTopicMessage(topicId: string, sequence: number): Promise<Record<string, unknown>> {
  const response = await fetch(`${MIRROR}/topics/${topicId}/messages/${sequence}`);
  if (!response.ok) throw new Error("mirror unavailable");
  const body = (await response.json()) as { message?: unknown };
  if (typeof body.message !== "string") throw new Error("mirror unavailable");
  const decoded = JSON.parse(Buffer.from(body.message, "base64").toString("utf8")) as unknown;
  if (!decoded || typeof decoded !== "object") throw new Error("mirror unavailable");
  return decoded as Record<string, unknown>;
}

async function feedbackLastIndex(agentId: bigint, clientAddress: string): Promise<bigint> {
  return contractWord(`${GET_LAST_INDEX}${uint256Word(agentId)}${addressWord(clientAddress)}`);
}

async function feedbackScore(agentId: bigint, clientAddress: string, index: bigint): Promise<bigint> {
  return contractWord(`232b0810${uint256Word(agentId)}${addressWord(clientAddress)}${uint256Word(index)}`);
}

async function contractWord(data: string): Promise<bigint> {
  const response = await fetch(`${MIRROR}/contracts/call`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ to: REPUTATION_CONTRACT.evmAddress, data: data.startsWith("0x") ? data : `0x${data}` }),
  });
  const body = (await response.json()) as {
    result?: unknown;
    _status?: { messages?: Array<{ detail?: string }> };
  };
  const detail = body._status?.messages?.[0]?.detail ?? "";
  if (!response.ok) {
    if (detail === "index out of bounds") return 0n;
    throw new Error("mirror unavailable");
  }
  if (typeof body.result !== "string" || !/^0x[0-9a-fA-F]*$/.test(body.result)) throw new Error("mirror unavailable");
  if (body.result.length < 66) return 0n;
  return BigInt(body.result.slice(0, 66));
}

function uint256Word(value: bigint): string {
  return value.toString(16).padStart(64, "0");
}

function addressWord(value: string): string {
  return value.toLowerCase().replace(/^0x/, "").padStart(64, "0");
}

async function identityBalance(evmAddress: string): Promise<bigint> {
  const data = `0x${BALANCE_OF}${evmAddress.toLowerCase().replace(/^0x/, "").padStart(64, "0")}`;
  const response = await fetch(`${MIRROR}/contracts/call`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ to: IDENTITY_CONTRACT.evmAddress, data }),
  });
  if (!response.ok) throw new Error("mirror unavailable");
  const body = (await response.json()) as { result?: unknown };
  if (typeof body.result !== "string" || !/^0x[0-9a-fA-F]+$/.test(body.result)) {
    throw new Error("mirror unavailable");
  }
  return BigInt(body.result);
}

function payable(account: MirrorAccount): boolean {
  return account.found && account.balance !== null && account.balance > 0n;
}

function markWaiting(io: FeedbackIo): { waiting: true } {
  io.saveStatus(upsertSeq(io.statusText(), 11, "seq 11 waiting"));
  return { waiting: true };
}

function sameAddress(left: string | undefined, right: string | undefined): boolean {
  if (!left || !right) return false;
  return left.toLowerCase() === right.toLowerCase();
}

function hexBytes(value: string): Uint8Array | null {
  if (!/^0x[0-9a-fA-F]*$/.test(value) || value.length % 2 !== 0) return null;
  const bytes = new Uint8Array((value.length - 2) / 2);
  for (let index = 0; index < bytes.length; index += 1) {
    bytes[index] = Number.parseInt(value.slice(2 + index * 2, 4 + index * 2), 16);
  }
  return bytes;
}

function word(bytes: Uint8Array, index: number): bigint {
  let value = 0n;
  const start = index * 32;
  for (let offset = 0; offset < 32; offset += 1) value = (value << 8n) + BigInt(bytes[start + offset] ?? 0);
  return value;
}

function addressAt(bytes: Uint8Array, index: number): string {
  const start = index * 32 + 12;
  return `0x${Array.from(bytes.slice(start, start + 20), (byte) => byte.toString(16).padStart(2, "0")).join("")}`;
}
