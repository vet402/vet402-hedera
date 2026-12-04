# Trading API

Form: https://developers.uniswap.org/hackathon-feedback

## Calls

This integration uses `https://trade-api.gateway.uniswap.org/v1` and sends the API key in the `x-api-key` header. The key comes from the environment variable `UNISWAP_API_KEY`. After the Hedera payee verdict is ALLOW, the calls run in this order: `POST /check_approval`, `POST /quote`, `POST /swap`. The approval transaction and the swap transaction are assembled from those responses and left unsigned. `payWithAnyToken` does not submit a swap. The script `scripts/uniswap-swap-testnet.ts` signs and sends it on testnet.

## Chain and result

On 2026-12-04 at 19:20 JST, `POST /quote` on Unichain Sepolia returned HTTP 200. The chainId was 1301. The USDC address on that quote was `0x31d0220469e10c4E71834a79b1f276d740d3768F`. The same measurement on Base Sepolia returned `UpstreamTimeoutError`.

`payWithAnyToken` therefore sends chainId 1301 only. Base Sepolia is not requested. A caller that passes another chainId gets no Trading API call.

## Where it stuck

Base Sepolia did not return a quote. That upstream timeout is why the chain stays fixed on Unichain Sepolia. `payWithAnyToken` builds the swap and does not send it. The two testnet swaps below were sent by `scripts/uniswap-swap-testnet.ts`.

Sent on Unichain Sepolia (chainId 1301) after a fixed demo-seller dependency returned ALLOW: native ETH to USDC, 0.001 ETH, tx 0x12cc499144dd4229106eb8318c05d9b23a6a190a872bca1bda2c8e9c90b78b7b https://sepolia.uniscan.xyz/tx/0x12cc499144dd4229106eb8318c05d9b23a6a190a872bca1bda2c8e9c90b78b7b

Sent on Unichain Sepolia (chainId 1301) after live HCS topic 0.0.11716583 sequence 8 returned ALLOW with fixture false: native ETH to USDC, 0.001 ETH, receipt status 1, tx 0x1d0e8f6decd6bc8163cfce6e93a14c789b851d869b682c458d5b167f8602566a https://sepolia.uniscan.xyz/tx/0x1d0e8f6decd6bc8163cfce6e93a14c789b851d869b682c458d5b167f8602566a
