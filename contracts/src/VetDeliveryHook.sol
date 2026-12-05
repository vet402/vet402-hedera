// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {BaseHook} from "v4-periphery/src/utils/BaseHook.sol";
import {Hooks} from "@uniswap/v4-core/src/libraries/Hooks.sol";
import {IPoolManager} from "@uniswap/v4-core/src/interfaces/IPoolManager.sol";
import {PoolKey} from "@uniswap/v4-core/src/types/PoolKey.sol";
import {BeforeSwapDelta, BeforeSwapDeltaLibrary} from "@uniswap/v4-core/src/types/BeforeSwapDelta.sol";
import {SwapParams} from "@uniswap/v4-core/src/types/PoolOperation.sol";
import {VerdictRegistry} from "./VerdictRegistry.sol";

/// @notice Reverts a swap unless the vet402 registry holds an unexpired ALLOW for the seller key in hookData.
/// @dev The hook checks a seller key that the swap caller passes in hookData, so it does not tie the swap to a payee, and the registry is written by the owner key.
contract VetDeliveryHook is BaseHook {
    VerdictRegistry public immutable registry;

    error EmptyHookData();
    error SellerNotAllowed(bytes32 sellerKey);

    constructor(IPoolManager manager, VerdictRegistry registry_) BaseHook(manager) {
        registry = registry_;
    }

    function getHookPermissions() public pure override returns (Hooks.Permissions memory) {
        return Hooks.Permissions({
            beforeInitialize: false,
            afterInitialize: false,
            beforeAddLiquidity: false,
            afterAddLiquidity: false,
            beforeRemoveLiquidity: false,
            afterRemoveLiquidity: false,
            beforeSwap: true,
            afterSwap: false,
            beforeDonate: false,
            afterDonate: false,
            beforeSwapReturnDelta: false,
            afterSwapReturnDelta: false,
            afterAddLiquidityReturnDelta: false,
            afterRemoveLiquidityReturnDelta: false
        });
    }

    function _beforeSwap(address, PoolKey calldata, SwapParams calldata, bytes calldata hookData)
        internal
        view
        override
        returns (bytes4, BeforeSwapDelta, uint24)
    {
        if (hookData.length == 0) revert EmptyHookData();
        bytes32 sellerKey = abi.decode(hookData, (bytes32));
        if (!registry.isAllowed(sellerKey)) revert SellerNotAllowed(sellerKey);
        return (BaseHook.beforeSwap.selector, BeforeSwapDeltaLibrary.ZERO_DELTA, 0);
    }
}
