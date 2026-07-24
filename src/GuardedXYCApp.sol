// SPDX-License-Identifier: LicenseRef-Degensoft-Aqua-Source-1.1
pragma solidity 0.8.30;

/// @custom:license-url https://github.com/1inch/aqua/blob/main/LICENSES/Aqua-Source-1.1.txt
/// @custom:copyright © 2025 Degensoft Ltd
/// @dev Derived from 1inch/aqua@main examples/apps/XYCSwap.sol. The constant
///      product math is unchanged; the additions are the SolvencyGuard
///      post-condition and the renamed callback interface.
///
///      NOTE: unlike the 1inch original, `_getInAndOut` returns a memory
///      struct (`SwapContext`) instead of four separate values, and `_settle`
///      takes that struct instead of four separate parameters. This is a
///      stack-depth workaround only (via_ir is off in this repo); it changes
///      no external signature and does not reorder the pull -> callback ->
///      push-check -> solvency-check sequence.

import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {IAqua} from "./vendor/IAqua.sol";
import {AquaAppBase} from "./vendor/AquaAppBase.sol";
import {ISolvencyGuard} from "./interfaces/ISolvencyGuard.sol";
import {IGuardedXYCCallback} from "./interfaces/IGuardedXYCCallback.sol";

/// @title GuardedXYCApp
/// @notice Constant-product AMM on Aqua that refuses to pull collateral another
///         strategy has reserved.
contract GuardedXYCApp is AquaAppBase {
    using Math for uint256;

    error InsufficientOutputAmount(uint256 amountOut, uint256 amountOutMin);
    error ExcessiveInputAmount(uint256 amountIn, uint256 amountInMax);

    struct Strategy {
        address maker;
        address token0;
        address token1;
        uint256 feeBps;
        bytes32 salt;
    }

    /// @dev Stack-depth workaround: bundles `_getInAndOut`'s four return
    ///      values so callers hold one memory pointer instead of four words.
    struct SwapContext {
        address tokenIn;
        address tokenOut;
        uint256 balanceIn;
        uint256 balanceOut;
    }

    uint256 internal constant BPS_BASE = 10_000;

    ISolvencyGuard public immutable GUARD;

    constructor(IAqua aqua, ISolvencyGuard guard) AquaAppBase(aqua) {
        GUARD = guard;
    }

    function quoteExactIn(Strategy calldata strategy, bool zeroForOne, uint256 amountIn)
        external view returns (uint256 amountOut)
    {
        bytes32 strategyHash = keccak256(abi.encode(strategy));
        SwapContext memory ctx = _getInAndOut(strategy, strategyHash, zeroForOne);
        amountOut = _quoteExactIn(strategy, ctx.balanceIn, ctx.balanceOut, amountIn);
    }

    function quoteExactOut(Strategy calldata strategy, bool zeroForOne, uint256 amountOut)
        external view returns (uint256 amountIn)
    {
        bytes32 strategyHash = keccak256(abi.encode(strategy));
        SwapContext memory ctx = _getInAndOut(strategy, strategyHash, zeroForOne);
        amountIn = _quoteExactOut(strategy, ctx.balanceIn, ctx.balanceOut, amountOut);
    }

    function swapExactIn(
        Strategy calldata strategy,
        bool zeroForOne,
        uint256 amountIn,
        uint256 amountOutMin,
        address to,
        bytes calldata takerData
    )
        external
        nonReentrantStrategy(strategy.maker, keccak256(abi.encode(strategy)))
        returns (uint256 amountOut)
    {
        bytes32 strategyHash = keccak256(abi.encode(strategy));
        SwapContext memory ctx = _getInAndOut(strategy, strategyHash, zeroForOne);

        amountOut = _quoteExactIn(strategy, ctx.balanceIn, ctx.balanceOut, amountIn);
        require(amountOut >= amountOutMin, InsufficientOutputAmount(amountOut, amountOutMin));

        _settle(strategy, strategyHash, ctx, amountIn, amountOut, to, takerData);
    }

    function swapExactOut(
        Strategy calldata strategy,
        bool zeroForOne,
        uint256 amountOut,
        uint256 amountInMax,
        address to,
        bytes calldata takerData
    )
        external
        nonReentrantStrategy(strategy.maker, keccak256(abi.encode(strategy)))
        returns (uint256 amountIn)
    {
        bytes32 strategyHash = keccak256(abi.encode(strategy));
        SwapContext memory ctx = _getInAndOut(strategy, strategyHash, zeroForOne);

        amountIn = _quoteExactOut(strategy, ctx.balanceIn, ctx.balanceOut, amountOut);
        require(amountIn <= amountInMax, ExcessiveInputAmount(amountIn, amountInMax));

        _settle(strategy, strategyHash, ctx, amountIn, amountOut, to, takerData);
    }

    /// @dev Pull output, invoke the taker callback, verify the push, then verify
    ///      the maker still covers every reservation. The guard check is LAST
    ///      because push can raise the maker's balance and must be counted.
    function _settle(
        Strategy calldata strategy,
        bytes32 strategyHash,
        SwapContext memory ctx,
        uint256 amountIn,
        uint256 amountOut,
        address to,
        bytes calldata takerData
    ) private {
        AQUA.pull(strategy.maker, strategyHash, ctx.tokenOut, amountOut, to);

        IGuardedXYCCallback(msg.sender).guardedXYCSwapCallback(
            ctx.tokenIn, ctx.tokenOut, amountIn, amountOut, strategy.maker, address(this), strategyHash, takerData
        );

        _safeCheckAquaPush(strategy.maker, strategyHash, ctx.tokenIn, ctx.balanceIn + amountIn);

        // Only tokenOut can breach a reservation: push can only increase tokenIn.
        GUARD.assertSolvent(strategy.maker, ctx.tokenOut);
    }

    function _quoteExactIn(
        Strategy calldata strategy,
        uint256 balanceIn,
        uint256 balanceOut,
        uint256 amountIn
    ) internal pure returns (uint256 amountOut) {
        uint256 amountInWithFee = amountIn * (BPS_BASE - strategy.feeBps) / BPS_BASE;
        amountOut = (amountInWithFee * balanceOut) / (balanceIn + amountInWithFee);
    }

    function _quoteExactOut(
        Strategy calldata strategy,
        uint256 balanceIn,
        uint256 balanceOut,
        uint256 amountOut
    ) internal pure returns (uint256 amountIn) {
        uint256 amountOutWithFee = amountOut * BPS_BASE / (BPS_BASE - strategy.feeBps);
        amountIn = (balanceIn * amountOutWithFee).ceilDiv(balanceOut - amountOutWithFee);
    }

    function _getInAndOut(Strategy calldata strategy, bytes32 strategyHash, bool zeroForOne)
        private view
        returns (SwapContext memory ctx)
    {
        ctx.tokenIn = zeroForOne ? strategy.token0 : strategy.token1;
        ctx.tokenOut = zeroForOne ? strategy.token1 : strategy.token0;
        (ctx.balanceIn, ctx.balanceOut) =
            AQUA.safeBalances(strategy.maker, address(this), strategyHash, ctx.tokenIn, ctx.tokenOut);
    }
}
