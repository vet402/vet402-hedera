import { createHash } from "node:crypto";

export const TOPIC_MEMO = "vet402 x402 purchase receipts v1";

export type AuditMessage =
  | {
      kind: "purchase";
      delivered: boolean;
      promise_ok: boolean;
      latency_ms: number;
      response_sha256: string;
      paid_by: "vet402" | "agent";
      rules_version: string;
      third_party: string;
    }
  | { kind: "verdict"; from: string; to: string }
  | { kind: "refusal"; refusal: string }
  | { kind: "policy_changed"; policy_change: string }
  | { kind: "daily_root"; daily_root: string }
  | { kind: "budget_reached"; cap: string };

export function topicCreateSpec(submitKey: string): {
  memo: string;
  submitKey: string;
  adminKey: null;
} {
  return {
    memo: TOPIC_MEMO,
    submitKey,
    adminKey: null,
  };
}

export function fixtureMessages(url: string): AuditMessage[] {
  return [
    {
      kind: "purchase",
      delivered: true,
      promise_ok: true,
      latency_ms: 42,
      response_sha256: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
      paid_by: "vet402",
      rules_version: "v1",
      third_party: thirdPartyHash(url),
    },
    { kind: "verdict", from: "UNPROVEN", to: "ALLOW" },
    { kind: "refusal", refusal: "not_in_ledger" },
    { kind: "policy_changed", policy_change: "caps-v1" },
    {
      kind: "daily_root",
      daily_root: "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
    },
    { kind: "budget_reached", cap: "one-payment" },
  ];
}

export function encodeMessage(message: AuditMessage): Uint8Array {
  const bytes = new TextEncoder().encode(JSON.stringify(message));
  if (bytes.byteLength > 1024) throw new Error("message exceeds 1024 bytes");
  return bytes;
}

function thirdPartyHash(url: string): string {
  return createHash("sha256").update(url, "utf8").digest("hex");
}
