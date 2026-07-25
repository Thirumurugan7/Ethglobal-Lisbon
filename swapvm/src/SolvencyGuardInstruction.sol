// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Context} from "swap-vm/libs/VM.sol";
import {ISolvencyGuard} from "ryukendo/interfaces/ISolvencyGuard.sol";

/// @title SolvencyGuardInstruction
/// @notice Custom SwapVM instruction: a read-only terminal check that reverts if
///         the swap's outgoing amount would breach the maker's reserved collateral.
/// @dev MUST NOT modify ctx.swap.* — keeps SwapVM core invariants intact.
abstract contract SolvencyGuardInstruction {
    error InsufficientHeadroom();

    /// @param args 20-byte SolvencyGuard address chosen by the maker in their program
    function _solvencyGuard(Context memory ctx, bytes calldata args) internal view {
        address guard = address(bytes20(args));
        uint256 free = ISolvencyGuard(guard).headroom(ctx.query.maker, ctx.query.tokenOut);
        require(ctx.swap.amountOut <= free, InsufficientHeadroom());
    }
}
