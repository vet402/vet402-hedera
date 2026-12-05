# Trading API

Form: https://developers.uniswap.org/hackathon-feedback

## Calls

This integration uses `https://trade-api.gateway.uniswap.org/v1` and sends the API key in the `x-api-key` header. The key comes from the environment variable `UNISWAP_API_KEY`. After the Hedera payee verdict is ALLOW, the calls run in this order: `POST /check_approval`, `POST /quote`, `POST /swap`. The approval transaction and the swap transaction are assembled from those responses and left unsigned. `payWithAnyToken` does not submit a swap. `scripts/uniswap-base-mainnet.ts` did send the Base mainnet swap and the x402 payment. The hashes are in the Base mainnet run section below. The script `scripts/uniswap-swap-testnet.ts` signs and sends it on testnet.

## Chain and result

On 2026-12-04 at 19:20 JST, `POST /quote` on Unichain Sepolia returned HTTP 200. The chainId was 1301. The USDC address on that quote was `0x31d0220469e10c4E71834a79b1f276d740d3768F`. The same measurement on Base Sepolia returned `UpstreamTimeoutError`.

`payWithAnyToken` sends chainId 1301 for the test path and 8453 for Base mainnet. Base Sepolia is not requested. A caller that passes another chainId gets no Trading API call.

## Where it stuck

Base Sepolia did not return a quote. That upstream timeout is why the chain stays fixed on Unichain Sepolia. `payWithAnyToken` builds the swap and does not send it. The next two lines record testnet swaps sent by `scripts/uniswap-swap-testnet.ts`.

Sent on Unichain Sepolia (chainId 1301) after a fixed demo-seller dependency returned ALLOW: native ETH to USDC, 0.001 ETH, tx 0x12cc499144dd4229106eb8318c05d9b23a6a190a872bca1bda2c8e9c90b78b7b https://sepolia.uniscan.xyz/tx/0x12cc499144dd4229106eb8318c05d9b23a6a190a872bca1bda2c8e9c90b78b7b

Sent on Unichain Sepolia (chainId 1301) after live HCS topic 0.0.11716583 sequence 8 returned ALLOW with fixture false: native ETH to USDC, 0.001 ETH, receipt status 1, tx 0x1d0e8f6decd6bc8163cfce6e93a14c789b851d869b682c458d5b167f8602566a https://sepolia.uniscan.xyz/tx/0x1d0e8f6decd6bc8163cfce6e93a14c789b851d869b682c458d5b167f8602566a

On 2026-12-05 at 06:46:22 UTC, vet402 swapped native ETH for 10000 USDC base units (0.01 USDC) on Unichain Sepolia (chainId 1301) with EXACT_OUTPUT after HCS topic 0.0.11716583 sequence 8 returned ALLOW with fixture false. Receipt status was 0x1. Tx 0x2673f17a73cf45c08fa43a6c8d412026c902478a9319b03e5a095c9fdca2985c https://sepolia.uniscan.xyz/tx/0x2673f17a73cf45c08fa43a6c8d412026c902478a9319b03e5a095c9fdca2985c

On 2026-12-05 at 06:46:24 UTC, vet402 transferred 10000 USDC base units to 0x6a9ffaa29dbad4176d5b75bb568cb3a4b2284573 after HCS topic 0.0.11716583 sequence 8 returned ALLOW with fixture false. Receipt status was 0x1. The Transfer log to that address had value 10000. Tx 0x7d01051f8b8a958384502c41c45529386ff8f0773c9d33a436249267a44fd829 https://sepolia.uniscan.xyz/tx/0x7d01051f8b8a958384502c41c45529386ff8f0773c9d33a436249267a44fd829

## Base mainnet run

On 2026-12-05 at 11:12:34 UTC, `POST /check_approval`, `POST /quote` with type EXACT_OUTPUT and `POST /swap` on Base mainnet (chainId 8453) turned native ETH into exactly 5000 USDC base units (0.005 USDC), the price on a third-party x402 seller's 402. The vet402 verdict for that seller was ALLOW before the quote. Receipt status was 0x1. Tx 0xff16afa22c74f63f5890790d5ffdc1746a10548c191e17d2bb29044565d87eac https://basescan.org/tx/0xff16afa22c74f63f5890790d5ffdc1746a10548c191e17d2bb29044565d87eac

At 11:12:40 UTC those 5000 units paid the seller through an x402 v2 exact payment. Receipt status was 0x1. Tx 0x8524bc6d7649e9bf7265dd056dc31246538e314bb2c7884e9995df98ef10cfab https://basescan.org/tx/0x8524bc6d7649e9bf7265dd056dc31246538e314bb2c7884e9995df98ef10cfab

The quote for 5000 USDC units asked for 3549320940185 wei of ETH, and the gas estimate was about 0.0017 USD. EXACT_OUTPUT on a 0.005 USDC amount worked on mainnet with no extra setting. That made it simple to buy the seller's price exactly instead of overbuying and holding change.

## Code

`payWithAnyToken` builds the unsigned approval and the unsigned swap at `src/uniswap/payWithAnyToken.ts` lines 42-108. The ALLOW check before any Trading API call is lines 45-47. `deliveryAllowed` implements that check at lines 116-133. The quote `type` and `amount` are lines 78-79. EXACT_OUTPUT sends the tokenOut amount.

`verdictAfterSellerPurchase` in `scripts/uniswap-swap-testnet.ts` lines 148-162 selects the fixture-false verdict that follows this seller's purchase. The script stops before the Trading API when that verdict is not ALLOW, at lines 258-260. On 2026-12-05 `SELLER_PRICE_USDC_UNITS` at line 16 was 10000. The EXACT_OUTPUT call is lines 273-283. `sellerTransfer` at lines 242-249 encodes the transfer of that amount. The script sends it and checks the Transfer log at lines 311-318.
