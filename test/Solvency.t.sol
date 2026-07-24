// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {ForkBase} from "./ForkBase.sol";
import {TakerHarness} from "./harness/TakerHarness.sol";
import {SolvencyGuard} from "../src/SolvencyGuard.sol";
import {ISolvencyGuard} from "../src/interfaces/ISolvencyGuard.sol";
import {CoveredCallApp} from "../src/CoveredCallApp.sol";
import {GuardedXYCApp} from "../src/GuardedXYCApp.sol";

/// @notice The maker's 10 WETH backs BOTH legs at once:
///   AMM leg  ships 10 WETH + 40k USDC  (implied 4000 USDC/WETH)
///   Call leg ships  6 WETH             (strike 4400, premium 300 USDC)
/// 16 virtual WETH against 10 real WETH.
contract SolvencyTest is ForkBase {
    SolvencyGuard guard;
    CoveredCallApp call_;
    GuardedXYCApp xyc;
    TakerHarness taker;

    CoveredCallApp.Strategy cs;
    GuardedXYCApp.Strategy xs;
    uint40 expiry;

    function setUp() public {
        _forkAndFund();
        guard = new SolvencyGuard(AQUA);
        call_ = new CoveredCallApp(AQUA, guard);
        xyc = new GuardedXYCApp(AQUA, guard);
        taker = new TakerHarness(AQUA);

        expiry = uint40(block.timestamp + 7 days);

        cs = CoveredCallApp.Strategy({
            maker: maker,
            collateral: address(WETH),
            strikeAsset: address(USDC),
            notional: 6 ether,
            strike: 4_400e6,
            premium: 300e6,
            expiry: expiry,
            salt: bytes32(uint256(1))
        });

        xs = GuardedXYCApp.Strategy({
            maker: maker,
            token0: address(WETH),
            token1: address(USDC),
            feeBps: 30,
            salt: bytes32(uint256(1))
        });

        vm.startPrank(maker);
        AQUA.ship(address(call_), abi.encode(cs), _tokens(address(WETH), address(USDC)), _amounts(6 ether, 0));
        AQUA.ship(address(xyc), abi.encode(xs), _tokens(address(WETH), address(USDC)), _amounts(10 ether, 40_000e6));
        vm.stopPrank();

        vm.prank(buyer);
        USDC.approve(address(call_), type(uint256).max);

        deal(address(USDC), address(taker), 500_000e6);
        deal(address(WETH), address(taker), 100 ether);
    }

    function _sellTheCall() internal {
        vm.prank(buyer);
        call_.buy(cs);
    }

    function test_ammFreeWhenCallUnsold() public {
        assertEq(guard.totalReserved(maker, address(WETH)), 0);
        taker.swapOut(xyc, xs, false, 9 ether, type(uint256).max);
        assertEq(WETH.balanceOf(maker), 1 ether, "no obligation means no constraint");
    }

    /// @notice Reproduces the fuzzer-found ordering bug: with the call still
    ///         unsold, `reserve()` isn't in play yet so the AMM leg can freely
    ///         drain the wallet below the call's notional. `buy()` must then
    ///         refuse to reserve collateral the wallet no longer holds — the
    ///         `amount <= shipped` authorization check alone would pass here
    ///         (6 <= 6 shipped) even though the live wallet only has 2 WETH.
    function test_buyRevertsWhenAmmAlreadyDrainedCollateral() public {
        assertEq(guard.totalReserved(maker, address(WETH)), 0);

        // Drain the AMM leg down to 2 WETH, below the call's 6 ether notional.
        taker.swapOut(xyc, xs, false, 8 ether, type(uint256).max);
        assertEq(WETH.balanceOf(maker), 2 ether, "wallet drained below call notional");

        vm.expectRevert(
            abi.encodeWithSelector(
                ISolvencyGuard.InsufficientHeadroom.selector, maker, address(WETH), 2 ether, 6 ether
            )
        );
        vm.prank(buyer);
        call_.buy(cs);
    }

    function test_headroomAfterSaleIsBalanceMinusNotional() public {
        _sellTheCall();
        assertEq(guard.headroom(maker, address(WETH)), 4 ether, "10 real - 6 reserved");
    }

    function test_ammAllowedUpToExactHeadroom() public {
        _sellTheCall();
        taker.swapOut(xyc, xs, false, 4 ether, type(uint256).max);

        assertEq(WETH.balanceOf(maker), 6 ether);
        assertEq(guard.headroom(maker, address(WETH)), 0, "boundary reached exactly");
    }

    function test_ammRevertsWhenPullBreaksReservation() public {
        _sellTheCall();
        taker.swapOut(xyc, xs, false, 4 ether, type(uint256).max);

        vm.expectRevert(
            abi.encodeWithSelector(
                ISolvencyGuard.InsufficientHeadroom.selector, maker, address(WETH), 5 ether, 6 ether
            )
        );
        taker.swapOut(xyc, xs, false, 1 ether, type(uint256).max);
    }

    function test_ammAllowedWhenPushGrowsHeadroom() public {
        _sellTheCall();
        taker.swapOut(xyc, xs, false, 4 ether, type(uint256).max);
        assertEq(guard.headroom(maker, address(WETH)), 0);

        // Selling WETH to the maker raises their balance and restores headroom.
        taker.swapIn(xyc, xs, true, 2 ether, 0);

        assertEq(WETH.balanceOf(maker), 8 ether);
        assertEq(guard.headroom(maker, address(WETH)), 2 ether, "the leg earns its way back");

        taker.swapOut(xyc, xs, false, 2 ether, type(uint256).max);
        assertEq(WETH.balanceOf(maker), 6 ether);
    }

    /// @notice The whole point: the option is honored even with the AMM leg
    ///         drawn all the way down to the reservation boundary.
    function test_exerciseSucceedsAfterAmmDrainedToReservation() public {
        _sellTheCall();
        taker.swapOut(xyc, xs, false, 4 ether, type(uint256).max);
        assertEq(WETH.balanceOf(maker), 6 ether, "exactly the reservation remains");

        uint256 buyerWethBefore = WETH.balanceOf(buyer);

        vm.prank(buyer);
        uint256 paid = call_.exercise(cs, 6 ether);

        assertEq(paid, 26_400e6);
        assertEq(WETH.balanceOf(buyer), buyerWethBefore + 6 ether, "option honored in full");
        assertEq(WETH.balanceOf(maker), 0);
        assertEq(guard.totalReserved(maker, address(WETH)), 0);
    }

    function test_expireRestoresFullAmmHeadroom() public {
        _sellTheCall();
        assertEq(guard.headroom(maker, address(WETH)), 4 ether);

        vm.warp(expiry);
        call_.expire(cs);

        assertEq(guard.headroom(maker, address(WETH)), 10 ether);
        taker.swapOut(xyc, xs, false, 9 ether, type(uint256).max);
        assertEq(WETH.balanceOf(maker), 1 ether);
    }

    /// @notice Both income streams on the same 10 WETH.
    function test_makerEarnsPremiumAndSpreadOnSameCollateral() public {
        uint256 usdcBefore = USDC.balanceOf(maker);

        _sellTheCall();
        assertEq(USDC.balanceOf(maker), usdcBefore + 300e6, "premium");

        // Round trip through the AMM leg leaves the fee behind.
        uint256 wethBefore = WETH.balanceOf(maker);
        taker.swapOut(xyc, xs, false, 2 ether, type(uint256).max);
        taker.swapIn(xyc, xs, true, 2 ether, 0);

        assertEq(WETH.balanceOf(maker), wethBefore, "WETH round-tripped");
        assertGt(USDC.balanceOf(maker), usdcBefore + 300e6, "premium AND spread");
    }
}
