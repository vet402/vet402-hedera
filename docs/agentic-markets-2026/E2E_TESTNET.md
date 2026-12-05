# E2E testnet

This file records one pass on Hedera testnet. The pass runs verify-now against an UNPROVEN seller, then the HCS purchase and the HCS verdict, ALLOW, VetDeliveryPolicy, the agent payment, and the HCS check after that payment. The topic is the existing `0.0.11716583`. Sequences 1 to 6 remain the test fixture (`latency_ms` 42).

The seller is vet402's own x402 stand-in. `scripts/e2e-testnet.ts` starts it locally. It returns HTTP 402, and it returns the body after 0.001 HBAR (100000 tinybar) arrives in account B.

- vet402: account A `0.0.11697046`
- seller payee: account B `0.0.11697054`
- agent: account C `0.0.11728467`
- seller URL: `http://127.0.0.1:56212/resource`
- body: `local x402 seller started by scripts/e2e-testnet.ts. This seller is our own stand-in, not an independent third party.`

| Step | tx id | HashScan URL | HCS sequence | mirror result |
|---|---|---|---|---|
| Create account C | 0.0.11697046@1796387586.018898835 | https://hashscan.io/testnet/transaction/0.0.11697046-1796387586-018898835 | none | SUCCESS |
| Seller is UNPROVEN | none | none | none | no transaction |
| verify-now trial payment | 0.0.11697046@1796387589.445943953 | https://hashscan.io/testnet/transaction/0.0.11697046-1796387589-445943953 | none | SUCCESS |
| HCS purchase (vet402) | 0.0.11697046@1796387591.998717954 | https://hashscan.io/testnet/transaction/0.0.11697046-1796387591-998717954 | 7 | SUCCESS |
| HCS verdict | 0.0.11697046@1796387599.514956281 | https://hashscan.io/testnet/transaction/0.0.11697046-1796387599-514956281 | 8 | SUCCESS |
| VetDeliveryPolicy lets ALLOW through | none | none | none | no transaction |
| Agent payment | 0.0.11728467@1796387603.836558968 | https://hashscan.io/testnet/transaction/0.0.11728467-1796387603-836558968 | none | SUCCESS |
| HCS purchase (agent) | 0.0.11697046@1796387610.017448806 | https://hashscan.io/testnet/transaction/0.0.11697046-1796387610-017448806 | 9 | SUCCESS |
| mirror check | none | none | 1,2,3,4,5,6,7,8,9 | SUCCESS |

## Messages from this run

The marks that separate these rows from the six fixture messages are `"fixture": false`, the measured `latency_ms`, and the sha256 of the response body.

| sequence | fixture | latency_ms | response_sha256 | paid_by | kind |
|---|---|---|---|---|---|
| 7 | false | 203 | a93cef25695aa7c7eaa05ac21b6a655df0fdf0fe1a4af8669f4967b831b6bf1d | vet402 | purchase |
| 8 | false | none | none | none | verdict UNPROVEN→ALLOW |
| 9 | false | 4498 | a93cef25695aa7c7eaa05ac21b6a655df0fdf0fe1a4af8669f4967b831b6bf1d | agent | purchase |

## Check

The runMirrorVerify rows match the expected sequence that includes the messages this run sent. auditRowsMatch is true.

Unichain Sepolia (chainId 1301) swap after the live HCS verdict on topic 0.0.11716583 sequence 8 (fixture false, ALLOW): native ETH to USDC, 0.001 ETH, receipt status 1, tx 0x1d0e8f6decd6bc8163cfce6e93a14c789b851d869b682c458d5b167f8602566a https://sepolia.uniscan.xyz/tx/0x1d0e8f6decd6bc8163cfce6e93a14c789b851d869b682c458d5b167f8602566a

On 2026-12-05 vet402 gave ERC-8004 feedback for agent 536 from account 0.0.11697054 with score 100 and feedbackUri https://raw.githubusercontent.com/vet402/vet402-hedera/main/docs/agentic-markets-2026/erc8004/feedback-delivery.json. Transaction 0.0.11697054@1796452723.946239306 https://hashscan.io/testnet/transaction/0.0.11697054-1796452723-946239306 read back from the testnet mirror as SUCCESS.

On 2026-12-05 at 06:46:22 UTC, vet402 swapped native ETH for 10000 USDC base units (0.01 USDC) on Unichain Sepolia (chainId 1301) with EXACT_OUTPUT after HCS topic 0.0.11716583 sequence 8 returned ALLOW with fixture false. Receipt status was 0x1. Tx 0x2673f17a73cf45c08fa43a6c8d412026c902478a9319b03e5a095c9fdca2985c https://sepolia.uniscan.xyz/tx/0x2673f17a73cf45c08fa43a6c8d412026c902478a9319b03e5a095c9fdca2985c

On 2026-12-05 at 06:46:24 UTC, vet402 transferred 10000 USDC base units to 0x6a9ffaa29dbad4176d5b75bb568cb3a4b2284573 after HCS topic 0.0.11716583 sequence 8 returned ALLOW with fixture false. Receipt status was 0x1. The Transfer log to that address had value 10000. Tx 0x7d01051f8b8a958384502c41c45529386ff8f0773c9d33a436249267a44fd829 https://sepolia.uniscan.xyz/tx/0x7d01051f8b8a958384502c41c45529386ff8f0773c9d33a436249267a44fd829
