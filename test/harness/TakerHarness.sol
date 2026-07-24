// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {IAqua} from "../../src/vendor/IAqua.sol";
import {IGuardedXYCCallback} from "../../src/interfaces/IGuardedXYCCallback.sol";
import {GuardedXYCApp} from "../../src/GuardedXYCApp.sol";

/// @dev Test-only taker. A production taker MUST verify `msg.sender == app`;
///      this one does not, because tests control every caller.
contract TakerHarness is IGuardedXYCCallback {
    using SafeERC20 for IERC20;

    IAqua public immutable AQUA;

    constructor(IAqua aqua) {
        AQUA = aqua;
    }

    function guardedXYCSwapCallback(
        address tokenIn,
        address,
        uint256 amountIn,
        uint256,
        address maker,
        address app,
        bytes32 strategyHash,
        bytes calldata
    ) external {
        IERC20(tokenIn).forceApprove(address(AQUA), amountIn);
        AQUA.push(maker, app, strategyHash, tokenIn, amountIn);
    }

    function swapIn(
        GuardedXYCApp app,
        GuardedXYCApp.Strategy calldata s,
        bool zeroForOne,
        uint256 amountIn,
        uint256 amountOutMin
    ) external returns (uint256) {
        return app.swapExactIn(s, zeroForOne, amountIn, amountOutMin, address(this), "");
    }

    function swapOut(
        GuardedXYCApp app,
        GuardedXYCApp.Strategy calldata s,
        bool zeroForOne,
        uint256 amountOut,
        uint256 amountInMax
    ) external returns (uint256) {
        return app.swapExactOut(s, zeroForOne, amountOut, amountInMax, address(this), "");
    }
}
