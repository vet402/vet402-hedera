# vet402 on Hedera

This document is the build spec for `docs/agentic-markets-2026/specs/SPEC.md`.

vet402 classifies a payee before a Hedera agent signs. A payee with delivery evidence is ALLOW. A payee with no delivery evidence is UNPROVEN. vet402 pays one trial for an UNPROVEN payee with vet402's own money, raises the payee to ALLOW after delivery, and the agent pays after that. A payee that took a payment and returned no delivery is BLOCK, and the agent signature count for that call stays at zero.

Closing line for the README:

> vet402 takes the first-payment risk so your agent doesn't.

Allowlist line for the README:

> vet402 decides what goes on the allowlist, from delivery evidence it pays for itself.

Lisbon line for the README, as a description of past prize ideas:

> At ETHGlobal Lisbon, Hedera's prize ideas included verifying delivery through HCS.

vet402 pays for that proof with its own money.

## First-build safety

The first build runs on Hedera testnet. The process starts only when `HEDERA_NETWORK` equals `testnet`. Any other value, including an empty value, stops the process before a client is created and before a key file is opened.

Mainnet amounts in this document are ceilings from the event plan dated 2026-11-27. The first build sends no mainnet transaction.

On 2026-12-02 at 14:50 JST the testnet mirror showed accounts `0.0.11697046` and `0.0.11697054` for the two planned addresses, with 10 HBAR each from the public faucet. If an account or a balance is missing, live transaction steps record `waiting` and the work moves to the next step.

## Prize text recorded on 2026-12-02

The prize text of that date marks Built on Hedera at $1,000 and Build with Uniswap at $2,000. The $1,000 prize is an equal split among eligible projects. The Uniswap prize pays $1,000 for first place and $1,000 for second place.

Eligibility for the Hedera prize asks for substantive new work during the event, a public GitHub repository with a before record and a during record, and a demo video of the new work. The prepared video length is 3 minutes 40 seconds. That length is inside a 2 to 4 minute window and inside the prize text's 5 minute limit.

The new Hedera services in this spec are the Agent Kit policy, the HIP-336 allowance, the HCS topic, the scheduled transaction in item 7-6, and the ERC-8004 feedback. The README uses the prize's phrase for services that were absent from the pre-event build.

The ENS prize on that page has no Continuity mark. Items 7-1 through 7-9 contain no ENS ruleset.

Whether one pre-event purchase is enough for the prize line about a project that already exists on Hedera is unconfirmed. CONTINUITY.md records the purchase and leaves that prize line open.

## 7-1. Verdict API

`GET /api/hedera/verdict?url=` answers an unpaid call with HTTP 402. After a testnet payment of 0.001 HBAR settles, the route returns a signed verdict.

| Field | Content |
|---|---|
| verdict | ALLOW, UNPROVEN, or BLOCK |
| paidTests30d | count over 30 days |
| delivered30d | count over 30 days |
| lastDeliveredAt | time of the last delivery |
| evidence | list of objects with txId and hcsSeq |
| signedBy | signer id |
| signature | signature over the verdict |
| issuedAt | time the verdict was issued |
| expiresAt | 24 hours after issuedAt |

`GET /api/hedera/verdict/free` returns the counts only. The free response has no signature fields.

The event plan prices a mainnet verdict at 0.02 USDC or 0.5 HBAR, with both assets listed in `accepts`. The mainnet USDC path is published after the testnet path has passed. The first build serves the testnet price only.

Acceptance:

- An unpaid call to the paid route returns HTTP 402.
- A settled testnet payment of 0.001 HBAR returns every field in the table.
- `expiresAt` is 24 hours after `issuedAt`.
- The free route returns `paidTests30d` and `delivered30d` and has no `signature` field.
- A missing testnet account or a missing balance produces no transaction. The step result is `waiting`.

## 7-2. VetDeliveryPolicy

`VetDeliveryPolicy` is an `AbstractPolicy` for Hedera Agent Kit v4. Before a transfer tool or an x402 tool runs, the policy reads the payee verdict.

- ALLOW, and the payment is inside the item 7-3 caps: the tool may continue to signature.
- UNPROVEN: the policy calls verify-now and waits for the result.
- BLOCK: the tool stops.

Acceptance:

- A spy test observes the signature function.
- When the verdict is BLOCK, that function is called zero times.
- When the verdict is UNPROVEN, verify-now is called, and the signature function stays at zero calls until the verdict changes.

## 7-3. Spend caps

The spend module is `spend.ts`. Caps:

| Cap | Amount |
|---|---|
| One agent payment | $0.10 |
| One day of agent payments | $1.00 |
| Mainnet total | $1.00 |
| Mainnet mode stops at | $0.90 |

