// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {ForkBase} from "./ForkBase.sol";
import {TakerHarness} from "./harness/TakerHarness.sol";
import {SolvencyGuard} from "../src/SolvencyGuard.sol";
import {GuardedXYCApp} from "../src/GuardedXYCApp.sol";

contract GuardedXYCTest is ForkBase {
    SolvencyGuard guard;
    GuardedXYCApp xyc;
    TakerHarness taker;
    GuardedXYCApp.Strategy strat;
    bytes32 h;

    function setUp() public {
        _forkAndFund();
        guard = new SolvencyGuard(AQUA);
        xyc = new GuardedXYCApp(AQUA, guard);
        taker = new TakerHarness(AQUA);

        strat = GuardedXYCApp.Strategy({
            maker: maker,
            token0: address(WETH),
            token1: address(USDC),
            feeBps: 30,
            salt: bytes32(uint256(1))
        });
        h = keccak256(abi.encode(strat));

        vm.prank(maker);
        AQUA.ship(address(xyc), abi.encode(strat), _tokens(address(WETH), address(USDC)), _amounts(10 ether, 40_000e6));

        // Draining 9 of the pool's 10 WETH (test_swapUnconstrainedWhenNothingReserved)
        // requires ~371,134 USDC of input under the constant-product-with-fee
        // formula (cost grows steeply, not linearly, as the pool is depleted).
        // 500k covers that with headroom.
        deal(address(USDC), address(taker), 500_000e6);
        deal(address(WETH), address(taker), 100 ether);
    }

    function test_swapExactInMovesRealTokens() public {
        uint256 makerWethBefore = WETH.balanceOf(maker);
        uint256 quoted = xyc.quoteExactIn(strat, false, 4_000e6); // USDC -> WETH

        uint256 out = taker.swapIn(xyc, strat, false, 4_000e6, 0);

        assertEq(out, quoted, "quote must equal execution");
        assertEq(WETH.balanceOf(maker), makerWethBefore - out, "maker's real WETH must fall");
        assertEq(WETH.balanceOf(address(taker)), 100 ether + out);
    }

    // "Rounds in maker's favor" for a fee-on-input/fee-on-output-cross AMM does
    // NOT mean quoteExactOut(quoteExactIn(x)) reproduces x within 1 wei: this
    // formula's exactOut leg is not the tight algebraic inverse of its exactIn
    // leg (verified against 1inch/aqua's own examples/apps/XYCSwap.sol, which
    // this contract is a byte-for-byte port of). For a swap that moves 10% of
    // the pool, the round-trip overcharge is ~1.2e6 wei of USDC (feeBps^2-scale
    // effect), far past a 1-wei tolerance -- overcharging the taker is fine,
    // the property that actually matters for maker safety is that the quote
    // never UNDERcharges: paying exactly `backIn` must buy back at least `out`.
    function test_quoteRoundsInMakersFavor() public view {
        uint256 out = xyc.quoteExactIn(strat, false, 4_000e6);
        uint256 backIn = xyc.quoteExactOut(strat, false, out);
        assertGe(backIn, 4_000e6, "exactOut must never quote less than the original exactIn amount");
        assertGe(xyc.quoteExactIn(strat, false, backIn), out, "paying the exactOut quote must buy back at least `out`");
    }

    function test_swapUnconstrainedWhenNothingReserved() public {
        assertEq(guard.totalReserved(maker, address(WETH)), 0);
        taker.swapOut(xyc, strat, false, 9 ether, type(uint256).max);
        assertEq(WETH.balanceOf(maker), 1 ether);
    }
}
