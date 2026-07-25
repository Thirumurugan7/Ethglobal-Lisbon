// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {TokenMock} from "@1inch/solidity-utils/contracts/mocks/TokenMock.sol";

import {AquaSwapVMTest} from "swap-vm-testutils/base/AquaSwapVMTest.sol";
import {ISwapVM} from "swap-vm/interfaces/ISwapVM.sol";
import {SwapVM} from "swap-vm/SwapVM.sol";
import {Program, ProgramBuilder, Opcode} from "swap-vm-testutils/utils/ProgramBuilder.sol";
import {CoreInvariants} from "swap-vm-testutils/invariants/CoreInvariants.t.sol";

import {GuardedAquaSwapVMRouter} from "../src/GuardedAquaSwapVMRouter.sol";
import {SolvencyGuard} from "ryukendo/SolvencyGuard.sol";
import {IAqua} from "ryukendo/vendor/IAqua.sol";

/// @title SolvencyGuardInvariantsTest
/// @notice Task 5: proves our custom `Opcode.SolvencyGuard` instruction does
///         not break any of SwapVM's core invariants (exact-in/out symmetry,
///         quote/swap consistency, monotonicity, additivity, rounding-favors
///         -maker, balance sufficiency) when appended to an Aqua XYC AMM
///         program.
///
/// @dev This runs the UPSTREAM swap-vm invariant harness
///      (`swap-vm-testutils/invariants/CoreInvariants.t.sol`, vendored
///      unmodified) against `GuardedAquaSwapVMRouter` executing a program
///      that ends in our opcode. The `SolvencyGuard` deployed here is given
///      an enormous real-wallet balance for the maker (and zero
///      reservations), so `headroom() >= amountOut` holds for every amount
///      any invariant check in the harness ever requests - the guard is
///      PRESENT and dispatched on every swap/quote, but never trips. That is
///      the point: a read-only terminal opcode that never reverts is
///      observationally a no-op on amounts, so if the harness passes here it
///      demonstrates the opcode does not perturb amountIn/amountOut/price at
///      all (consistent with the Task 2 finding that `_solvencyGuard` never
///      assigns to `ctx.swap.*`). The revert path itself (guard actually
///      biting) is covered separately by `test/SwapVMSolvency.t.sol`.
contract SolvencyGuardInvariantsTest is AquaSwapVMTest, CoreInvariants {
    using ProgramBuilder for Program;

    SolvencyGuard public guard;

    // Virtual AMM liquidity. Large relative to the harness's default test
    // amounts (1e18 / 10e18 / 50e18, doubled up to 150e18 total for
    // additivity) so no invariant check ever runs the curve dry.
    uint256 internal constant _AMM_BALANCE = 1_000 ether;

    // Maker's REAL wallet balance the guard reads via `headroom()`. Enormous
    // and unreserved, so `headroom(maker, token) >= amountOut` for any
    // amount the harness could ever request - the guard is wired in and
    // dispatched, but its revert condition can never be hit.
    uint256 internal constant _AMPLE_HEADROOM = 10_000_000 ether;

    function setUp() public override {
        super.setUp();

        guard = new SolvencyGuard(IAqua(address(aqua)));

        tokenA.mint(maker, _AMPLE_HEADROOM);
        tokenB.mint(maker, _AMPLE_HEADROOM);
    }

    function _deployRouter() internal override returns (SwapVM) {
        return new GuardedAquaSwapVMRouter(address(aqua), address(0), address(this), "SwapVM", "1.0.0");
    }

    /// @dev The standard XYC-swap program the shared harness builds, with
    ///      our SolvencyGuard opcode appended at the end so it runs after
    ///      the curve has computed `amountOut` - exactly the composition
    ///      `GuardedAquaSwapVMRouter` is meant to support.
    function _buildGuardedAmmProgram() internal view returns (bytes memory) {
        MakerSetup memory setup = MakerSetup({
            balanceA: _AMM_BALANCE,
            balanceB: _AMM_BALANCE,
            priceMin: 0,
            priceMax: 0,
            protocolFeeBps: 0,
            feeInBps: 0,
            protocolFeeRecipient: address(0),
            swapType: SwapType.XYC
        });

        Program p;
        return bytes.concat(
            buildProgram(setup), ProgramBuilder.build(p, Opcode.SolvencyGuard, abi.encodePacked(address(guard)))
        );
    }

    /// @notice Implementation of CoreInvariants' abstract `_executeSwap`:
    ///         mints the taker generously (so any revert we hit is a
    ///         curve/guard revert, never the taker's own balance) and
    ///         executes a real swap through the guarded router.
    function _executeSwap(
        SwapVM swapVM_,
        ISwapVM.Order memory order,
        address tokenIn,
        address, /* tokenOut */
        uint256 amount,
        bytes memory takerData_
    ) internal override returns (uint256 amountIn, uint256 amountOut) {
        TokenMock(tokenIn).mint(address(taker), amount + _AMM_BALANCE);
        return taker.swap(order, amount, takerData_);
    }

    /// @notice Runs the FULL upstream invariant suite
    ///         (`assertAllInvariantsWithConfig`) against the guarded AMM
    ///         program. Passing proves symmetry, quote/swap consistency,
    ///         monotonicity, additivity, rounding-favors-maker, and balance
    ///         sufficiency all hold with `Opcode.SolvencyGuard` present in
    ///         the program.
    function test_guardOpcodePreservesInvariants() public {
        ISwapVM.Order memory order = createStrategy(_buildGuardedAmmProgram());
        shipStrategy(order, tokenA, tokenB, _AMM_BALANCE, _AMM_BALANCE);

        InvariantConfig memory config = _getDefaultConfig();
        config.exactInTakerData = takerData(address(taker), true, true);
        config.exactOutTakerData = takerData(address(taker), false, true);

        assertAllInvariantsWithConfig(swapVM, order, address(tokenA), address(tokenB), config);
    }
}