The spend path accepts HBAR and HTS USDC. The spend path requires verdict ALLOW.

An agent payment above $0.05 waits for a human decision before signature. A self-funded vet402 trial stays at or under $0.05 and can proceed while unattended.

HIP-336 allowance runs on testnet. One transaction that fails because it exceeds the allowance is retained.

The 2026-11-27 planning rate was 1 HBAR = $0.0543, taken from the Hedera mainnet fee table on that date. That rate is the arithmetic behind the ceiling table in this item.

Mainnet ceiling table at that rate. The first build leaves this table unspent.

| Item | Unit | Count | Subtotal |
|---|---|---|---|
| Account creation for B. A already exists | $0.05 | 1 | $0.05 |
| USDC token associate | $0.05 | 2 | $0.10 |
| HCS topic create | $0.01 | 1 | $0.01 |
| HCS message | $0.0008 | 250 | $0.20 |
| Verdict purchases, counted as spend, paid in HBAR on mainnet at 0.5 HBAR | $0.027 | 5 | $0.135 |
| One third-party check on Hedera mainnet | at or under $0.10 | 1 | $0.10 |
| Self-funded verify-now trials on Hedera mainnet | at or under $0.05 | 2 | $0.10 |
| Self-hosted facilitator transfer fees | $0.0001 | 20 | $0.002 |
| Total | | | $0.697 |

The remainder under $0.90 is $0.303. Allowance and escrow stay on testnet. HCS writes stop when the event ends. Continuing those writes is outside this event build.

Mainnet event payments in the plan use HBAR. Obtaining mainnet USDC would require an exchange. That exchange is outside this build.

Acceptance:

- Fixture tests reject a payment above $0.10, a day above $1.00, a non-ALLOW verdict, and an asset other than HBAR or HTS USDC.
- An agent payment above $0.05 stays unsigned in the fixture.
- A self-funded trial fixture at $0.05 passes the human-wait check.
- On testnet, one HIP-336 transaction that exceeds the allowance fails and is retained.
- A missing testnet account or a missing balance produces no transaction. The step result is `waiting`.

## 7-4. HCS audit

One topic. The memo is `vet402 x402 purchase receipts v1`. The topic has a submit key held by vet402. The create transaction leaves the admin key empty. Each message is at most 1024 bytes.

| kind | Fields |
|---|---|
| purchase | delivered, promise_ok, latency_ms, response_sha256, paid_by (`vet402` or `agent`), and the rules version then in force |
| verdict | includes from and to |
| refusal | the refusal record |
| policy_changed | the policy change |
| daily_root | the daily root |
| budget_reached | the cap that was hit |

A third party is stored as a hash of the URL.

`GET /api/hedera/audit/verify` matches a direct mirror-node read on every row.

The promise fields are read from the seller's HTTP 402 `outputSchema` and description.

Acceptance:

- The topic memo, the submit key, the empty admin key, and the 1024 byte ceiling match this section.
- Every row from the verify route equals the mirror-node row for the same sequence.
- A missing testnet account or a missing balance produces no transaction. The step result is `waiting`.

## 7-5. verify-now

vet402 buys one trial of an UNPROVEN third party with vet402's own money.

- Delivery raises the verdict to a provisional ALLOW. HCS receives a `purchase` message with `paid_by: vet402` and a `verdict` message from UNPROVEN to ALLOW. The agent may pay after that.
- No delivery sets BLOCK. The agent signature count for that call stays at zero.

The provisional ALLOW lasts 24 hours. One retest runs inside that window. The agent's own payment result is also written to HCS. A failed delivery returns the seller to BLOCK immediately.

Range: Hedera and Base Sepolia. The buyer in this repository pays the trial. The first build covers Hedera testnet only. The host must be in the ledger or in the Hedera catalog. Any other host returns HTTP 422 `not_in_ledger`. This limit is the SSRF control.

Price ceilings:

- A Base Sepolia trial is at or under $0.01 in test funds.
- A Hedera mainnet self-funded trial is at or under $0.05 and counts toward the mainnet allocation in item 7-3.

Above the ceiling, the response is HTTP 422 `price_above_ceiling`.

Other refusals before payment:

| HTTP | Code |
|---|---|
| 400 | invalid_url |
| 422 | `not_in_ledger` |
| 422 | `not_x402` |
| 422 | `unsupported_network` |
| 422 | `price_above_ceiling` |
| 503 | budget_exhausted |
| 429 | HTTP status only |

A call that is still running at 25 seconds returns `pending` and an id. The result is readable from HCS and from `GET /api/hedera/verify-now/<id>`.

