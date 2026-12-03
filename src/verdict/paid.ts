const DAY_MS = 24 * 60 * 60 * 1000;
const PRICE_HBAR = "0.001";

export type VerdictName = "ALLOW" | "UNPROVEN" | "BLOCK";

export type Evidence = {
  txId: string;
  hcsSeq: number;
};

export type VerdictSigner = {
  id: string;
  sign(message: string): string;
};

export type PaidVerdictRequest = {
  payment: null | { settled: true; amountHbar: string; asset: string };
  issuedAt: string;
  verdict: VerdictName;
  paidTests30d: number;
  delivered30d: number;
  lastDeliveredAt: string | null;
  evidence: Evidence[];
  signer: VerdictSigner;
};

export function paidVerdict(request: PaidVerdictRequest):
  | { status: 402; body: { priceHbar: "0.001"; asset: "HBAR" } }
  | {
      status: 200;
      body: {
        verdict: VerdictName;
        paidTests30d: number;
        delivered30d: number;
        lastDeliveredAt: string | null;
        evidence: Evidence[];
        issuedAt: string;
        expiresAt: string;
        signedBy: string;
        signature: string;
      };
    } {
  const paid =
    request.payment !== null &&
    request.payment.settled === true &&
    request.payment.amountHbar === PRICE_HBAR &&
    request.payment.asset === "HBAR";

  if (!paid) {
    return { status: 402, body: { priceHbar: PRICE_HBAR, asset: "HBAR" } };
  }

  const expiresAt = new Date(Date.parse(request.issuedAt) + DAY_MS).toISOString();
  const signed = {
    verdict: request.verdict,
    paidTests30d: request.paidTests30d,
    delivered30d: request.delivered30d,
    lastDeliveredAt: request.lastDeliveredAt,
    evidence: request.evidence,
    issuedAt: request.issuedAt,
    expiresAt,
  };
  const signature = request.signer.sign(JSON.stringify(signed));

  return {
    status: 200,
    body: {
      ...signed,
      signedBy: request.signer.id,
      signature,
    },
  };
}
