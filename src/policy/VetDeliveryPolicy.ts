import { AbstractPolicy, type PreToolExecutionParams } from "@hashgraph/hedera-agent-kit";
import { coreAccountPluginToolNames } from "@hashgraph/hedera-agent-kit/plugins";

export type PayeeVerdict = "ALLOW" | "UNPROVEN" | "BLOCK";

export type Payee = {
  accountId?: string;
  url?: string;
};

// Readers take a Payee. A reader that still takes the seller URL string stays assignable.
// A url-only payee is passed as that string. An account payee is passed as a Payee.
type Reader<T> = ((payee: Payee) => T) | ((url: string) => T);

export type VetDeliveryDeps = {
  readVerdict: Reader<PayeeVerdict>;
  verifyNow: Reader<Promise<PayeeVerdict>>;
  withinCaps: Reader<boolean>;
};

type RawParams = {
  url?: unknown;
  transfers?: unknown;
};

export class VetDeliveryPolicy extends AbstractPolicy {
  public name = "VetDeliveryPolicy";
  public description = "Stops a transfer until the payee verdict allows it";
  public relevantTools = [
    coreAccountPluginToolNames.TRANSFER_HBAR_TOOL,
    coreAccountPluginToolNames.TRANSFER_HBAR_WITH_ALLOWANCE_TOOL,
  ];

  private readonly deps: VetDeliveryDeps;

  constructor(deps: VetDeliveryDeps) {
    super();
    this.deps = deps;
  }

  protected async shouldBlockPreToolExecution(
    params: PreToolExecutionParams<RawParams>,
  ): Promise<boolean> {
    const payees = payeesFrom(params.rawParams);
    if (payees.length === 0) return true;

    for (const payee of payees) {
      const verdict = this.ask(this.deps.readVerdict, payee);
      if (verdict === "BLOCK") return true;
      if (verdict === "UNPROVEN") {
        await this.ask(this.deps.verifyNow, payee);
        return true;
      }
      if (verdict !== "ALLOW") return true;
      if (!this.ask(this.deps.withinCaps, payee)) return true;
    }
    return false;
  }

  private ask<T>(reader: Reader<T>, payee: Payee): T {
    const call = reader as (input: Payee | string) => T;
    if (payee.accountId === undefined && typeof payee.url === "string") return call(payee.url);
    return call(payee);
  }
}

function payeesFrom(raw: RawParams | undefined): Payee[] {
  const found: Payee[] = [];
  if (Array.isArray(raw?.transfers)) {
    for (const row of raw.transfers) {
      if (typeof row !== "object" || row === null) continue;
      const accountId = (row as { accountId?: unknown }).accountId;
      if (typeof accountId !== "string" || accountId.length === 0) continue;
      found.push({ accountId });
    }
  }
  if (typeof raw?.url === "string" && raw.url.length > 0) found.push({ url: raw.url });
  return dedupe(found);
}

function dedupe(payees: Payee[]): Payee[] {
  const seen = new Set<string>();
  const unique: Payee[] = [];
  for (const payee of payees) {
    const key = payee.accountId !== undefined ? `account:${payee.accountId}` : `url:${payee.url}`;
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(payee);
  }
  return unique;
}