A seller failure after settlement is a verification result. The settled payment stands. The HTTP 402 description and the docs say so.

Who may start a self-funded trial:

- The inside of `VetDeliveryPolicy`.
- The testnet route `demo/run`.

An external paid verify-now uses the same paid pattern as item 7-1. The trial starts only after the caller's payment has settled.

Daily ceilings for self-funded trials: 30 trials across all networks, and $0.30 in total. The same host is tried at most once per 24 hours. A Hedera mainnet self-funded trial stays at or under $0.05 and inside the mainnet allocation. When a ceiling is hit, the response stays UNPROVEN and HCS receives `budget_reached`.

The vet402 repository gets no code changes during the event. The verify-now entry, the payment nonce argument, and the `hcs` field live in this repository.

The first build implements the Hedera testnet path. Mainnet trials are outside the first build.

Acceptance:

- One testnet UNPROVEN host produces either a provisional ALLOW with the two HCS messages, a BLOCK with zero agent signatures, or `pending` plus an id.
- Each refusal code in the table is covered by a fixture.
- A second trial of the same host inside 24 hours returns UNPROVEN and writes `budget_reached`.
- A missing testnet account or a missing balance produces no transaction. The step result is `waiting`.

## 7-6. Escrow, optional seller path

The submission text calls this an optional seller opt-in path. The video time for this path is at most 10 seconds.

The operator-demo seller C is the only seller for the two testnet transactions below. The payee of C is escrow account E. E uses a 2-of-2 threshold key held by the judge and the buyer. vet402 creates a ScheduleCreate from E to C. The schedule admin is the judge. The schedule lifetime is 24 hours. After delivery, the judge submits ScheduleSign.

The two testnet transactions:

- One payout.
- One failed transaction showing that the judge key alone cannot move the funds.

The build window for this item is 2026-12-05 15:00–18:00 JST. It comes after items 7-1 through 7-4.

Acceptance:

- Both transaction ids are on testnet and are listed with their HCS sequences.
- A missing testnet account or a missing balance produces no transaction. The step result is `waiting`.

## 7-7. ERC-8004 feedback on Hedera testnet

At least one feedback transaction.

| Contract | Address |
|---|---|
| Identity | `0x4c74ebd72921d537159ed2053f46c12a7d8e5923` |
| Reputation | `0xc565edcba77e3abeade40bfd6cf6bf583b3293e0` |

The ABI is taken from the HashScan verified source after the event starts. Until that ABI is in hand, the feedback step records `waiting`. An HCS-14 UAID is outside this build.

Acceptance:

- One testnet feedback transaction id is recorded after the ABI is aligned.
- Before that alignment, the step result is `waiting` and no transaction is sent.

## 7-8. Self-hosted facilitator

This item starts only after a mainnet settle through Blocky402 has returned `INVALID_SIGNATURE`. The first build stays on testnet, so this item stays unbuilt during the first build.

When the condition has been observed, the facilitator is:

- `@x402/hedera@2.32.0`, path `./exact/facilitator`, `ExactHederaScheme` verify and settle.
- `@x402/core/facilitator`, `x402Facilitator`.
- License Apache-2.0.
- Key type ECDSA.
- `aliasPolicy` default reject.
- Account `0.0.10968738` pays the fee.

The README, the submission text, and the video then use the words "self-hosted facilitator" and identify it as Hedera's facilitator package. They state the reason for the switch. They name Blocky402 as the service that returned `INVALID_SIGNATURE`.

`package.json` at commit `688543a2bd7092ed0e97ef71b5846781b96b08a6` pins `@x402/hedera` to 2.31.0. This item uses 2.32.0. The two versions stay labeled with their own commits.

Acceptance:

- The item has no transaction until a recorded mainnet `INVALID_SIGNATURE` exists.
- A purchase whose failure is `INVALID_SIGNATURE` stays out of BLOCK.

## 7-9. Acceptance against the public AgentIndex behaviors

The tests below are the behaviors this build demonstrates. AgentIndex is the public reference for the same questions. The wording here states the vet402 result that the test must show.

