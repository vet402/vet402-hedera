# Uniswap v4 hook on Unichain Sepolia

On 2026-12-05, vet402 ran a Uniswap v4 hook on Unichain Sepolia, chain id 1301. `VetDeliveryHook.beforeSwap` reverts unless `VerdictRegistry.isAllowed(sellerKey)` is true. `isAllowed` is true only when the stored verdict is 1 (ALLOW) and `block.timestamp` is below `expiresAt`.

The seller key is `keccak256(bytes("http://127.0.0.1:56212/resource"))`, which is `0xce335026837fdb4ebf8cdb4e85cff7e18d9f3b50658b831c807af98a371dc62b`.

## Addresses

| Contract | Address |
| --- | --- |
| PoolManager | `0x00B036B58a818B1BC34d502D3fE730Db729e62AC` |
| PoolSwapTest | `0x9140a78c1A137c7fF1c151EC8231272aF78a99A4` |
| PoolModifyLiquidityTest | `0x5fa728C0A5cfd51BEe4B060773f50554c0C8A7AB` |
| CREATE2 deployer | `0x4e59b44847b379578588920cA78FbF26c0B4956C` |
| VerdictRegistry | `0xD46D989dF846C0934e12daCcB9839e2479Adc73A` |
| VetDeliveryHook | `0x302548d557cB65FC4579523B94899f56E1328080` |
| MockERC20 (vet402 test USD, tUSD, 6 decimals) | `0x9BB13974e4B1e2f3C8e8855c9637a8Ee490eCcb5` |
| Pool id | `0x1087d7c7419e86b8f69a644d17230e090da08f69a118b73c7334afaa45cf6ae1` |
| Deployer and registry owner | `0x6db137549302E9b98abcB2a275b642f485895E2d` |

The pool uses native ETH as currency0 and tUSD as currency1. The fee is 3000 and the tick spacing is 60. Initialization used the sqrt price at tick 0. The liquidity position from tick -60 to tick 60 took 0.0001 ETH (`100000000000000` wei).

## Official router addresses

On 2026-12-05, `https://docs.uniswap.org/contracts/v4/deployments` returned HTTP 301 to `https://developers.uniswap.org/contracts/v4/deployments`. The Unichain Sepolia rows were read from `https://developers.uniswap.org/docs/protocols/v4/deployments.md`. The same addresses are in `https://developers.uniswap.org/deployments.json`. That feed labels PoolManager, PoolSwapTest, and PoolModifyLiquidityTest as `v4-core@1.0.0` on chain id 1301.

## Pinned code

`contracts/lib/v4-periphery` is `3779387e5d296f39df543d23524b050f89a62917`. That commit still contains `src/utils/BaseHook.sol`. The next periphery commit, `5da22e609fd78c01fb7ddf2a6abb1f2ec7dc2b87` on 2026-02-06, removed BaseHook. The periphery pin vendors `v4-core` at `59d3ecf53afa9264a16bba0e38f4c5d2231f80bc` (the 2025-05-13 commit "bump to 1.0.2"). `forge-std` is `v1.17.0` at `f3dae6e6ee381f25eb6a246f7da9b85c91a68219`.

The hook address was mined with `HookMiner` for `BEFORE_SWAP_FLAG` and deployed through the CREATE2 deployer above. The bottom 14 bits of the hook address are `0x80`.

## HCS seller

On 2026-12-04 at 12:33:20Z, Hedera testnet topic `0.0.11716583` sequence 7 was a purchase message with `fixture` false. Its `third_party` was `450dcade69155152f3632820b5706866df2fade16665df3354b1a4eb59ead1ba`, the SHA-256 of `http://127.0.0.1:56212/resource`.

On 2026-12-04 at 12:33:24Z, sequence 8 was `{"kind":"verdict","from":"UNPROVEN","to":"ALLOW","fixture":false}`.

## Denied swap

After deployment and before `setVerdict`, `isAllowed` for this seller key returned false. An `eth_call` to `PoolSwapTest.swap` (0.000001 ETH, exact input, native ETH to tUSD, hook data `abi.encode(sellerKey)`) reverted. No reverted transaction was mined.

Cast reported:

```
Error: execution reverted: WrappedError(0x302548d557cB65FC4579523B94899f56E1328080, 0x575e24b4, 0xc20d6154ce335026837fdb4ebf8cdb4e85cff7e18d9f3b50658b831c807af98a371dc62b, 0xa9e35b2f)
```

The revert data was:

```
0x90bfb865000000000000000000000000302548d557cb65fc4579523b94899f56e1328080575e24b400000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000008000000000000000000000000000000000000000000000000000000000000000e00000000000000000000000000000000000000000000000000000000000000024c20d6154ce335026837fdb4ebf8cdb4e85cff7e18d9f3b50658b831c807af98a371dc62b000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000004a9e35b2f00000000000000000000000000000000000000000000000000000000
```

