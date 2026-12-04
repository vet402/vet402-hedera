# vet402-hedera

## Uniswap

`payWithAnyToken` builds an unsigned approval and an unsigned swap after the Hedera payee is ALLOW. The Trading API sequence is `POST /check_approval`, `POST /quote`, then `POST /swap`. The function does not submit either transaction.

- `payWithAnyToken`: `src/uniswap/payWithAnyToken.ts` lines 35-101
- ALLOW check before any Trading API call: `src/uniswap/payWithAnyToken.ts` lines 38-40, implemented by `deliveryAllowed` at lines 103-119
- Verdict rule that continues only for ALLOW inside the spend cap: `src/policy/VetDeliveryPolicy.ts` lines 33-39 (the ALLOW branch is line 39)
