// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {Test} from "forge-std/Test.sol";
import {IPoolManager} from "@uniswap/v4-core/src/interfaces/IPoolManager.sol";
import {PoolManager} from "@uniswap/v4-core/src/PoolManager.sol";
import {IHooks} from "@uniswap/v4-core/src/interfaces/IHooks.sol";
import {Hooks} from "@uniswap/v4-core/src/libraries/Hooks.sol";
import {CustomRevert} from "@uniswap/v4-core/src/libraries/CustomRevert.sol";
import {TickMath} from "@uniswap/v4-core/src/libraries/TickMath.sol";
import {SqrtPriceMath} from "@uniswap/v4-core/src/libraries/SqrtPriceMath.sol";
import {PoolKey} from "@uniswap/v4-core/src/types/PoolKey.sol";
import {Currency} from "@uniswap/v4-core/src/types/Currency.sol";
import {ModifyLiquidityParams, SwapParams} from "@uniswap/v4-core/src/types/PoolOperation.sol";
import {PoolSwapTest} from "@uniswap/v4-core/src/test/PoolSwapTest.sol";
import {PoolModifyLiquidityTest} from "@uniswap/v4-core/src/test/PoolModifyLiquidityTest.sol";
import {LiquidityAmounts} from "v4-periphery/src/libraries/LiquidityAmounts.sol";
import {HookMiner} from "v4-periphery/src/utils/HookMiner.sol";
import {VerdictRegistry} from "../src/VerdictRegistry.sol";
import {VetDeliveryHook} from "../src/VetDeliveryHook.sol";
import {MockERC20} from "../src/MockERC20.sol";

