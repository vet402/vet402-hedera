# vet402-hedera

## Uniswap

`payWithAnyToken` builds an unsigned approval and an unsigned swap after the Hedera payee is ALLOW. The Trading API sequence is `POST /check_approval`, `POST /quote`, then `POST /swap`. The function does not submit either transaction.

- `payWithAnyToken`: `src/uniswap/payWithAnyToken.ts` lines 35-101
- ALLOW check before any Trading API call: `src/uniswap/payWithAnyToken.ts` lines 38-40, implemented by `deliveryAllowed` at lines 103-119
- Verdict rule that continues only for ALLOW inside the spend cap: `src/policy/VetDeliveryPolicy.ts` lines 33-39 (the ALLOW branch is line 39)

## Live demo

The page is `<public host>/hedera`.

With no operator key, that host serves the page, answers an unpaid `GET /api/hedera/verdict` with HTTP 402, reads the public testnet mirror, and keeps the one-call-per-minute limit. `POST /api/hedera/demo/run` returns HTTP 503 and `{"waiting":true}` when `HEDERA_OPERATOR_ID` or `HEDERA_OPERATOR_KEY` is unset. The process still accepts only `HEDERA_NETWORK=testnet`. Any other value, including an unset value, refuses to serve.
