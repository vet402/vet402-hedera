# HIP-336 allowance and Scheduled Transaction on testnet

Run on 2026-12-04 at 21:39Z with `HEDERA_NETWORK=testnet node scripts/hip336-testnet.ts`. Each result below was read back from the testnet mirror node.

| Step | Transaction | Mirror result |
|---|---|---|
| Account 0.0.11697046 approves an HBAR allowance of 200000 tinybars to 0.0.11728467 | [0.0.11697046-1796420382-650747061](https://hashscan.io/testnet/transaction/0.0.11697046-1796420382-650747061) | CRYPTOAPPROVEALLOWANCE SUCCESS |
| 0.0.11728467 spends 100000 tinybars of that allowance | [0.0.11728467-1796420385-084124164](https://hashscan.io/testnet/transaction/0.0.11728467-1796420385-084124164) | CRYPTOTRANSFER SUCCESS |
| 0.0.11728467 tries 500000 tinybars, above the allowance | [0.0.11728467-1796420383-023825404](https://hashscan.io/testnet/transaction/0.0.11728467-1796420383-023825404) | AMOUNT_EXCEEDS_ALLOWANCE |
| Scheduled transfer of 10000 tinybars, schedule 0.0.11735241 | [0.0.11697046-1796420390-623479259](https://hashscan.io/testnet/transaction/0.0.11697046-1796420390-623479259) | executed, scheduled transfer SUCCESS |

A second run reads `state/hip336_testnet.json` and sends nothing.
