# Base mainnet Uniswap path

On 2026-12-05 vet402 paid a third-party x402 seller on Base mainnet (chainId 8453) with USDC that a Uniswap Trading API swap had just made. The swap and the payment ran only after the vet402 verdict for that seller was ALLOW. `scripts/uniswap-base-mainnet.ts` ran once with `DRY_RUN=0`. The run record is `state/base_mainnet_run.json`.

## Seller

- URL: `https://horizonpulse.dev/api/market/quote?url=https%3A%2F%2Fhorizonpulse.dev%2Fapi%2Fpulse` (GET). The operator is not vet402.
- Why it is a third party, read on 2026-12-05: RDAP for `horizonpulse.dev` shows registration on 2026-09-19 through CloudFlare, Inc. (IANA registrar ID 1910). The seller's own https://horizonpulse.dev/llms-full.txt lists payTo `0x5b32c973596078a967562ca652761404f19be0e9` for Base. On Base, the Basename `horizonpulsebase.base.eth` resolves to that address and is owned by it. That address is not on the vet402 address list in `scripts/uniswap-base-mainnet.ts` (`VET402_ADDRESSES`), and the script stops when a payTo is on that list.
- 402 read before the swap and again before the payment: x402 v2, scheme exact, network eip155:8453, asset USDC `0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913`, amount 5000 (0.005 USDC), payTo `0x5b32c973596078a967562ca652761404f19be0e9`.

## Verdict before the swap

`GET https://vet402.com/api/v1/check?url=https://horizonpulse.dev/api/market/quote&method=GET` at 2026-12-05T11:12:29.667Z returned ALLOW with reason codes `l0_pass`, `l1_delivered`, `l2_conform`. The last delivered paid test was 2026-12-03T06:01:07Z, 2.2 days before. `verified_terms` named the same payTo, asset, amount 5000 and network as the live 402, from vet402 purchase `eip155:8453:0xee4b90d680fb46a0dd7cc844d3caa7ccf9f494a64070ddf51128d4df7d2666a3`. vet402 keeps one verdict per listing URL, so the check uses the URL without the query string.

## Transactions

| Step | Time (UTC) | Tx | Result |
| --- | --- | --- | --- |
| Uniswap EXACT_OUTPUT swap, native ETH to exactly 5000 USDC units | 2026-12-05T11:12:34Z | [`0xff16afa22c74f63f5890790d5ffdc1746a10548c191e17d2bb29044565d87eac`](https://basescan.org/tx/0xff16afa22c74f63f5890790d5ffdc1746a10548c191e17d2bb29044565d87eac) | status 0x1. USDC Transfer of 5000 to the payer `0x6db137549302E9b98abcB2a275b642f485895E2d` |
| x402 payment to the seller (EIP-3009 transferWithAuthorization, settled by the seller's facilitator) | 2026-12-05T11:12:40Z | [`0x8524bc6d7649e9bf7265dd056dc31246538e314bb2c7884e9995df98ef10cfab`](https://basescan.org/tx/0x8524bc6d7649e9bf7265dd056dc31246538e314bb2c7884e9995df98ef10cfab) | status 0x1. USDC Transfer of 5000 from the payer to `0x5b32c973596078a967562ca652761404f19be0e9`. The seller answered HTTP 200 with a JSON body |

## HCS record

On 2026-12-05 at 11:41:31Z topic `0.0.11716583` sequence 10 recorded the Base mainnet run (verdict ALLOW, check time, both Base hashes, chain `eip155:8453`). HCS is the audit log for a payment that settled on another chain. Transaction `0.0.11697046-1796470888-236880090` read back from the testnet mirror as CONSENSUSSUBMITMESSAGE SUCCESS. The message `third_party` is the sha256 of `https://horizonpulse.dev/api/market/quote`. The script is `scripts/hcs-base-record.ts`.

## Spend

The payer held 0.001 ETH before the run and 0.000995185874621746 ETH after it. The run spent 0.000004814125378254 ETH, about 0.0067 USD at the quote's 1399.375 USD per ETH. That covers the ETH sold in the swap and the swap gas. The 5000 USDC units the swap made went to the seller. The payment gas was paid by the seller's facilitator.

## Caps

The script stops before a send when the x402 amount is above 500000 base units (0.50 USDC), when the quoted ETH input plus gas is above 4.50 USD, when the verdict is not ALLOW, or when the live 402 differs from `verified_terms`. A send needs both `DRY_RUN=0` and `BASE_MAINNET_APPROVED=2026-12-05`. The key is read from a file at run time and is not printed.

## Who pressed run

The owner of vet402 ran the live command in a terminal. The coding agents wrote the script and ran it only with `DRY_RUN=1`.
