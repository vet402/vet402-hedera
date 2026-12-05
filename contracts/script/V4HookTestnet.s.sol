// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {Script, console2} from "forge-std/Script.sol";
import {IPoolManager} from "@uniswap/v4-core/src/interfaces/IPoolManager.sol";
import {IHooks} from "@uniswap/v4-core/src/interfaces/IHooks.sol";
import {Hooks} from "@uniswap/v4-core/src/libraries/Hooks.sol";
import {TickMath} from "@uniswap/v4-core/src/libraries/TickMath.sol";
import {SqrtPriceMath} from "@uniswap/v4-core/src/libraries/SqrtPriceMath.sol";
import {PoolKey} from "@uniswap/v4-core/src/types/PoolKey.sol";
import {PoolId, PoolIdLibrary} from "@uniswap/v4-core/src/types/PoolId.sol";
import {Currency} from "@uniswap/v4-core/src/types/Currency.sol";
import {ModifyLiquidityParams, SwapParams} from "@uniswap/v4-core/src/types/PoolOperation.sol";
import {PoolSwapTest} from "@uniswap/v4-core/src/test/PoolSwapTest.sol";
import {PoolModifyLiquidityTest} from "@uniswap/v4-core/src/test/PoolModifyLiquidityTest.sol";
import {LiquidityAmounts} from "v4-periphery/src/libraries/LiquidityAmounts.sol";
import {HookMiner} from "v4-periphery/src/utils/HookMiner.sol";
import {VerdictRegistry} from "../src/VerdictRegistry.sol";
import {VetDeliveryHook} from "../src/VetDeliveryHook.sol";
import {MockERC20} from "../src/MockERC20.sol";