| Check | Pass |
|---|---|
| One purchase writes `delivered`, `promise_ok`, and `latency_ms` to HCS | The three fields are on the purchase message |
| Third parties paid by the new code during the event | 20 or more, excluding the operator demo, counted by `/api/hedera/catalog` and by HCS. One or more of those payments is on Hedera mainnet. Mainnet payments are outside the first build |
| BLOCK evidence | At least one BLOCK example is a third party, shown as a URL hash |
| Stop and cap | The spy shows zero signature calls on BLOCK. One over-cap failure is retained |
| UNPROVEN to ALLOW | At least one third party moves from UNPROVEN to ALLOW under the new code during the event. HCS has the `verdict` message and an earlier `purchase` with `paid_by: vet402`. A Hedera case is the evidence this build prefers |
| Mirror match | Item 7-4 matches on every row. A mainnet topic comparison is outside the first build |
| Sold verdict | The verdict purchase has a txId. An external tool verifies the signature |
| Price check | One seller that returns a price is compared with a same-kind third party in the ledger. The comparison is third in the cut order. One result is stored on the verdict. This check is dropped before items 7-1 through 7-8 if time runs out |
| Failed lookups | A payment failure and an HTTP 4xx stay in the unverified class. The seller's delivery record is unchanged by those outcomes. `INVALID_SIGNATURE` stays out of BLOCK |
| Expiry | A verdict past `expiresAt` is unused by the policy |
| Agent Kit | A real Agent Kit tool stops on BLOCK |
| Fresh clone | `npm run judge-check:hedera` passes with no key. `POST /api/hedera/demo/run` and the Judge box on `/hedera` are part of that pass |

`POST /api/hedera/demo/run` accepts one call per minute and returns a transaction id for each stage.

## Page `/hedera`

One page. Order from top to bottom:

1. Judge box, 60 seconds.
2. ALLOW.
3. UNPROVEN.
4. vet402 pays the trial with its own money.
5. ALLOW.
6. BLOCK.
7. Mirror-node comparison.
8. Uniswap stage, under the gate in CONTINUITY.md.

The figure above the Judge box says: for a seller on a chain in the verify-now range, vet402 pays the trial with its own money, the verdict is written to a Hedera HCS topic, and the policy reads that topic before a signature.

The Judge box has three scenes. Each button opens a sequence range on the same topic.

- Scene A is a seller whose public score looks strong while a real vet402 payment found no delivery, shown as a URL hash, with BLOCK and zero signatures. The source documents used for this spec contain no such example. Scene A is omitted until a ledger row is found. No example is invented.
- Scene B is a new seller. vet402 pays the trial, the verdict becomes ALLOW, and the agent pays.
- Scene C is the mirror-node comparison of the same HCS sequence.

The judge path is testnet only. The first build includes no mainnet demo agent.

Acceptance:

- A fresh clone passes `npm run judge-check:hedera` with no key.
- Scene A is absent from the page while no ledger example is recorded.
- `demo/run` returns testnet transaction ids, or the step result is `waiting` when the account or the balance is missing.

## Measurement and field checks

These checks are event evidence. Mainnet transactions in them are outside the first build.

Item 16. During the first six hours of the event, the new code pays one Hedera mainnet third party at or under $0.10, and two testnet third parties, one payment each. Each result is ALLOW, BLOCK, or unverified. A payment failure and an HTTP 4xx are unverified and leave the seller's delivery record unchanged. If the Hedera third-party count that can carry the core scene is zero, the core scene uses a Base Sepolia third party, the Hedera scenes are the verdict sale, the HCS audit, and the policy stop, and the README states that count. The operator demo stays the labeled pre-signature stop. Acceptance is a table in the README with three transaction ids, three HCS sequences, and three classes, or a written zero for a leg that had no third party.

Item 17. On the first day, measure ten verify-now intervals from payment to a delivery verdict. The samples may be testnet, Base Sepolia. Record the median, the maximum, and the method in this specs directory. If the median is over 25 seconds, the core video scene is split into two scenes and the measured duration is shown on screen. The picture is kept at normal speed. Acceptance is the written measurement matching the video. Until ten samples exist, this spec contains no duration.

Item 18. Before the event, the work is a read of the existing ledger. The target row is a third party whose payment settled, whose response was not a delivery, and whose public reputation score looks strong. The row is stored as a URL hash. A found row is rechecked with the new code during the event and shown as BLOCK with zero signatures. The submission gains one sentence only when a row exists: "Scores can look good while the seller still takes money and sends nothing. vet402 checks with a real payment." If no row exists, item 18 and scene A are omitted.

## Uniswap box

The box is specified in CONTINUITY.md and sits outside items 7-1 through 7-9. It starts on 2026-12-05 at 09:00 JST only when the acceptance checks for items 7-1 through 7-5 are at least 60 percent complete. Otherwise that day returns to the Hedera items. The build window is 09:00–15:00 JST. FEEDBACK.md, the feedback form and the README pointers are finished in 15:00–18:00 JST next to item 7-6, in the slot that held the ENS work dropped on 2026-12-03. Feature freeze is 2026-12-05 18:00 JST.

The build list in this file is items 7-1 through 7-9, the page, and the measurement checks above. A revenue ledger, a prediction market, and any venue outside Hedera testnet plus the gated Uniswap box are outside this file.
