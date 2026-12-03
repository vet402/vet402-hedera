import { accessSync, constants, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { PrivateKey } from "@hiero-ledger/sdk";
import { gate } from "../boot/network.ts";

export const ACCOUNTS = {
  A: "0.0.11697046",
  B: "0.0.11697054",
} as const;

const MIRROR = "https://testnet.mirrornode.hedera.com/api/v1/accounts/";
const KEY_FILE = {
  A: "testnet_A.json",
  B: "testnet_B.json",
} as const;

export type MirrorAccount = {
  found: boolean;
  balance: bigint | null;
};

export function testnetKeyPath(which: "A" | "B"): string {
  return join(homedir(), ".vet402-hedera", KEY_FILE[which]);
}

export function testnetKeyFilesExist(): { A: boolean; B: boolean } {
  return {
    A: readable(testnetKeyPath("A")),
    B: readable(testnetKeyPath("B")),
  };
}

export function loadTestnetPrivateKey(which: "A" | "B"): PrivateKey {
  gate({ HEDERA_NETWORK: process.env.HEDERA_NETWORK });
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(testnetKeyPath(which), "utf8"));
  } catch {
    throw new Error("testnet key file is unreadable");
  }
  const material = privateKeyMaterial(parsed);
  if (material === null) throw new Error("testnet key file is unreadable");
  const hex = material.startsWith("0x") ? material.slice(2) : material;
  return PrivateKey.fromStringECDSA(hex);
}

export async function accountIsHollow(accountId: string): Promise<boolean> {
  const response = await fetch(`${MIRROR}${accountId}`);
  if (!response.ok) throw new Error("mirror unavailable");
  const body = (await response.json()) as { key?: unknown };
  return body.key == null;
}

export async function readMirrorAccount(accountId: string): Promise<MirrorAccount> {
  let response: Response;
  try {
    response = await fetch(`${MIRROR}${accountId}`);
  } catch {
    throw new Error("mirror unavailable");
  }
  if (response.status === 404) return { found: false, balance: null };
  if (!response.ok) throw new Error("mirror unavailable");

  let body: unknown;
  try {
    body = await response.json();
  } catch {
    throw new Error("mirror unavailable");
  }
  if (!body || typeof body !== "object" || !("balance" in body)) {
    return { found: true, balance: null };
  }
  const balance = (body as { balance?: { balance?: unknown } }).balance?.balance;
  if (typeof balance !== "number" && typeof balance !== "string") {
    return { found: true, balance: null };
  }
  return { found: true, balance: BigInt(balance) };
}

export async function payerDebit(accountId: string, transactionId: string): Promise<bigint> {
  const slash = transactionId.indexOf("@");
  const dot = transactionId.indexOf(".", slash);
  const account = transactionId.slice(0, slash);
  const seconds = transactionId.slice(slash + 1, dot);
  const nanos = transactionId.slice(dot + 1).padStart(9, "0");
  const mirrorId = `${account}-${seconds}-${nanos}`;

  for (let attempt = 0; attempt < 10; attempt += 1) {
    const response = await fetch(`${MIRROR.replace("/accounts/", "/transactions/")}${mirrorId}`);
    if (response.ok) {
      const body = (await response.json()) as {
        transactions?: Array<{ name?: string; transfers?: Array<{ account?: string; amount?: number }> }>;
      };
      let debit = 0n;
      for (const tx of body.transactions ?? []) {
        for (const transfer of tx.transfers ?? []) {
          if (transfer.account === accountId && typeof transfer.amount === "number" && transfer.amount < 0) {
            debit += BigInt(-transfer.amount);
          }
        }
      }
      if (debit > 0n) return debit;
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error("payment debit is unreadable");
}

export async function mirrorEvmAddress(accountId: string): Promise<string | null> {
  const response = await fetch(`${MIRROR}${accountId}`);
  if (!response.ok) return null;
  const body = (await response.json()) as { evm_address?: unknown };
  if (typeof body.evm_address !== "string") return null;
  return body.evm_address.toLowerCase().replace(/^0x/, "");
}

function readable(path: string): boolean {
  try {
    accessSync(path, constants.R_OK);
    return true;
  } catch {
    return false;
  }
}

function privateKeyMaterial(parsed: unknown): string | null {
  if (!parsed || typeof parsed !== "object" || !("data" in parsed)) return null;
  const data = (parsed as { data?: unknown }).data;
  if (!Array.isArray(data) || data.length === 0) return null;
  const row = data[0];
  if (!row || typeof row !== "object" || !("private_key" in row)) return null;
  const value = (row as { private_key?: unknown }).private_key;
  return typeof value === "string" ? value : null;
}
