// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {ForkBase} from "./ForkBase.sol";
import {SolvencyGuard} from "../src/SolvencyGuard.sol";
import {CoveredCallApp} from "../src/CoveredCallApp.sol";

contract CoveredCallTest is ForkBase {
    SolvencyGuard guard;
    CoveredCallApp call_;
    CoveredCallApp.Strategy s;
    bytes32 h;

    uint40 expiry;

    function setUp() public {
        _forkAndFund();
        guard = new SolvencyGuard(AQUA);
        call_ = new CoveredCallApp(AQUA, guard);

        expiry = uint40(block.timestamp + 7 days);
        s = CoveredCallApp.Strategy({
            maker: maker,
            collateral: address(WETH),
            strikeAsset: address(USDC),
            notional: 6 ether,
            strike: 4_400e6,
            premium: 300e6,
            expiry: expiry,
            salt: bytes32(uint256(1))
        });
        h = keccak256(abi.encode(s));

        vm.prank(maker);
        AQUA.ship(address(call_), abi.encode(s), _tokens(address(WETH), address(USDC)), _amounts(6 ether, 0));

        vm.prank(buyer);
        USDC.approve(address(call_), type(uint256).max);
    }

    function test_buyTransfersPremiumAndReserves() public {
        uint256 makerUsdcBefore = USDC.balanceOf(maker);

        vm.prank(buyer);
        call_.buy(s);

        assertEq(USDC.balanceOf(maker), makerUsdcBefore + 300e6, "premium to maker's wallet");
        assertEq(guard.totalReserved(maker, address(WETH)), 6 ether);

        (address holder, uint256 outstanding, bool settled) = call_.calls(h);
        assertEq(holder, buyer);
        assertEq(outstanding, 6 ether);
        assertFalse(settled);
    }

    function test_noReservationBeforeSale() public view {
        assertEq(guard.totalReserved(maker, address(WETH)), 0, "unsold call must not constrain anything");
    }

    function test_doubleBuyReverts() public {
        vm.prank(buyer);
        call_.buy(s);
        vm.prank(arber);
        vm.expectRevert(CoveredCallApp.AlreadySold.selector);
        call_.buy(s);
    }

    function test_buyAfterExpiryReverts() public {
        vm.warp(expiry);
        vm.prank(buyer);
        vm.expectRevert(CoveredCallApp.Expired.selector);
        call_.buy(s);
    }

    function test_exerciseDeliversAtStrike() public {
        vm.prank(buyer);
        call_.buy(s);

        uint256 buyerWethBefore = WETH.balanceOf(buyer);
        uint256 makerUsdcBefore = USDC.balanceOf(maker);

        vm.prank(buyer);
        uint256 amountIn = call_.exercise(s, 6 ether);

        assertEq(amountIn, 26_400e6, "6 WETH * 4400 = 26,400 USDC");
        assertEq(WETH.balanceOf(buyer), buyerWethBefore + 6 ether);
        assertEq(USDC.balanceOf(maker), makerUsdcBefore + 26_400e6);
        assertEq(guard.totalReserved(maker, address(WETH)), 0, "full exercise releases");
    }

    function test_exerciseRoundsUpInMakersFavor() public {
        vm.prank(buyer);
        call_.buy(s);
        // 1 wei of WETH at 4400e6/1e18 is a fractional USDC amount; must round UP to 1.
        assertEq(call_.quoteExercise(s, 1), 1, "dust must not be free");
    }

    function test_partialExerciseDecrementsReservation() public {
        vm.prank(buyer);
        call_.buy(s);

        vm.prank(buyer);
        call_.exercise(s, 2 ether);

        assertEq(guard.totalReserved(maker, address(WETH)), 4 ether);
        (, uint256 outstanding,) = call_.calls(h);
        assertEq(outstanding, 4 ether);
    }

    function test_exerciseByNonHolderReverts() public {
        vm.prank(buyer);
        call_.buy(s);
        vm.prank(arber);
        vm.expectRevert(CoveredCallApp.NotHolder.selector);
        call_.exercise(s, 1 ether);
    }

    function test_exerciseAboveOutstandingReverts() public {
        vm.prank(buyer);
        call_.buy(s);
        vm.prank(buyer);
        vm.expectRevert(
            abi.encodeWithSelector(CoveredCallApp.ExceedsOutstanding.selector, 7 ether, 6 ether)
        );
        call_.exercise(s, 7 ether);
    }

    function test_exerciseAfterExpiryReverts() public {
        vm.prank(buyer);
        call_.buy(s);
        vm.warp(expiry);
        vm.prank(buyer);
        vm.expectRevert(CoveredCallApp.Expired.selector);
        call_.exercise(s, 1 ether);
    }

    function test_expireReleasesReservation() public {
        vm.prank(buyer);
        call_.buy(s);
        vm.warp(expiry);

        call_.expire(s);

        assertEq(guard.totalReserved(maker, address(WETH)), 0);
        (, uint256 outstanding, bool settled) = call_.calls(h);
        assertEq(outstanding, 0);
        assertTrue(settled);
    }

    function test_expireBeforeExpiryReverts() public {
        vm.prank(buyer);
        call_.buy(s);
        vm.expectRevert(CoveredCallApp.NotYetExpired.selector);
        call_.expire(s);
    }

    function test_expireUnsoldCallReverts() public {
        vm.warp(expiry);
        vm.expectRevert(CoveredCallApp.NotSold.selector);
        call_.expire(s);
    }

    function test_buyWithInsufficientShippedCollateralReverts() public {
        CoveredCallApp.Strategy memory big = s;
        big.notional = 100 ether;
        big.salt = bytes32(uint256(2));

        vm.prank(maker);
        AQUA.ship(address(call_), abi.encode(big), _tokens(address(WETH), address(USDC)), _amounts(1 ether, 0));

        vm.prank(buyer);
        vm.expectRevert(
            abi.encodeWithSelector(CoveredCallApp.InsufficientShippedCollateral.selector, 1 ether, 100 ether)
        );
        call_.buy(big);
    }
}
