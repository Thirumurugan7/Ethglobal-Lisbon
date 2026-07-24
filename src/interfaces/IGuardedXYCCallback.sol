// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

/// @notice Implemented by contracts initiating swaps on GuardedXYCApp.
/// @dev Invoked after output tokens are pulled but before input validation.
///      The implementer MUST push `amountIn` of `tokenIn` to the maker's Aqua balance.
interface IGuardedXYCCallback {
    function guardedXYCSwapCallback(
        address tokenIn,
        address tokenOut,
        uint256 amountIn,
        uint256 amountOut,
        address maker,
        address app,
        bytes32 strategyHash,
        bytes calldata takerData
    ) external;
}
