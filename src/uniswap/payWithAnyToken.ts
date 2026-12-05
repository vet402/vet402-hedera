import { gate } from "../boot/network.ts";
import { VetDeliveryPolicy } from "../policy/VetDeliveryPolicy.ts";

const TRADING_API = "https://trade-api.gateway.uniswap.org/v1";
const CHAIN_ID = 1301;
const BASE_MAINNET = 8453;
const PAYMENT_USDC = "0x31d0220469e10c4E71834a79b1f276d740d3768F";

export type TradingChainId = typeof CHAIN_ID | typeof BASE_MAINNET;

export type UnsignedTx = {
  to: string;
  data: string;
  value: string;
  chainId: TradingChainId;
};

export type SwapAmountType = "EXACT_INPUT" | "EXACT_OUTPUT";

export type PayWithAnyTokenInput = {
  policy: VetDeliveryPolicy;
  url: string;
  walletAddress: string;
  tokenIn: string;
  amount: string;
  type?: SwapAmountType;
  tokenOut?: string;
  chainId?: number;
  slippageTolerance?: number;
  env?: { HEDERA_NETWORK?: string };
  apiKey?: string;
  fetchImpl?: typeof fetch;
};

export type PayWithAnyTokenResult =
  | { ready: false; reason: "verdict" | "chain" | "key" }
  | { ready: false; reason: "rate-limit" | "upstream"; status: number }
  | { ready: true; sent: false; chainId: TradingChainId; approval: UnsignedTx | null; swap: UnsignedTx };

type Stop = Extract<PayWithAnyTokenResult, { ready: false }>;

export async function payWithAnyToken(input: PayWithAnyTokenInput): Promise<PayWithAnyTokenResult> {
  gate(input.env ?? { HEDERA_NETWORK: process.env.HEDERA_NETWORK });

  if (!(await deliveryAllowed(input.policy, input.url))) {
    return { ready: false, reason: "verdict" };
  }
  const chainId = tradingChain(input.chainId);
  if (chainId === null) return { ready: false, reason: "chain" };

  const apiKey = readApiKey(input.apiKey);
  if (apiKey === undefined) return { ready: false, reason: "key" };

  const fetchImpl = input.fetchImpl ?? fetch;
  const tokenOut = input.tokenOut ?? PAYMENT_USDC;

  const approval = await postJson(
    fetchImpl,
    "/check_approval",
    {
      walletAddress: input.walletAddress,
      token: input.tokenIn,
      amount: input.amount,
      chainId,
    },
    apiKey,
  );
  if (!approval.ok) return approval.failure;

  const approvalTx = unsignedCall(field(approval.body, "approval"), chainId);
  if (approvalTx === "bad") return { ready: false, reason: "upstream", status: approval.status };

  const quoted = await postJson(
    fetchImpl,
    "/quote",
    {
      // EXACT_INPUT amount is tokenIn. EXACT_OUTPUT amount is tokenOut.
      type: input.type ?? "EXACT_INPUT",
      amount: input.amount,
      tokenInChainId: chainId,
      tokenOutChainId: chainId,
      tokenIn: input.tokenIn,
      tokenOut,
      swapper: input.walletAddress,
      slippageTolerance: input.slippageTolerance ?? 0.5,
    },
    apiKey,
  );
  if (!quoted.ok) return quoted.failure;

  const quote = quoteObject(quoted.body);
  if (quote === null) return { ready: false, reason: "upstream", status: quoted.status };

  const swapped = await postJson(
    fetchImpl,
    "/swap",
    { quote, simulateTransaction: false },
    apiKey,
  );
  if (!swapped.ok) return swapped.failure;

  const swapTx = unsignedCall(field(swapped.body, "swap"), chainId);
  if (swapTx === "bad" || swapTx === null) {
    return { ready: false, reason: "upstream", status: swapped.status };
  }

  return { ready: true, sent: false, chainId, approval: approvalTx, swap: swapTx };
}

function tradingChain(chainId: number | undefined): TradingChainId | null {
  const resolved = chainId ?? CHAIN_ID;
  if (resolved === CHAIN_ID || resolved === BASE_MAINNET) return resolved;
  return null;
}

async function deliveryAllowed(policy: VetDeliveryPolicy, url: string): Promise<boolean> {
  try {
    // The policy applies to transfer_hbar_tool and reads the seller URL from rawParams.
    await policy.preToolExecutionHook(
      {
        context: {},
        rawParams: { url },
        client: {},
        toolType: "transaction",
      },
      "transfer_hbar_tool",
    );
    return true;
  } catch (error) {
    if (error instanceof Error && error.message.includes("blocked by policy")) return false;
    throw error;
  }
}

function readApiKey(explicit: string | undefined): string | undefined {
  if (explicit !== undefined) return explicit.length > 0 ? explicit : undefined;
  const fromEnv = process.env.UNISWAP_API_KEY;
  if (typeof fromEnv === "string" && fromEnv.length > 0) return fromEnv;
  return undefined;
}

type Posted = { ok: true; status: number; body: unknown } | { ok: false; failure: Stop };

async function postJson(
  fetchImpl: typeof fetch,
  path: "/check_approval" | "/quote" | "/swap",
  payload: unknown,
  apiKey: string,
): Promise<Posted> {
  const response = await fetchImpl(`${TRADING_API}${path}`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-api-key": apiKey,
    },
    body: JSON.stringify(payload),
    redirect: "error",
  });
  const body = await readBody(response);
  if (response.status === 429) return { ok: false, failure: { ready: false, reason: "rate-limit", status: 429 } };
  if (response.status < 200 || response.status >= 300) {
    return { ok: false, failure: { ready: false, reason: "upstream", status: response.status } };
  }
  return { ok: true, status: response.status, body };
}

async function readBody(response: Response): Promise<unknown> {
  try {
    return await response.json();
  } catch {
    return null;
  }
}

function field(body: unknown, key: string): unknown {
  if (typeof body !== "object" || body === null || !(key in body)) return undefined;
  return (body as Record<string, unknown>)[key];
}

function quoteObject(body: unknown): Record<string, unknown> | null {
  const quote = field(body, "quote");
  if (typeof quote !== "object" || quote === null || Array.isArray(quote)) return null;
  return quote as Record<string, unknown>;
}

function unsignedCall(value: unknown, chainId: TradingChainId): UnsignedTx | null | "bad" {
  if (value === null) return null;
  if (typeof value !== "object" || value === null) return "bad";
  const tx = value as Record<string, unknown>;
  if (typeof tx.to !== "string" || typeof tx.data !== "string" || typeof tx.value !== "string") return "bad";
  if ("chainId" in tx && tx.chainId !== chainId) return "bad";
  return { to: tx.to, data: tx.data, value: tx.value, chainId };
}
