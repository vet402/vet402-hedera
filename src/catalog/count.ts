import { createHash } from "node:crypto";
import type { AuditMessage } from "../hcs/topic.ts";

export type CatalogPayment = {
  url: string;
  operatorDemo: boolean;
  paidByNewCode: boolean;
};

export function countThirdParties(
  payments: CatalogPayment[],
  hcs: AuditMessage[],
): { thirdParties: number; hcsThirdParties: number } {
  const operator = new Set<string>();
  const paid = new Set<string>();
  for (const payment of payments) {
    const digest = sha256(payment.url);
    if (payment.operatorDemo) operator.add(digest);
    if (payment.paidByNewCode && !payment.operatorDemo) paid.add(digest);
  }

  const hcsParties = new Set<string>();
  for (const message of hcs) {
    if (message.kind !== "purchase") continue;
    if (operator.has(message.third_party)) continue;
    hcsParties.add(message.third_party);
  }

  return { thirdParties: paid.size, hcsThirdParties: hcsParties.size };
}

function sha256(url: string): string {
  return createHash("sha256").update(url, "utf8").digest("hex");
}
