export type MirrorAccount = {
  found: boolean;
  balance: bigint | null;
};

export const ACCOUNT_MIRROR = "https://testnet.mirrornode.hedera.com/api/v1/accounts/";

export async function readMirrorAccount(accountId: string): Promise<MirrorAccount> {
  let response: Response;
  try {
    response = await fetch(`${ACCOUNT_MIRROR}${accountId}`);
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
