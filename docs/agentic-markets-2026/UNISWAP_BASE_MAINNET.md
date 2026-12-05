# Base mainnet Uniswap path

On 2026-12-05 vet402 prepared one script that sells native ETH for the exact USDC amount on a third party 402, then pays that seller with x402 v2 exact on Base (chainId 8453). This file stays a template. The live hashes belong in `state/base_mainnet_run.json` after a run with `DRY_RUN=0`.

## Terms read on 2026-12-05

The seller URL was `https://horizonpulse.dev/api/market/quote?url=https%3A%2F%2Fhorizonpulse.dev%2Fapi%2Fpulse`. The 402 on that date named scheme exact, network eip155:8453, asset `0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913`, amount 5000 (0.005 USDC) and payTo `0x5b32c973596078a967562ca652761404f19be0e9`.

The payer address was `0xc9c7b38C0942914fC8EA12063BC92dcd3b581670`.

## Caps committed on 2026-12-05

The script stops before a send when the x402 amount is above 500000 base units (0.50 USDC). It also stops when the quoted ETH input in USD plus the gas estimate is above 4.50 USD.

## Live run

| Field | Value |
| --- | --- |
| Swap tx | <filled after the live run> |
| USDC receipt status | <filled after the live run> |
| Payment tx | <filled after the live run> |
| Seller HTTP status | <filled after the live run> |
