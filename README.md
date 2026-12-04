# vet402-hedera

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

### seq 1–14d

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

### Uniswap

- `e0d4ab922e01a26fb7b1704ab061f945a1907270` uniswap: payWithAnyToken after ALLOW
- `909aa0c1bda4c27dd339fe300e2a600a7ab8dcda` uniswap: testnet swap on Unichain Sepolia after ALLOW

### ERC-8004

- `bb18cc90adb66c34c42b778d2da76f474dc3c1e9` seq 11: 7-7 feedback
- `ae804adf774cb83765a19da1a66d9f702d90dfde` seq 11b: 7-7 register and feedback on testnet

### /hedera

- `f2fed7f1919babaa41b56ff5a2bbc92737ad6635` seq 13: 7-9 catalog, demo, judge path, page
- `de50da18622145f3a62537c794862db856932adf` live: vercel entry for /hedera

## Uniswap

`payWithAnyToken` builds an unsigned approval and an unsigned swap after the Hedera payee is ALLOW. The Trading API sequence is `POST /check_approval`, `POST /quote`, then `POST /swap`. The function does not submit either transaction.

- `payWithAnyToken`: `src/uniswap/payWithAnyToken.ts` lines 35-101
- ALLOW check before any Trading API call: `src/uniswap/payWithAnyToken.ts` lines 38-40, implemented by `deliveryAllowed` at lines 103-119
- Verdict rule that continues only for ALLOW inside the spend cap: `src/policy/VetDeliveryPolicy.ts` lines 33-39 (the ALLOW branch is line 39)

## Live demo

The page is `<public host>/hedera`.

With no operator key, that host serves the page, answers an unpaid `GET /api/hedera/verdict` with HTTP 402, reads the public testnet mirror, and keeps the one-call-per-minute limit. `POST /api/hedera/demo/run` returns HTTP 503 and `{"waiting":true}` when `HEDERA_OPERATOR_ID` or `HEDERA_OPERATOR_KEY` is unset. The process still accepts only `HEDERA_NETWORK=testnet`. Any other value, including an unset value, refuses to serve.
