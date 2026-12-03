import { AbstractPolicy, type PreToolExecutionParams } from "@hashgraph/hedera-agent-kit";

export type PayeeVerdict = "ALLOW" | "UNPROVEN" | "BLOCK";

export type VetDeliveryDeps = {
  readVerdict: (url: string) => PayeeVerdict;
  verifyNow: (url: string) => Promise<PayeeVerdict>;
  withinCaps: (url: string) => boolean;
};

export class VetDeliveryPolicy extends AbstractPolicy {
  public name = "VetDeliveryPolicy";
  public description = "Stops a transfer until the payee verdict allows it";
  public relevantTools = [
    "transfer_hbar_tool",
    "transfer_hbar_with_allowance_tool",
    "x402_tool",
  ];

  private readonly deps: VetDeliveryDeps;

  constructor(deps: VetDeliveryDeps) {
    super();
    this.deps = deps;
  }

  protected async shouldBlockPreToolExecution(
    params: PreToolExecutionParams<{ url?: string }>,
  ): Promise<boolean> {
    const url = params.rawParams?.url;
    if (typeof url !== "string" || url.length === 0) return true;

    const verdict = this.deps.readVerdict(url);
    if (verdict === "BLOCK") return true;
    if (verdict === "UNPROVEN") {
      await this.deps.verifyNow(url);
      return true;
    }
    if (verdict === "ALLOW") return !this.deps.withinCaps(url);
    return true;
  }
}
