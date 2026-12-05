# Continuity

This document is the before and during table for `docs/agentic-markets-2026/specs/CONTINUITY.md`.

Purchases on Hedera count as event work only when the new code in this event performs them. Figures from the ledger below are a pre-existing vet402 ledger. The README repeats that label wherever those figures appear.


## Before the event

| Item | Record |
|---|---|
| Service, check API, `@vet402/sdk` (`payOrRefuse`), MCP server | Existing vet402 assets. They stay outside the event submission |
| Purchase ledger | 11 chains. Settled 16,072. Delivered 14,759. Endpoints 9,946. Retrieved at 2026-11-26T22:18Z from `/api/v1/observatory/state` |
| Hedera mainnet ledger row | Retrieved at 2026-12-02T04:11:24.979Z. hedera:mainnet settled 1, delivered 1, from `/api/v1/observatory/state`. The 2026-12-02 Hedera row stays separate from the 2026-11-26 totals |
| Settled and not delivered, as published | Commit `da2eec19019b1f8398d1f7e4b1f93d001f60d257`, 2026-11-27 08:33 +0900, subject `feat(observatory): publish l1.settledNotDelivered on the state (#127)`. The 2026-11-27 audit records the value 535, equal to settled minus delivered minus inconclusiveSettled. Of those 535, the same audit records 409 as HTTP 202, empty 2xx, or no HTTP record, and records 126 as not_delivered. The 409 are outside the public not_delivered definition |
| One-time seller-requested L1 repurchase | 2026-10-30, Base and Celo |
| Earlier event assets | ETHOnline payOrRefuse, Tokyo ENSv2, Mumbai Arc, Celo PayGuard, Reactive Delivery Court, `examples/agentkit-spend-guard`, Tokyo agent-side `x402-policy` and the offer signature. These assets stay outside the event submission |
| Hedera purchase lane | Commit `688543a2bd7092ed0e97ef71b5846781b96b08a6`, 2026-11-27 10:40 +0900, subject `feat: Hedera lane for L1 (hedera network, pre-agenticmarkets, product work) (#129)`. `package.json` at that commit pins `@x402/hedera` to 2.31.0 |
| Lane order | Commit `3962d3ef7ef6e48b26a8d25858697627a30cf60e`, 2026-11-27 11:08 +0900, subject `fix(l1): put the Hedera lane first in the lane floor, hedera network (pre-agenticmarkets, product work) (#130)` |
| Mainnet account | `0.0.10968738`, EVM `0x0d22fab0661bf61f4fdb9a41ed00b41daeda6909`. Mirror account read on 2026-12-02. `created_timestamp` 2026-11-26T23:15:52Z |
| Pre-event purchase | Transaction `0.0.10571514-1795746070-806477451`. Mirror read on 2026-12-02. `CRYPTOTRANSFER`, result SUCCESS. Valid start 2026-11-27T02:21:10Z. Consensus 2026-11-27T02:21:17.261179795Z. Account `0.0.10968738` sent 5,554,939 tinybars to `0.0.10963430`. Account `0.0.10571514` paid the fee of 369,603 tinybars |
| Planned testnet addresses | `0x5Ef4e96E7F0DB187ca71Bf1366fEf63C863b4dd1` and `0x6a9fFAa29dbad4176D5b75BB568Cb3a4b2284573`. On 2026-12-02 at 14:50 JST the testnet mirror showed accounts `0.0.11697046` and `0.0.11697054` for the two planned addresses, with 10 HBAR each from the public faucet |
| HCS, Agent Kit, Scheduled Transaction, HIP-336, ERC-8004 | These services begin in the event build |
| Tag that marks this line | `pre-agenticmarkets-2026` on the vet402 repository. A lookup on 2026-12-02 found no such tag. The event plan pushes it at the start |

Whether this single purchase meets the prize line about a project that already exists on Hedera is unconfirmed.

## During the event

| Item | Record |
|---|---|
| Verdict API | Item 7-1. Paid with x402. Testnet price in the first build |
| verify-now | Item 7-5. Includes a Hedera path where vet402 pays the first trial |
| VetDeliveryPolicy | Item 7-2. Hedera Agent Kit v4 `AbstractPolicy` |
| Spend caps and HIP-336 allowance | Item 7-3. Allowance on testnet |
| HCS audit and mirror comparison | Item 7-4 |
| ERC-8004 feedback | Item 7-7. Hedera testnet. One or more feedback records |
| Hedera buyer and operator-demo seller | New in this repository |
| Page | `/hedera` only |
| judge-check | `npm run judge-check:hedera`, no key |
| Escrow | Item 7-6. Optional seller path. One testnet case. Window 2026-12-05 15:00–18:00 JST |
| Uniswap box | Trading API `payWithAnyToken`, `FEEDBACK.md`, and nonce evidence. Starts 2026-12-05 09:00 JST only when items 7-1 through 7-5 are at least 60 percent complete. Build window ends 15:00 JST. FEEDBACK.md, the feedback form and the README pointers to contracts and lines are finished in 15:00–18:00 JST next to item 7-6. That slot held the ENS work, dropped on 2026-12-03. A v4 hook is outside this build. `FEEDBACK.md` links to `https://developers.uniswap.org/hackathon-feedback` and the link is filled before submission. The README points at the files and the line numbers once the code exists. Sending the form is outside this document |
| vet402 repository | Only the tag `pre-agenticmarkets-2026`. No code changes there during the event. All event code is in this repository |
| ENS ruleset | The ENS prize text on 2026-12-02 has no Continuity mark. This table has no ENS build item |

Feature freeze is 2026-12-05 18:00 JST.

## Ideas rewritten as new code

The event repository contains new files for these behaviors. The earlier assets stay in the before table.

| Behavior | Earlier asset that stays outside the submission |
|---|---|
| Escrow that waits for a verdict | Mumbai Arc, Reactive Delivery Court |
| A spend ceiling | Celo PayGuard |
| A gate before payment | `examples/agentkit-spend-guard` |
| Agent-side rules | Tokyo agent-side `x402-policy` |

## README lines that stay with the before record

- The before section lists transaction `0.0.10571514-1795746070-806477451` and commits `688543a2bd7092ed0e97ef71b5846781b96b08a6` and `3962d3ef7ef6e48b26a8d25858697627a30cf60e`.
- The during section links the event diff.
- Ledger figures carry the label "pre-existing vet402 ledger".
- The Hedera services added in the event build are described with the prize phrase for services that were absent from the pre-event build.
- After the event, the verdict remains. HCS writes stop. Continuing those writes is outside this event build.
- The night implementation brief is `docs/agentic-markets-2026/specs/IMPLEMENTATION_BRIEF.md`. The prompts given to the coding agents are in `docs/agentic-markets-2026/specs/prompts/`.