contract V4HookTestnet is Script {
    using PoolIdLibrary for PoolKey;

    address constant POOL_MANAGER = 0x00B036B58a818B1BC34d502D3fE730Db729e62AC;
    address constant SWAP_ROUTER = 0x9140a78c1A137c7fF1c151EC8231272aF78a99A4;
    address constant LIQ_ROUTER = 0x5fa728C0A5cfd51BEe4B060773f50554c0C8A7AB;
    address constant CREATE2_DEPLOYER = 0x4e59b44847b379578588920cA78FbF26c0B4956C;
    address constant DEPLOYER = 0x6db137549302E9b98abcB2a275b642f485895E2d;
    uint256 constant CHAIN_ID = 1301;
    int256 constant SWAP_AMOUNT = 1_000_000_000_000;

    error WrongChain(uint256 chainId);

    function deploy() external {
        _gate();
        uint256 pk = vm.envUint("DEPLOYER_KEY");
        address sender = vm.addr(pk);
        require(sender == DEPLOYER, "deployer");
        require(CREATE2_DEPLOYER.code.length > 0, "create2");
        require(POOL_MANAGER.code.length > 0, "pool manager");

        uint256 nonce = vm.getNonce(sender);
        address registryAddr = vm.computeCreateAddress(sender, nonce);
        address tokenAddr = vm.computeCreateAddress(sender, nonce + 1);
        (address hookAddr, bytes32 salt) = _mine(registryAddr);

        vm.startBroadcast(pk);
        VerdictRegistry registry = new VerdictRegistry();
        require(address(registry) == registryAddr, "registry address");
        MockERC20 token = new MockERC20();
        require(address(token) == tokenAddr, "token address");
        _create2(salt, registryAddr, hookAddr);

        PoolKey memory key = _poolKey(tokenAddr, hookAddr);
        IPoolManager(POOL_MANAGER).initialize(key, TickMath.getSqrtPriceAtTick(0));
        uint256 amount0 = _seedLiquidity(token, sender, key);
        vm.stopBroadcast();

        console2.log("REGISTRY", registryAddr);
        console2.log("HOOK", hookAddr);
        console2.log("TOKEN", tokenAddr);
        console2.log("AMOUNT0", amount0);
        console2.log("SELLER_KEY");
        console2.logBytes32(_sellerKey());
        console2.log("POOL_ID");
        console2.logBytes32(PoolId.unwrap(key.toId()));
    }

    function allow(address registryAddr) external {
        _gate();
        uint256 pk = vm.envUint("DEPLOYER_KEY");
        require(vm.addr(pk) == DEPLOYER, "deployer");
        uint64 expiresAt = uint64(block.timestamp + 24 hours);
        vm.startBroadcast(pk);
        VerdictRegistry(registryAddr).setVerdict(_sellerKey(), 1, expiresAt);
        vm.stopBroadcast();
        console2.log("EXPIRES_AT", expiresAt);
        console2.log("ALLOWED", VerdictRegistry(registryAddr).isAllowed(_sellerKey()));
    }

    function swap(address tokenAddr, address hookAddr) external {
        _gate();
        uint256 pk = vm.envUint("DEPLOYER_KEY");
        require(vm.addr(pk) == DEPLOYER, "deployer");
        PoolKey memory key = _poolKey(tokenAddr, hookAddr);
        vm.startBroadcast(pk);
        PoolSwapTest(SWAP_ROUTER).swap{value: uint256(SWAP_AMOUNT)}(
            key,
            SwapParams({
                zeroForOne: true, amountSpecified: -SWAP_AMOUNT, sqrtPriceLimitX96: TickMath.MIN_SQRT_PRICE + 1
            }),
            PoolSwapTest.TestSettings({takeClaims: false, settleUsingBurn: false}),
            abi.encode(_sellerKey())
        );
        vm.stopBroadcast();
        console2.log("SWAPPED", tokenAddr);
    }

    function printSwapCall(address tokenAddr, address hookAddr) external view {
        _gate();
        bytes memory data = _swapCalldata(tokenAddr, hookAddr);
        console2.log("SWAP_CALLDATA");
        console2.logBytes(data);
        console2.log("SWAP_VALUE", uint256(SWAP_AMOUNT));
    }

    function _swapCalldata(address tokenAddr, address hookAddr) internal pure returns (bytes memory) {
        return abi.encodeCall(
            PoolSwapTest.swap,
            (
                _poolKey(tokenAddr, hookAddr),
                SwapParams({
                    zeroForOne: true, amountSpecified: -SWAP_AMOUNT, sqrtPriceLimitX96: TickMath.MIN_SQRT_PRICE + 1
                }),
                PoolSwapTest.TestSettings({takeClaims: false, settleUsingBurn: false}),
                abi.encode(_sellerKey())
            )
        );
    }

    function _mine(address registryAddr) internal view returns (address hookAddr, bytes32 salt) {
        bytes memory args = abi.encode(POOL_MANAGER, registryAddr);
        (hookAddr, salt) =
            HookMiner.find(CREATE2_DEPLOYER, uint160(Hooks.BEFORE_SWAP_FLAG), type(VetDeliveryHook).creationCode, args);
    }

    function _create2(bytes32 salt, address registryAddr, address predicted) internal {
        bytes memory args = abi.encode(POOL_MANAGER, registryAddr);
        (bool ok, bytes memory ret) =
            CREATE2_DEPLOYER.call(abi.encodePacked(salt, type(VetDeliveryHook).creationCode, args));
        require(ok, "create2 failed");
        require(ret.length == 20, "create2 return");
        require(address(bytes20(ret)) == predicted, "hook address");
    }

    function _seedLiquidity(MockERC20 token, address sender, PoolKey memory key) internal returns (uint256 amount0) {
        int24 tickLower = -60;
        int24 tickUpper = 60;
        uint160 sqrtPrice = TickMath.getSqrtPriceAtTick(0);
        uint160 sqrtLower = TickMath.getSqrtPriceAtTick(tickLower);
        uint160 sqrtUpper = TickMath.getSqrtPriceAtTick(tickUpper);
        uint128 liquidity = LiquidityAmounts.getLiquidityForAmount0(sqrtPrice, sqrtUpper, 0.0001 ether);
        amount0 = SqrtPriceMath.getAmount0Delta(sqrtPrice, sqrtUpper, liquidity, true);
        uint256 amount1 = SqrtPriceMath.getAmount1Delta(sqrtLower, sqrtPrice, liquidity, true);
        require(amount0 > 0 && amount0 <= 0.001 ether, "eth cap");
        token.mint(sender, amount1 + 1_000);
        token.approve(LIQ_ROUTER, type(uint256).max);
        PoolModifyLiquidityTest(LIQ_ROUTER).modifyLiquidity{value: amount0}(
            key,
            ModifyLiquidityParams({
                tickLower: tickLower, tickUpper: tickUpper, liquidityDelta: int256(uint256(liquidity)), salt: bytes32(0)
            }),
            ""
        );
    }

    function _poolKey(address tokenAddr, address hookAddr) internal pure returns (PoolKey memory) {
        require(tokenAddr > address(0), "token order");
        return PoolKey({
            currency0: Currency.wrap(address(0)),
            currency1: Currency.wrap(tokenAddr),
            fee: 3000,
            tickSpacing: 60,
            hooks: IHooks(hookAddr)
        });
    }

    function _sellerKey() internal pure returns (bytes32) {
        return keccak256(bytes("http://127.0.0.1:56212/resource"));
    }

    function _gate() internal view {
        if (block.chainid != CHAIN_ID) revert WrongChain(block.chainid);
    }
}