`0x90bfb865` is `WrappedError(address,bytes4,bytes,bytes)`. The inner reason starts with `0xc20d6154`, which is `SellerNotAllowed(bytes32)`, and the argument is the seller key above. `0xa9e35b2f` is `HookCallFailed()`. PoolManager wraps the hook revert.

## ALLOW and the successful swap

On 2026-12-05 at 11:04:37Z, `setVerdict` stored verdict 1 and `expiresAt` `1796555068` (2026-12-06T11:04:28Z). A later `eth_call` of `isAllowed` returned true. The script had added 24 hours to the timestamp it read before the transaction was mined, `2026-12-05T11:04:28Z`. The mined block time was 9 seconds later.

On 2026-12-05 at 11:04:56Z, the same swap call was mined with receipt status `0x1`. The value was 0.000001 ETH.

| Step | Tx | Receipt |
| --- | --- | --- |
| setVerdict ALLOW | [`0xe9ab2632a53123ab667a28d61fcde1feadf043ab7d94c2f4e5636976fdd4f0ef`](https://sepolia.uniscan.xyz/tx/0xe9ab2632a53123ab667a28d61fcde1feadf043ab7d94c2f4e5636976fdd4f0ef) | `0x1` |
| swap | [`0x2380aedf1b972b8fd9618796f56808046fe76eb08845d61bbf5d856bc5a20d9e`](https://sepolia.uniscan.xyz/tx/0x2380aedf1b972b8fd9618796f56808046fe76eb08845d61bbf5d856bc5a20d9e) | `0x1` |

## Deployment transactions

All of these were mined on 2026-12-05 at 11:03:43Z in block `0x4264243`. Each receipt status was `0x1`.

| Step | Tx |
| --- | --- |
| VerdictRegistry | [`0x1dae5fa94778030fa6b7db4b7afbf7eaa2278a928770c5188dd160caec55ed08`](https://sepolia.uniscan.xyz/tx/0x1dae5fa94778030fa6b7db4b7afbf7eaa2278a928770c5188dd160caec55ed08) |
| MockERC20 | [`0x6106d02dc997db75c56a839d8c386aac6eb5a3b7e88486859e35d0d50e334692`](https://sepolia.uniscan.xyz/tx/0x6106d02dc997db75c56a839d8c386aac6eb5a3b7e88486859e35d0d50e334692) |
| VetDeliveryHook (CREATE2) | [`0x4a4e3a1a1e450e8a296479e04f4fecc2b91723c1015f588c4c2d82d01e41bca5`](https://sepolia.uniscan.xyz/tx/0x4a4e3a1a1e450e8a296479e04f4fecc2b91723c1015f588c4c2d82d01e41bca5) |
| PoolManager.initialize | [`0x1bec74b71567855f563bda122b719d6fab9210645c8da950565d09c024c0efc3`](https://sepolia.uniscan.xyz/tx/0x1bec74b71567855f563bda122b719d6fab9210645c8da950565d09c024c0efc3) |
| tUSD mint | [`0xda2fa2dbee1995ef3e82961af7d496053de61860a7453a0db3f9012fd59be45f`](https://sepolia.uniscan.xyz/tx/0xda2fa2dbee1995ef3e82961af7d496053de61860a7453a0db3f9012fd59be45f) |
| tUSD approve | [`0xd85c7b6f0fc392045791138a32767f27cdb3fa747c2b3bb2b502c27edffe1c37`](https://sepolia.uniscan.xyz/tx/0xd85c7b6f0fc392045791138a32767f27cdb3fa747c2b3bb2b502c27edffe1c37) |
| modifyLiquidity | [`0xccf79a920c58eacdb1fd13d676f1f21d5db9004be48062755fdc8eca1056d919`](https://sepolia.uniscan.xyz/tx/0xccf79a920c58eacdb1fd13d676f1f21d5db9004be48062755fdc8eca1056d919) |

## Limits

The hook checks a seller key that the swap caller passes in hookData, so it does not tie the swap to a payee, and the registry is written by the owner key.

vet402 wrote the verdict with the deployer key at `0x6db137549302E9b98abcB2a275b642f485895E2d`. That address is the registry owner. The hook does not read Hedera. The HCS messages were read from the testnet mirror and copied by hand into `setVerdict`.

The script `contracts/script/V4HookTestnet.s.sol` reverts when `block.chainid` is not 1301. The broadcast used `https://sepolia.unichain.org` only.

On 2026-12-05, `forge test` in `contracts/` reported 6 passed and 0 failed.