contract VetDeliveryHookTest is Test {
    address constant CREATE2_DEPLOYER = 0x4e59b44847b379578588920cA78FbF26c0B4956C;
    bytes constant CREATE2_CODE =
        hex"7fffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffe03601600081602082378035828234f58015156039578182fd5b8082525050506014600cf3";

    uint8 constant UNPROVEN = 0;
    uint8 constant ALLOW = 1;
    uint8 constant BLOCK = 2;
    int256 constant SWAP_AMOUNT = 1_000_000_000_000;

    VerdictRegistry registry;
    VetDeliveryHook hook;
    MockERC20 token;
    PoolManager manager;
    PoolSwapTest swapRouter;
    PoolModifyLiquidityTest liquidityRouter;
    PoolKey key;
    bytes32 sellerKey;

    function setUp() public {
        sellerKey = keccak256(bytes("http://127.0.0.1:56212/resource"));
        vm.etch(CREATE2_DEPLOYER, CREATE2_CODE);

        manager = new PoolManager(address(this));
        swapRouter = new PoolSwapTest(manager);
        liquidityRouter = new PoolModifyLiquidityTest(manager);
        registry = new VerdictRegistry();
        token = new MockERC20();
        hook = _deployHook();

        key = PoolKey({
            currency0: Currency.wrap(address(0)),
            currency1: Currency.wrap(address(token)),
            fee: 3000,
            tickSpacing: 60,
            hooks: IHooks(address(hook))
        });
        manager.initialize(key, TickMath.getSqrtPriceAtTick(0));
        _addLiquidity();
    }

    function test_allow_swap_succeeds() public {
        registry.setVerdict(sellerKey, ALLOW, uint64(block.timestamp + 1 days));
        assertTrue(registry.isAllowed(sellerKey));
        _swap(abi.encode(sellerKey));
    }

    function test_unproven_reverts() public {
        registry.setVerdict(sellerKey, UNPROVEN, uint64(block.timestamp + 1 days));
        assertFalse(registry.isAllowed(sellerKey));
        _expectHookRevert(abi.encodeWithSelector(VetDeliveryHook.SellerNotAllowed.selector, sellerKey));
        _swap(abi.encode(sellerKey));
    }

    function test_block_reverts() public {
        registry.setVerdict(sellerKey, BLOCK, uint64(block.timestamp + 1 days));
        _expectHookRevert(abi.encodeWithSelector(VetDeliveryHook.SellerNotAllowed.selector, sellerKey));
        _swap(abi.encode(sellerKey));
    }

    function test_expired_allow_reverts() public {
        uint64 expiresAt = uint64(block.timestamp + 10);
        registry.setVerdict(sellerKey, ALLOW, expiresAt);
        vm.warp(expiresAt);
        assertFalse(registry.isAllowed(sellerKey));
        _expectHookRevert(abi.encodeWithSelector(VetDeliveryHook.SellerNotAllowed.selector, sellerKey));
        _swap(abi.encode(sellerKey));
    }

    function test_empty_hook_data_reverts() public {
        registry.setVerdict(sellerKey, ALLOW, uint64(block.timestamp + 1 days));
        _expectHookRevert(abi.encodeWithSelector(VetDeliveryHook.EmptyHookData.selector));
        _swap("");
    }

    function test_non_owner_cannot_set_verdict() public {
        vm.prank(address(0xBEEF));
        vm.expectRevert(VerdictRegistry.NotOwner.selector);
        registry.setVerdict(sellerKey, ALLOW, uint64(block.timestamp + 1 days));
    }

    function _expectHookRevert(bytes memory reason) internal {
        vm.expectRevert(
            abi.encodeWithSelector(
                CustomRevert.WrappedError.selector,
                address(hook),
                IHooks.beforeSwap.selector,
                reason,
                abi.encodePacked(Hooks.HookCallFailed.selector)
            )
        );
    }

    function _swap(bytes memory hookData) internal {
        swapRouter.swap{value: uint256(SWAP_AMOUNT)}(
            key,
            SwapParams({
                zeroForOne: true,
                amountSpecified: -SWAP_AMOUNT,
                sqrtPriceLimitX96: TickMath.MIN_SQRT_PRICE + 1
            }),
            PoolSwapTest.TestSettings({takeClaims: false, settleUsingBurn: false}),
            hookData
        );
    }

    function _deployHook() internal returns (VetDeliveryHook deployed) {
        bytes memory args = abi.encode(address(manager), address(registry));
        (address predicted, bytes32 salt) = HookMiner.find(
            CREATE2_DEPLOYER, uint160(Hooks.BEFORE_SWAP_FLAG), type(VetDeliveryHook).creationCode, args
        );
        (bool ok, bytes memory ret) =
            CREATE2_DEPLOYER.call(abi.encodePacked(salt, type(VetDeliveryHook).creationCode, args));
        require(ok, "create2 failed");
        require(ret.length == 20, "create2 return");
        deployed = VetDeliveryHook(address(bytes20(ret)));
        require(address(deployed) == predicted, "mined address");
        require(uint160(address(deployed)) & Hooks.ALL_HOOK_MASK == Hooks.BEFORE_SWAP_FLAG, "flag");
    }

    function _addLiquidity() internal {
        int24 tickLower = -60;
        int24 tickUpper = 60;
        uint160 sqrtPrice = TickMath.getSqrtPriceAtTick(0);
        uint160 sqrtLower = TickMath.getSqrtPriceAtTick(tickLower);
        uint160 sqrtUpper = TickMath.getSqrtPriceAtTick(tickUpper);
        uint128 liquidity = LiquidityAmounts.getLiquidityForAmount0(sqrtPrice, sqrtUpper, 0.0001 ether);
        uint256 amount0 = SqrtPriceMath.getAmount0Delta(sqrtPrice, sqrtUpper, liquidity, true);
        uint256 amount1 = SqrtPriceMath.getAmount1Delta(sqrtLower, sqrtPrice, liquidity, true);
        require(amount0 > 0 && amount0 <= 0.001 ether, "eth liquidity");
        token.mint(address(this), amount1 + 1_000);
        token.approve(address(liquidityRouter), type(uint256).max);
        deal(address(this), 1 ether);
        liquidityRouter.modifyLiquidity{value: amount0}(
            key,
            ModifyLiquidityParams({
                tickLower: tickLower, tickUpper: tickUpper, liquidityDelta: int256(uint256(liquidity)), salt: bytes32(0)
            }),
            ""
        );
    }
}
