# Work table

This document is the per-file work table for `docs/agentic-markets-2026/specs/WORK_TABLE.md`.

A GitHub lookup on 2026-12-02 did not resolve a repository named `vet402/vet402-hedera`. The paths below are the split for new files. The network for every row is Hedera testnet. Items 7-1, 7-2, 7-3, and 7-4 are finished, or marked `waiting`, before any later row starts.

One commit contains one feature. Inside that feature, the tests are written and run first. The commit is created when those tests pass. A live transaction sits in its own commit. A `waiting` result leaves the fixture commit able to land on its own.

On 2026-12-02 at 14:50 JST the testnet mirror showed accounts `0.0.11697046` and `0.0.11697054` for the two planned addresses, with 10 HBAR each from the public faucet. Every live row below records `waiting` while the account is missing, the balance is missing, or the balance is zero. A `waiting` row sends no transaction.

## First build

| Seq | Feature | Planned paths | Tests written first | Live tx | Done when |
|---|---|---|---|---|---|
| 1 | Boot stays on testnet | `src/boot/network.ts`, `test/boot/network.test.ts` | The test starts the boot check with `HEDERA_NETWORK=testnet` and with other values | None | `testnet` continues. Every other value stops the process before a client and before a key file |
| 2 | 7-1 free verdict | `src/verdict/free.ts`, `test/verdict/free.test.ts` | Counts for a fixture URL | None | The response has `paidTests30d` and `delivered30d` and has no signature field |
| 3 | 7-1 paid verdict, fixtures | `src/verdict/paid.ts`, `test/verdict/paid.test.ts` | Unpaid call, settled payment, expiry | None | HTTP 402 before payment. After a fixture settle, every SPEC field is present and `expiresAt` is 24 hours after `issuedAt`. Price fixture is 0.001 HBAR |
| 4 | 7-1 paid verdict, one testnet payment | `src/verdict/paid.ts`, `test/verdict/paid.live.test.ts` | The live test is skipped with `waiting` when the account or the balance is missing | One testnet payment of 0.001 HBAR, or none | A tx id, or the line `waiting` |
| 5 | 7-2 policy spy | `src/policy/VetDeliveryPolicy.ts`, `test/policy/spy.test.ts` | BLOCK and UNPROVEN fixtures | None | BLOCK calls the signature function zero times. UNPROVEN calls verify-now and keeps the signature count at zero until the verdict changes |
| 6 | 7-3 caps | `src/spend/spend.ts`, `test/spend/caps.test.ts` | Amount, asset, verdict, and the $0.05 agent wait | None | Over $0.10, over $1.00 in a day, a non-ALLOW verdict, and an asset other than HBAR or HTS USDC are rejected. An agent payment over $0.05 stays unsigned. A self-funded trial at $0.05 passes the wait check |
| 7 | 7-3 HIP-336 allowance | `src/spend/allowance.ts`, `test/spend/allowance.test.ts` | The failure case | One testnet transaction that exceeds the allowance, or none | The failed transaction is retained, or the line `waiting` |
| 8 | 7-4 topic | `src/hcs/topic.ts`, `test/hcs/topic.test.ts` | Memo, submit key, empty admin key, 1024 byte ceiling, message kinds | One topic create plus the fixture messages, or none | The topic matches SPEC item 7-4, or the line `waiting` |
| 9 | 7-4 mirror verify | `src/hcs/verify.ts`, `test/hcs/verify.test.ts` | Row-by-row compare against a mirror fixture, then a live topic when seq 8 has a topic | Read of the mirror | Every verify row equals the mirror row, or the line `waiting` |

## After 7-1 through 7-4

These rows stay on testnet. They start after seq 1 through seq 9 are each either passing or `waiting`.

| Seq | Feature | Planned paths | Tests written first | Live tx | Done when |
|---|---|---|---|---|---|
| 10 | 7-5 verify-now on testnet | `src/verify/now.ts`, `test/verify/now.test.ts` | Refusal codes, the 24 hour host cap, `pending` at 25 seconds | One trial, or none | ALLOW with the two HCS messages, or BLOCK with zero agent signatures, or `pending` and an id, or `waiting` |
| 11 | 7-7 feedback | `src/erc8004/feedback.ts`, `test/erc8004/feedback.test.ts` | Addresses and the ABI check | One feedback transaction after the HashScan ABI is in hand | A testnet tx id, or `waiting` while the ABI or the account is missing |
| 12 | 7-6 escrow | `src/escrow/schedule.ts`, `test/escrow/schedule.test.ts` | Threshold, admin, 24 hour lifetime | One payout and one failed judge-only transaction, or none | Both results recorded, or `waiting`. Window 2026-12-05 15:00–18:00 JST |
| 13 | 7-9 catalog, demo, judge path, page | `src/catalog/count.ts`, `src/demo/run.ts`, `src/judge/check.ts`, `test/judge/check.test.ts`, page `/hedera` | Expiry, BLOCK spy already covered, demo rate limit | `demo/run` on testnet, or none | `npm run judge-check:hedera` passes with no key. Scene A is absent. A fresh clone is green, or live ids are `waiting` |

## Outside this table

| Item | Why it is outside |
|---|---|
| Mainnet payments, including the mainnet leg of item 7-9 and the mainnet leg of the field check | The first build boots only on testnet and sends no mainnet transaction |
| Item 7-8 self-hosted facilitator | It starts only after a recorded mainnet `INVALID_SIGNATURE` |
| Uniswap box | It starts on 2026-12-05 at 09:00 JST only when items 7-1 through 7-5 are at least 60 percent complete |
| ENS ruleset | The 2026-12-02 prize text has no Continuity mark on the ENS prize |
| vet402 repository | It receives only the tag `pre-agenticmarkets-2026`. No code changes there during the event |

Commit subjects follow the feature column. Each subject names one seq. The commits contain no key material and no local key path.
