export type SpendInput = {
  amountUsd: string;
  asset: string;
  verdict: "ALLOW" | "UNPROVEN" | "BLOCK";
  payer: "agent" | "self-funded";
  daySpentUsd: string;
};

export type SpendDecision = {
  accepted: boolean;
  signed: boolean;
  reason: "amount" | "day" | "verdict" | "asset" | "human-wait" | "ok";
};

const ONE_PAYMENT_CENTS = 10;
const ONE_DAY_CENTS = 100;
const AGENT_WAIT_CENTS = 5;

export function decideSpend(input: SpendInput): SpendDecision {
  if (input.asset !== "HBAR" && input.asset !== "HTS_USDC") {
    return { accepted: false, signed: false, reason: "asset" };
  }
  if (input.verdict !== "ALLOW") {
    return { accepted: false, signed: false, reason: "verdict" };
  }

  const amount = usdToCents(input.amountUsd);
  const daySpent = usdToCents(input.daySpentUsd);
  if (amount > ONE_PAYMENT_CENTS) {
    return { accepted: false, signed: false, reason: "amount" };
  }
  if (daySpent + amount > ONE_DAY_CENTS) {
    return { accepted: false, signed: false, reason: "day" };
  }
  if (input.payer === "agent" && amount > AGENT_WAIT_CENTS) {
    return { accepted: true, signed: false, reason: "human-wait" };
  }
  return { accepted: true, signed: true, reason: "ok" };
}

function usdToCents(value: string): number {
  const match = /^(\d+)\.(\d{2})$/.exec(value);
  if (match === null) throw new Error("usd amount must use two decimal places");
  return Number(match[1]) * 100 + Number(match[2]);
}
