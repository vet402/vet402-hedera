export const TRANSFER_WITH_AUTHORIZATION = [
  { name: "from", type: "address" },
  { name: "to", type: "address" },
  { name: "value", type: "uint256" },
  { name: "validAfter", type: "uint256" },
  { name: "validBefore", type: "uint256" },
  { name: "nonce", type: "bytes32" },
];

export type AuthorizationMessage = {
  from: string;
  to: string;
  value: string;
  validAfter: string;
  validBefore: string;
  nonce: string;
};

export type ExactAccept = {
  scheme: string;
  network: string;
  amount: string;
  asset: string;
  payTo: string;
  maxTimeoutSeconds?: number;
  extra?: Record<string, unknown>;
};

export function transferWithAuthorizationTypedData(input: {
  chainId: number;
  verifyingContract: string;
  message: AuthorizationMessage;
}): {
  domain: { name: string; version: string; chainId: number; verifyingContract: string };
  types: { TransferWithAuthorization: Array<{ name: string; type: string }> };
  primaryType: "TransferWithAuthorization";
  message: AuthorizationMessage;
} {
  return {
    domain: {
      name: "USD Coin",
      version: "2",
      chainId: input.chainId,
      verifyingContract: input.verifyingContract,
    },
    types: { TransferWithAuthorization: TRANSFER_WITH_AUTHORIZATION.map((row) => ({ ...row })) },
    primaryType: "TransferWithAuthorization",
    message: input.message,
  };
}

export function encodeV2PaymentSignature(input: {
  resourceUrl: string;
  resource?: unknown;
  accept: ExactAccept;
  authorization: AuthorizationMessage;
  signature: string;
}): { headerName: "PAYMENT-SIGNATURE"; headerValue: string } {
  const accept = input.accept;
  const body = {
    x402Version: 2,
    resource: input.resource ?? { url: input.resourceUrl },
    accepted: {
      scheme: accept.scheme,
      network: accept.network,
      amount: accept.amount,
      asset: accept.asset,
      payTo: accept.payTo,
      ...(accept.maxTimeoutSeconds !== undefined ? { maxTimeoutSeconds: accept.maxTimeoutSeconds } : {}),
      ...(accept.extra !== undefined ? { extra: accept.extra } : {}),
    },
    payload: {
      signature: input.signature,
      authorization: input.authorization,
    },
  };
  return {
    headerName: "PAYMENT-SIGNATURE",
    headerValue: Buffer.from(JSON.stringify(body), "utf8").toString("base64"),
  };
}

export function readPaymentResponse(headers: {
  get(name: string): string | null;
}): { transaction: string | null } | null {
  const raw = headers.get("PAYMENT-RESPONSE") ?? headers.get("X-PAYMENT-RESPONSE");
  if (raw === null || raw.length === 0) return null;
  try {
    const parsed = JSON.parse(Buffer.from(raw, "base64").toString("utf8")) as { transaction?: unknown };
    const transaction = typeof parsed.transaction === "string" && parsed.transaction.length > 0 ? parsed.transaction : null;
    return { transaction };
  } catch {
    return null;
  }
}
