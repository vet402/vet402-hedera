# vet402-hedera

## What it does

An x402 seller with no delivery record can take an agent's payment and leave nothing to check. vet402 pays that seller once, from its own account, and writes the delivery result to a Hedera HCS topic. A Hedera agent pays the seller only after that topic verdict is ALLOW.

Uniswap judges: the Base mainnet run is in the Uniswap section (README line 261).

The Base path reads its verdict from the vet402 API, not from HCS. Topic sequence 10 only records that payment.

## Architecture

```mermaid
flowchart LR
  agent[agent] --> policy[VetDeliveryPolicy]
  policy -->|UNPROVEN| trial["vet402 trial buy"]
  trial --> seller[seller]
  trial --> verdict["verdict (HCS topic)"]
  verdict -->|ALLOW| kit[Agent Kit transfer]
  verdict -->|ALLOW| exact[Uniswap EXACT_OUTPUT]
  exact --> usdc[USDC transfer]
  kit --> seller
  usdc --> seller
```

The trial buy runs while the stored verdict is UNPROVEN. The Agent Kit transfer and the Uniswap EXACT_OUTPUT run after the verdict is ALLOW. `VetDeliveryPolicy.shouldBlockPreToolExecution` in `src/policy/VetDeliveryPolicy.ts` lines 41-57 returns true for BLOCK and for UNPROVEN. On ALLOW it also returns true when the spend is outside the cap, and returns false when the spend is inside the cap.

## Quick start

A judge can run this without a key.

```
git clone https://github.com/vet402/vet402-hedera.git
cd vet402-hedera
npm ci
HEDERA_NETWORK=testnet npm test
npm run -s judge-check:hedera
PORT=8787 HEDERA_NETWORK=testnet npm run serve
```

In a second shell, while serve is up:

```
curl -sS -D - http://127.0.0.1:8787/api/hedera/verdict
curl -sS http://127.0.0.1:8787/hedera
```

The unpaid GET returns HTTP 402 and an x402 `accepts` body. `payTo` is `0.0.11697046` and `maxAmountRequired` is `100000`. The body note says `payment acceptance is not live on this public host` (`src/server/serve.ts` lines 12-25 and 46-66). `POST /api/hedera/demo/run` returns HTTP 503 when `HEDERA_OPERATOR_ID` or `HEDERA_OPERATOR_KEY` is unset (`src/demo/run.ts` lines 51-52, `src/server/serve.ts` lines 120-123).

On 2026-12-05, Node 24 running `HEDERA_NETWORK=testnet npm test` in this worktree reported 165 pass and 0 fail. `npm run -s judge-check:hedera` prints `judge-check:hedera pass` and does not need a key.

The Uniswap v4 hook tests need the submodules: `git submodule update --init --recursive`, then `cd contracts && forge test`. On 2026-12-05 that reported 6 passed and 0 failed.

The `*-testnet.ts` scripts below send testnet transactions and stop unless `HEDERA_NETWORK` is `testnet`. `scripts/uniswap-base-mainnet.ts` can send on Base mainnet, but only with `DRY_RUN=0` and `BASE_MAINNET_APPROVED=2026-12-05`. Without those it quotes and stops. The names below are the environment variables each script reads. Values stay off this page.

```
HEDERA_NETWORK=testnet node scripts/e2e-testnet.ts
```

Environment: `HEDERA_NETWORK`

```
HEDERA_NETWORK=testnet node scripts/agentkit-testnet.ts
```

Environment: `HEDERA_NETWORK`

```
HEDERA_NETWORK=testnet node scripts/hip336-testnet.ts
```

Environment: `HEDERA_NETWORK`

```
HEDERA_NETWORK=testnet node scripts/uniswap-swap-testnet.ts
```

Environment: `HEDERA_NETWORK`, `VET402_KEY_PATH`, `UNISWAP_API_KEY`

```
DRY_RUN=1 node scripts/uniswap-base-mainnet.ts
```

Environment: `DRY_RUN`, `UNISWAP_API_KEY`. A live run also reads `BASE_MAINNET_APPROVED` and `VET402_KEY_PATH` (or `BASE_PAYER_PRIVATE_KEY`).

## Evidence

