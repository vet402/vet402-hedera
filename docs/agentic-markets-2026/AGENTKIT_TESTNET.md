# Agent Kit on testnet

I submitted the ALLOW transfer at 2026-12-05 06:51:18 UTC. I recorded the blocked call at 2026-12-05 06:53:27 UTC. The lists below are from that blocked call.

I called `transfer_hbar_tool` through Hedera Agent Kit 4.2.0 `HederaAgentAPI`, with no LLM. The payer was account C `0.0.11728467`. `VetDeliveryPolicy` read topic `0.0.11716583`.

On 2026-12-05 I read sequence 7 and sequence 8. Sequence 7 is a purchase whose fixture field is false. Its third_party is the sha256 of `http://127.0.0.1:56212/resource`. Sequence 8 is a verdict whose fixture field is false and whose to field is ALLOW. I tied account B `0.0.11697054` to that pair. An account that those records do not name is UNPROVEN.

Account D is `0.0.11741254`. Account A `0.0.11697046` paid the create fee in `0.0.11697046-1796453306-819677508`. The initial balance was 0 HBAR.

## (a) Stopped payment to D

D has no x402 seller. verify-now returned UNPROVEN and did not send a payment.

Tool result:

```
{
  "status": "ERROR",
  "transactionId": null,
  "error": "Failed to execute Transfer HBAR: Action transfer_hbar_tool blocked by policy: VetDeliveryPolicy (Stops a transfer until the payee verdict allows it)",
  "humanMessage": "Failed to execute Transfer HBAR: Action transfer_hbar_tool blocked by policy: VetDeliveryPolicy (Stops a transfer until the payee verdict allows it)"
}
```

I listed account C transactions on the testnet mirror before the call (5 ids) and again after it (5 ids). The ids matched. No transaction to D was created.

Before:

- 0.0.11728467-1796453478-965926922
- 0.0.11728467-1796420383-023825404
- 0.0.11728467-1796420385-084124164
- 0.0.11728467-1796387603-836558968
- 0.0.11697046-1796387586-018898835

After:

- 0.0.11728467-1796453478-965926922
- 0.0.11728467-1796420383-023825404
- 0.0.11728467-1796420385-084124164
- 0.0.11728467-1796387603-836558968
- 0.0.11697046-1796387586-018898835

## (b) Payment to B

I submitted `0.0.11728467@1796453478.965926922` at 2026-12-05 06:51:18 UTC. I read `https://testnet.mirrornode.hedera.com/api/v1/transactions/0.0.11728467-1796453478-965926922`. The mirror result was SUCCESS. Account B received +100000 tinybar.

HashScan: https://hashscan.io/testnet/transaction/0.0.11728467-1796453478-965926922

## HCS sequences

I used sequence 7 and sequence 8 on 2026-12-05.

## Command

`HEDERA_NETWORK=testnet node scripts/agentkit-testnet.ts`