Testnet accounts: A `0.0.11697046` is vet402. B `0.0.11697054` is the stand-in seller. C `0.0.11728467` is the agent. D `0.0.11741254` is a new account with no delivery record, created on 2026-12-05.

The public page https://vet402-hedera.vercel.app/hedera reads topic `0.0.11716583` sequences 1-9 from the mirror and marks sequences 1-6 as `test fixture` (`public/hedera.html` lines 166, 168, and 196).

| What | When | ID | Link |
|---|---|---|---|
| Pre-event Hedera mainnet x402 purchase. CRYPTOTRANSFER SUCCESS. vet402 account `0.0.10968738` paid 5554939 tinybar to the seller's payTo `0.0.10963430`. Blocky402 fee payer `0.0.10571514` paid the 369603 tinybar fee. | 2026-11-27T02:21:17Z | `0.0.10571514-1795746070-806477451` | [HashScan](https://hashscan.io/mainnet/transaction/0.0.10571514-1795746070-806477451) |
| Account D created | 2026-12-05 | `0.0.11697046-1796453306-819677508` | [HashScan](https://hashscan.io/testnet/transaction/0.0.11697046-1796453306-819677508) |
| HCS topic. Sequences 1-6 are the test fixture in `src/hcs/topic.ts` lines 34-55. Sequences 7-9 are the live run. | sequences 7-9 on 2026-12-04 | `0.0.11716583` | [HashScan](https://hashscan.io/testnet/topic/0.0.11716583) |
| Sequence 7 purchase, `paid_by` vet402, the trial buy | 2026-12-04 | `0.0.11697046-1796387589-445943953` | [HashScan](https://hashscan.io/testnet/transaction/0.0.11697046-1796387589-445943953) |
| Sequence 8 verdict, UNPROVEN to ALLOW | 2026-12-04 | `0.0.11716583` sequence 8 | [HashScan](https://hashscan.io/testnet/topic/0.0.11716583) |
| Sequence 9 purchase, `paid_by` agent | 2026-12-04 | `0.0.11728467-1796387603-836558968` | [HashScan](https://hashscan.io/testnet/transaction/0.0.11728467-1796387603-836558968) |
| Agent Kit `transfer_hbar_tool` to D. The policy stopped it. Account C's transaction list was the same before and after. No transaction was created. Record: `docs/agentic-markets-2026/AGENTKIT_TESTNET.md`. | 2026-12-05 | none | [record](docs/agentic-markets-2026/AGENTKIT_TESTNET.md) |
| Agent Kit transfer of 0.001 HBAR from C to B. SUCCESS. Same record. | 2026-12-05 | `0.0.11728467-1796453478-965926922` | [HashScan](https://hashscan.io/testnet/transaction/0.0.11728467-1796453478-965926922) |
| HIP-336 allowance approve. Record: `docs/agentic-markets-2026/HIP336_TESTNET.md`. | 2026-12-04 | `0.0.11697046-1796420382-650747061` | [HashScan](https://hashscan.io/testnet/transaction/0.0.11697046-1796420382-650747061) |
| HIP-336 spend inside the allowance. SUCCESS. | 2026-12-04 | `0.0.11728467-1796420385-084124164` | [HashScan](https://hashscan.io/testnet/transaction/0.0.11728467-1796420385-084124164) |
| HIP-336 spend above the allowance. `AMOUNT_EXCEEDS_ALLOWANCE`. | 2026-12-04 | `0.0.11728467-1796420383-023825404` | [HashScan](https://hashscan.io/testnet/transaction/0.0.11728467-1796420383-023825404) |
| Scheduled Transaction `0.0.11735241`, created by this transaction. | 2026-12-04 | `0.0.11697046-1796420390-623479259` | [HashScan tx](https://hashscan.io/testnet/transaction/0.0.11697046-1796420390-623479259) and [schedule](https://hashscan.io/testnet/schedule/0.0.11735241) |
| ERC-8004 registration, agent 536 | 2026-12-04 | `0.0.11697046-1796380565-953574041` | [HashScan](https://hashscan.io/testnet/transaction/0.0.11697046-1796380565-953574041) |
| ERC-8004 feedback, second record, score 100. `feedbackUri` is the raw file `docs/agentic-markets-2026/erc8004/feedback-delivery.json`. | 2026-12-05 | `0.0.11697054-1796452723-946239306` | [HashScan](https://hashscan.io/testnet/transaction/0.0.11697054-1796452723-946239306) |
| Base mainnet, chain id 8453. Uniswap Trading API EXACT_OUTPUT swap, native ETH to exactly 5000 USDC units (0.005 USDC), after the vet402 verdict for a third-party x402 seller was ALLOW. Receipt status `0x1`. Record: `docs/agentic-markets-2026/UNISWAP_BASE_MAINNET.md`. | 2026-12-05T11:12:34Z | `0xff16afa22c74f63f5890790d5ffdc1746a10548c191e17d2bb29044565d87eac` | [BaseScan](https://basescan.org/tx/0xff16afa22c74f63f5890790d5ffdc1746a10548c191e17d2bb29044565d87eac) |
| Base mainnet. x402 v2 exact payment of those 5000 USDC units to the third-party seller `horizonpulse.dev` (payTo `0x5b32c973596078a967562ca652761404f19be0e9`). Receipt status `0x1`. The seller answered HTTP 200. | 2026-12-05T11:12:40Z | `0x8524bc6d7649e9bf7265dd056dc31246538e314bb2c7884e9995df98ef10cfab` | [BaseScan](https://basescan.org/tx/0x8524bc6d7649e9bf7265dd056dc31246538e314bb2c7884e9995df98ef10cfab) |
| Uniswap v4 hook on Unichain Sepolia. `VetDeliveryHook.beforeSwap` reverted the swap with `SellerNotAllowed` while the seller key was UNPROVEN (eth_call, revert data in the record). `VerdictRegistry.setVerdict` then stored ALLOW. Record: `docs/agentic-markets-2026/V4_HOOK_TESTNET.md`. | 2026-12-05T11:04:37Z | `0xe9ab2632a53123ab667a28d61fcde1feadf043ab7d94c2f4e5636976fdd4f0ef` | [Uniscan](https://sepolia.uniscan.xyz/tx/0xe9ab2632a53123ab667a28d61fcde1feadf043ab7d94c2f4e5636976fdd4f0ef) |
| The same v4 swap through the hook after ALLOW. Receipt status `0x1`. Hook `0x302548d557cB65FC4579523B94899f56E1328080`. | 2026-12-05T11:04:56Z | `0x2380aedf1b972b8fd9618796f56808046fe76eb08845d61bbf5d856bc5a20d9e` | [Uniscan](https://sepolia.uniscan.xyz/tx/0x2380aedf1b972b8fd9618796f56808046fe76eb08845d61bbf5d856bc5a20d9e) |
| HCS sequence 10 on topic `0.0.11716583`, kind `external_settlement`. It records the Base mainnet run: verdict ALLOW at 2026-12-05T11:12:29Z, swap and payment hashes, chain `eip155:8453`. HCS is the audit log for a payment that settled on another chain. | 2026-12-05T11:41:31Z | `0.0.11697046-1796470888-236880090` | [HashScan](https://hashscan.io/testnet/transaction/0.0.11697046-1796470888-236880090) |
| Test path. Uniswap EXACT_OUTPUT swap on Unichain Sepolia, chain id 1301. 10000 USDC base units. Receipt status `0x1`. | 2026-12-05T06:46:22Z | `0x2673f17a73cf45c08fa43a6c8d412026c902478a9319b03e5a095c9fdca2985c` | [Uniscan](https://sepolia.uniscan.xyz/tx/0x2673f17a73cf45c08fa43a6c8d412026c902478a9319b03e5a095c9fdca2985c) |
| Test path. USDC transfer of 10000 units to seller B's key address on Unichain Sepolia `0x6a9ffaa29dbad4176d5b75bb568cb3a4b2284573`. Receipt status `0x1`. | 2026-12-05T06:46:24Z | `0x7d01051f8b8a958384502c41c45529386ff8f0773c9d33a436249267a44fd829` | [Uniscan](https://sepolia.uniscan.xyz/tx/0x7d01051f8b8a958384502c41c45529386ff8f0773c9d33a436249267a44fd829) |
| Test path. Earlier Uniswap swap after a fixed ALLOW. Recorded in `FEEDBACK.md`. | see `FEEDBACK.md` | `0x12cc499144dd4229106eb8318c05d9b23a6a190a872bca1bda2c8e9c90b78b7b` | [Uniscan](https://sepolia.uniscan.xyz/tx/0x12cc499144dd4229106eb8318c05d9b23a6a190a872bca1bda2c8e9c90b78b7b) |
| Test path. Earlier EXACT_INPUT swap after sequence 8 was read as ALLOW. Recorded in `FEEDBACK.md`. | see `FEEDBACK.md` | `0x1d0e8f6decd6bc8163cfce6e93a14c789b851d869b682c458d5b167f8602566a` | [Uniscan](https://sepolia.uniscan.xyz/tx/0x1d0e8f6decd6bc8163cfce6e93a14c789b851d869b682c458d5b167f8602566a) |

## What is mocked / limits

Seller B is the stand-in that vet402 starts in `scripts/e2e-testnet.ts`. Topic `0.0.11716583` sequences 1-6 are test fixtures. Sequences 7-9 are the live testnet run. The public host returns the 402 `accepts` body and does not accept that payment. ALLOW from one delivered trial is a provisional verdict and it expires 24 hours later (`src/verify/now.ts` lines 12 and 271-275, `src/verdict/paid.ts` lines 1 and 53). The five mainnet rows are a mainnet path smoke test between two vet402 accounts. In `scripts/agentkit-testnet.ts` the payee account B is tied to HCS sequences 7 and 8 by the constant `SELLER_ACCOUNT` (line 15, read at line 175), because the HCS messages carry only the sha256 of the seller URL. On Unichain Sepolia the USDC recipient `0x6a9ffaa29dbad4176d5b75bb568cb3a4b2284573` is the address derived from seller B's key (`SELLER_B`, `scripts/uniswap-swap-testnet.ts` line 21). The topic read path in these scripts does not check the 24 hour expiry, and withinCaps in scripts/agentkit-testnet.ts line 491 always returns true. `VetDeliveryPolicy` covers only the two HBAR transfer tools, `transfer_hbar_tool` and `transfer_hbar_with_allowance_tool` (`src/policy/VetDeliveryPolicy.ts` lines 29-32). The hook checks a seller key that the swap caller passes in hookData, so it does not tie the swap to a payee, and the registry is written by the owner key. The Base mainnet path ran once on 2026-12-05 for about 0.007 USD, and the payer is the deployer address.

## AI usage

Cursor and Claude Code wrote the code in this repository. The commit trailers name Cursor and Claude Opus 5.5. Claude wrote the specs in `docs/agentic-markets-2026/specs`. Specs, prompts and the implementation brief are in docs/agentic-markets-2026/specs.

## Roadmap

- Serve the same ALLOW check from the vet402.com verdict API, so an Agent Kit policy can read a verdict without running this repository.
- Open a mainnet receipt topic once a third-party seller takes hedera:mainnet payments.
- Offer Scheduled Transaction escrow to sellers who opt in.

## Before this event

The line is the tag `pre-agenticmarkets-2026` on `vet402/vet402`, together with the pre-existing vet402 ledger. Event code in this repository starts on the other side of that line.

The tag is annotated. Its object is `99188c15928151eada84c0dacfc655e0aff0973f`, dated 2026-12-03T17:00:50Z, message `vet402 before ETHGlobal Agentic Markets 2026`. It points at commit `04da23750a142b1edb57d2641875e902d1a28bdd` (2026-12-03T12:52:09Z, `fix(usage): count keyed /check by the verdict chain, not the listing primary (#373)`).

Pre-existing vet402 ledger, as recorded in `docs/agentic-markets-2026/specs/CONTINUITY.md`:

- 11 chains. Settled 16,072. Delivered 14,759. Endpoints 9,946. Retrieved at 2026-11-26T22:18Z from `/api/v1/observatory/state`.
- Hedera mainnet ledger row, retrieved at 2026-12-02T04:11:24.979Z: settled 1, delivered 1.
- `688543a2bd7092ed0e97ef71b5846781b96b08a6` `feat: Hedera lane for L1 (hedera network, pre-agenticmarkets, product work) (#129)`
- `3962d3ef7ef6e48b26a8d25858697627a30cf60e` `fix(l1): put the Hedera lane first in the lane floor, hedera network (pre-agenticmarkets, product work) (#130)`
- Pre-event purchase `0.0.10571514-1795746070-806477451`

## Built during this event

Commits in this repository. The same commit is listed again when it also belongs to Uniswap, ERC-8004, or `/hedera`.

### seq 1-14d

- `08971c63b8ce5aad6f7b13f10a91ad9ad9e64bcd` seq 1: Boot stays on testnet
- `1dcf2b5e7401b5f18bac181a456331b7891f384f` seq 2: 7-1 free verdict
- `c6830c26bb925237286b48622c27df9e4b822f11` seq 3: 7-1 paid verdict, fixtures
- `6cca64200d7518c3bab9268d6d489b31d891913b` seq 4: 7-1 paid verdict, one testnet payment
- `85ff14ddad3f53e3b0336cf8d3d996bfd358b6eb` seq 5: 7-2 policy spy
- `4c432f49c9837e207073a28ad27c06297f94a645` seq 6: 7-3 caps
- `89a36040d8ba17132f4742d568a08d2b8e58c579` seq 7: 7-3 HIP-336 allowance
- `0fdedb0a15863ef775164e4b59332505c4771ccc` seq 8: 7-4 topic
- `209f635b8366d65fbcfdcbcdd2ebe492a656a94d` seq 9: 7-4 mirror verify
- `10f4d831d6b33c543122e747f2087bbd2d4b7da7` seq 10: 7-5 verify-now
- `ad8105b9c4cce81ffe74896dd9d6d6a6598b7e8f` seq 10: status line waiting
- `bb18cc90adb66c34c42b778d2da76f474dc3c1e9` seq 11: 7-7 feedback
- `ae804adf774cb83765a19da1a66d9f702d90dfde` seq 11b: 7-7 register and feedback on testnet
- `f2fed7f1919babaa41b56ff5a2bbc92737ad6635` seq 13: 7-9 catalog, demo, judge path, page
- `a1aafe46cdf339745774b222aa124df84fabea6e` seq 14: mainnet mode with a $0.90 stop
- `e41bb122d0a0fb56ddfe763720892f635063b486` seq 14b: mainnet send paths behind the $0.90 stop
- `f93c1b294ae91d8e66257ccfb014bacf20e2a588` seq 14c: count actual mainnet fees and only successful rows
- `d153398a93fbac9ad48b463b004a7d7a824b90cf` seq 14d: HCS ceilings from the live mainnet estimate

### 2026-12-05

- `e2651572dfa0805dc75d5111e78b50b4288840d1` `test: run test/**/*.test.ts so Node 24 finds the suite, engines node>=22`
- `a613c2a83183b89837e85d9b0d159d5b312bb6ed` verdict: unpaid GET returns an x402 accepts body, drop /api/hedera/catalog
- `7a1a315a74a58d8fce117d04c4a62801a21c0c1d` erc8004: score feedback from the HCS delivery and point feedbackUri at the JSON
- `aa9f60e3f65a688f638f30a14e565f2e7184d288` docs: record the second ERC-8004 testnet feedback
- `4fe9818cd7e55a69609a15ddeee12e107d24c04a` docs: record the account B spend for the second ERC-8004 feedback
- `382c3ca77d287ae6094bfb245c9a5025aa344378` demo: fill the public topic table from the testnet mirror
- `888fff31878c54b28d182d3a48b5e080d58d7aef` uniswap: quote EXACT_OUTPUT for a fixed tokenOut amount
- `fcc82a870a3b0889f5f3cfb13b28f5a1f6bded6c` uniswap: pay 0.01 USDC after that seller's ALLOW
- `738ada2bef837c7023da46353379545d755d2394` docs: record the 2026-12-05 exact-output swap and USDC transfer
- `859cf1caa3eeb19f4604bc874198ad1f888b3171` policy: judge a transfer by the recipient account id
- `9d04f1639a0193bb650e0167de9e9a4fe4680eb6` agentkit: record a blocked transfer and an ALLOW transfer on testnet
- `4607d8e4cc180aa8a99be5c2284f54a5bd269452` docs: record the account A spend for creating account D
- `933672d99356d61b65753741c0be56776d602191` x402: build a v2 exact EIP-3009 payment header
- `6900846581fa899d039db04bf2d502815664e434` uniswap: accept Base chainId 8453 and a caller USDC
- `5d225e03b207f3fcf32f076445ce2da8eb492475` uniswap: quote Base ETH for a seller USDC amount and stop before send
- `384440bef5275f7731b29ed068660e274fd6e41f` uniswap: record the 2026-12-05 Base dry run that stopped on the check
- `7e546ba95596877f6400c91a2eb0cb920b3995b7` uniswap: pay from the funded deployer, check the verdict by listing URL, Base dry run ALLOW
- `ecfa4075e439f4eee5c29d5c7f4e8c275501b60c` uniswap: Base mainnet swap and third-party x402 payment after ALLOW, README and FEEDBACK lead with it
- `19c5bb1594c99cbff5e2ec078756fc36fc5a984f` docs(readme): restore the Built lists that ecfa407 cut, keep the Base mainnet rows and section
- `88ee14b189ba0881c11bb8c00574251d291b06b5` docs(video): the Uniswap cut shows the Base mainnet swap and payment
- `d48535f5dae95b17bb34f952cd28d6c74f5b9b72` pin v4-periphery at the last commit that still has BaseHook
- `09f3e4910b65456e277672831cdf8fa9c6d8a10f` stop a v4 swap in beforeSwap unless the seller verdict is ALLOW
- `ca35c8827e629d8918ad3d00218801ec08974ac6` broadcast the v4 hook only on Unichain Sepolia
- `752f72cdc7f2fc31d7cc6068b2409fec7de1c75a` record the Unichain Sepolia hook deploy and the ALLOW swap
- `142a63ca7d0f6c1971b991a16da5876a29af3d21` docs(readme): v4 hook evidence, quick start for forge, Uniswap section
- `2f95b4aadb9a87baa07cd9c5371e697142e2e16c` docs(feedback): say up front that the Base mainnet script sent the swap and the payment
- `a24380b7ed2f6deb04574f2e6e604247c0e622ef` uniswap: stop after three live attempts and when the payTo is a vet402 address, dry runs keep their own record
- `6b9c23d8e30d6b4e2324ff437c6cb4411382adad` docs: test count, Base dry run in quick start, hook hookData limit, seller third-party evidence
- `ba8478a6c3b745510c0185d2cad21516ca407631` docs(video): the Uniswap cut shows the ALLOW check time for 2 seconds
- `2285e72faab38ddaef24bb2343d7204f93ef7515` docs(readme): Base script line numbers after the attempts cap and the vet402 address check
- `e9356e25f4fd9f5e05065e3efbbfcaaaea582101` hcs: record the Base mainnet run as sequence 10, the /hedera table names it, README and docs cite it
- `87cb9154a038fa0a5968360a4883fb34d90d088d` docs(readme): test count 165 after the HCS record test
- `e214fef862af00f051b6b81da6ff311a579fe772` docs(readme): list the last 2026-12-05 commits
- `73a1f3cb1f157da0afcc5edc57387fdd50d66ae5` uniswap: a broken attempts file stops the run, dry run record is untracked
- `57ea16d424487f0d95fe09d9003f1ef04c63c388` docs(readme): point Uniswap judges to the Base run, say the Base verdict comes from the vet402 API, policy covers two HBAR tools
- `5e6a520db47ab8712423419a76140b96933481e3` demo: shorter summary for the external_settlement row so the Note column stays on screen
- `753ced364fc468938d426b0c9ae0e52c77c2b435` docs(video): the end card names sequence 10 as the record of the Base payment

### Uniswap

- `e0d4ab922e01a26fb7b1704ab061f945a1907270` uniswap: payWithAnyToken after ALLOW
- `909aa0c1bda4c27dd339fe300e2a600a7ab8dcda` uniswap: testnet swap on Unichain Sepolia after ALLOW
- `888fff31878c54b28d182d3a48b5e080d58d7aef` uniswap: quote EXACT_OUTPUT for a fixed tokenOut amount
- `fcc82a870a3b0889f5f3cfb13b28f5a1f6bded6c` uniswap: pay 0.01 USDC after that seller's ALLOW
- `738ada2bef837c7023da46353379545d755d2394` docs: record the 2026-12-05 exact-output swap and USDC transfer
- `933672d99356d61b65753741c0be56776d602191` x402: build a v2 exact EIP-3009 payment header
- `6900846581fa899d039db04bf2d502815664e434` uniswap: accept Base chainId 8453 and a caller USDC
- `5d225e03b207f3fcf32f076445ce2da8eb492475` uniswap: quote Base ETH for a seller USDC amount and stop before send
- `384440bef5275f7731b29ed068660e274fd6e41f` uniswap: record the 2026-12-05 Base dry run that stopped on the check
- `7e546ba95596877f6400c91a2eb0cb920b3995b7` uniswap: pay from the funded deployer, check the verdict by listing URL, Base dry run ALLOW
- `ecfa4075e439f4eee5c29d5c7f4e8c275501b60c` uniswap: Base mainnet swap and third-party x402 payment after ALLOW, README and FEEDBACK lead with it
- `d48535f5dae95b17bb34f952cd28d6c74f5b9b72` pin v4-periphery at the last commit that still has BaseHook
- `09f3e4910b65456e277672831cdf8fa9c6d8a10f` stop a v4 swap in beforeSwap unless the seller verdict is ALLOW
- `ca35c8827e629d8918ad3d00218801ec08974ac6` broadcast the v4 hook only on Unichain Sepolia
- `752f72cdc7f2fc31d7cc6068b2409fec7de1c75a` record the Unichain Sepolia hook deploy and the ALLOW swap
- `2f95b4aadb9a87baa07cd9c5371e697142e2e16c` docs(feedback): say up front that the Base mainnet script sent the swap and the payment
- `a24380b7ed2f6deb04574f2e6e604247c0e622ef` uniswap: stop after three live attempts and when the payTo is a vet402 address, dry runs keep their own record

### ERC-8004

- `bb18cc90adb66c34c42b778d2da76f474dc3c1e9` seq 11: 7-7 feedback
- `ae804adf774cb83765a19da1a66d9f702d90dfde` seq 11b: 7-7 register and feedback on testnet
- `7a1a315a74a58d8fce117d04c4a62801a21c0c1d` erc8004: score feedback from the HCS delivery and point feedbackUri at the JSON
- `aa9f60e3f65a688f638f30a14e565f2e7184d288` docs: record the second ERC-8004 testnet feedback
- `4fe9818cd7e55a69609a15ddeee12e107d24c04a` docs: record the account B spend for the second ERC-8004 feedback

### /hedera

- `f2fed7f1919babaa41b56ff5a2bbc92737ad6635` seq 13: 7-9 catalog, demo, judge path, page
- `de50da18622145f3a62537c794862db856932adf` live: vercel entry for /hedera
- `a613c2a83183b89837e85d9b0d159d5b312bb6ed` verdict: unpaid GET returns an x402 accepts body, drop /api/hedera/catalog
- `382c3ca77d287ae6094bfb245c9a5025aa344378` demo: fill the public topic table from the testnet mirror

### README, tests, specs and video script on 2026-12-05

- `7abcf7d07f2846a37552bacee6987497b381948f` docs: rewrite the README around the judge path and the Uniswap lines
- `4506e53152ef2f4c4386839dac9e6ed621346345` docs: add the 200 second video script for the Continuity demo
- `e1a6b678ffe8a5f5c8c5c941a858e56920e68e24` docs: dates in UTC for the HIP-336 and ERC-8004 rows, roadmap, deliveryAllowed ends at line 124
- `3e75eb49ddbdd5f031219712a47773b0fab3fd75` docs(feedback): line ranges match the README
- `41727273699f97d2ca4f39ae9e6aff2cdf1ada07` test: write the status ledger to a temp copy so npm test leaves the tree clean
- `3f6c144d9c3f491f170265126fabdcd0b308fe28` docs(specs): add the implementation brief and the agent prompts, name the AI tools
- `34258f4b63359563694c6237304fa9b39045a7e7` docs(readme): trial before verdict in the diagram, state the account B and Unichain address bindings
- `89a11459c03db127e45594fddeeda735f9d2b1bb` docs(video): 10 cuts, escrow cut removed, cut 5 says recorded run, cut 8 points at third_party
- `80a5d3321d329d1b1862f104d9ec4f307e250c96` docs(readme): list the 2026-12-05 docs, test and spec commits
- `cb65dcd900d296bc592d6e14a69854faa33069ea` docs: publication note on the brief, AI names from the commit trailers, expiry and withinCaps limits
- `1c5b506d740857a4ac11fd6bab0b0e1e6a487458` docs(video): 9 cuts, 151 seconds, sequence 9 shown once before the Uniswap cut
- `0675b6a491d0115a31ef73fb27a1812f775fd8fc` docs(readme): list the last 2026-12-05 commits

## Uniswap

On 2026-12-05 vet402 paid a third-party x402 seller on Base mainnet with USDC that a Uniswap Trading API swap had made for that exact price. `scripts/uniswap-base-mainnet.ts` reads the vet402 verdict first and goes on only for ALLOW whose recorded terms match the live 402. It then asks the Trading API for an EXACT_OUTPUT quote of exactly the seller's USDC amount, sends the swap, checks the USDC Transfer in the receipt, and pays the seller with an x402 v2 exact payment. Swap [`0xff16afa2`](https://basescan.org/tx/0xff16afa22c74f63f5890790d5ffdc1746a10548c191e17d2bb29044565d87eac) and payment [`0x8524bc6d`](https://basescan.org/tx/0x8524bc6d7649e9bf7265dd056dc31246538e314bb2c7884e9995df98ef10cfab) both have receipt status `0x1`. The record is `docs/agentic-markets-2026/UNISWAP_BASE_MAINNET.md`.

On 2026-12-05 at 11:41:31Z topic `0.0.11716583` sequence 10 recorded the Base mainnet run (verdict ALLOW, check time, both Base hashes, chain `eip155:8453`). HCS is the audit log for a payment that settled on another chain. The script is `scripts/hcs-base-record.ts`.

The Unichain Sepolia runs stay as the test path.

On Unichain Sepolia a Uniswap v4 hook checks a vet402 registry before a swap. `VetDeliveryHook` reverts `beforeSwap` unless `VerdictRegistry` holds an unexpired ALLOW for the seller key passed in hook data. The swap reverted while the seller was UNPROVEN and went through after ALLOW. vet402 writes the registry with its own key from the HCS record, so the hook trusts vet402 the same way the Agent Kit policy does. The record is `docs/agentic-markets-2026/V4_HOOK_TESTNET.md`.

Line numbers below were read from this worktree on 2026-12-05.

- `payWithAnyToken`: `src/uniswap/payWithAnyToken.ts` lines 42-108. It accepts chain id 1301 (line 5) and 8453 (line 6).
- ALLOW check before any Trading API call: `src/uniswap/payWithAnyToken.ts` lines 45-47, implemented by `deliveryAllowed` at lines 116-133
- Quote `type` and `amount`: `src/uniswap/payWithAnyToken.ts` lines 78-79. EXACT_OUTPUT sends the tokenOut amount.
- Base mainnet: the vet402 verdict must be ALLOW at `scripts/uniswap-base-mainnet.ts` line 404, a payTo on the vet402 address list stops the run at line 409, and the live 402 must match the recorded terms at line 410
- Caps: the x402 price at line 415 and the quoted ETH plus gas at line 488. A send needs `DRY_RUN=0` (line 489) and `BASE_MAINNET_APPROVED` (line 490). A fourth live attempt stops at line 501 (`MAX_ATTEMPTS` at line 31)
- EXACT_OUTPUT quote: `scripts/uniswap-base-mainnet.ts` line 437. Swap: line 504. USDC received check: line 525
- x402 payment with the `PAYMENT-SIGNATURE` header and the HTTP 200 check: `scripts/uniswap-base-mainnet.ts` lines 559-570
- v4 hook: `beforeSwap` check at `contracts/src/VetDeliveryHook.sol` lines 41-51. The ALLOW and expiry rule: `contracts/src/VerdictRegistry.sol` lines 29-32. Tests: `contracts/test/VetDeliveryHook.t.sol`
- Test path seller price, 10000 USDC base units (0.01 USDC): `scripts/uniswap-swap-testnet.ts` lines 15-16
- Test path: the script reaches the Trading API only when the live HCS verdict is ALLOW, otherwise it stops at `scripts/uniswap-swap-testnet.ts` lines 258-260. EXACT_OUTPUT call: lines 273-283. USDC transfer: `sellerTransfer` at lines 242-249, sent and checked at lines 311-318
