// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {YieldForkBase} from "./YieldForkBase.sol";
import {IAqua} from "../../src/vendor/IAqua.sol";
import {ISolvencyGuard} from "../../src/interfaces/ISolvencyGuard.sol";
import {SolvencyGuard} from "../../src/SolvencyGuard.sol";
import {CoveredCallApp} from "../../src/CoveredCallApp.sol";
import {GuardedXYCApp} from "../../src/GuardedXYCApp.sol";
import {TakerHarness} from "../harness/TakerHarness.sol";

contract YieldCollateralTest is YieldForkBase {
    SolvencyGuard guard;
    CoveredCallApp call_;
    GuardedXYCApp xyc;
    TakerHarness taker;

    CoveredCallApp.Strategy cs;
    GuardedXYCApp.Strategy xs;

    function setUp() public {
        _forkAndFundYield(10 ether, 50_000e6);
        guard = new SolvencyGuard(AQUA);
        call_ = new CoveredCallApp(AQUA, ISolvencyGuard(address(guard)));
        xyc = new GuardedXYCApp(AQUA, ISolvencyGuard(address(guard)));
        taker = new TakerHarness(AQUA);

        cs = CoveredCallApp.Strategy({
            maker: maker, collateral: address(AWETH), strikeAsset: address(USDC),
            notional: 6 ether, strike: 4_400e6, premium: 300e6,
            expiry: uint40(block.timestamp + 365 days), salt: bytes32(uint256(1))
        });
        xs = GuardedXYCApp.Strategy({
            maker: maker, token0: address(AWETH), token1: address(USDC),
            feeBps: 30, salt: bytes32(uint256(1))
        });

        vm.startPrank(maker);
        AQUA.ship(address(call_), abi.encode(cs), _tokens(address(AWETH), address(USDC)), _amounts(6 ether, 0));
        AQUA.ship(address(xyc), abi.encode(xs), _tokens(address(AWETH), address(USDC)), _amounts(10 ether, 40_000e6));
        vm.stopPrank();

        vm.prank(buyer);
        USDC.approve(address(call_), type(uint256).max);

        deal(address(USDC), address(taker), 500_000e6);
    }

    function test_yieldAccruesIntoHeadroom_optionStillHonored() public {
        // sell the call -> reserve 6 aWETH
        vm.prank(buyer);
        call_.buy(cs);
        uint256 headroomBefore = guard.headroom(maker, address(AWETH));
        // ~4 aWETH (10 supplied − 6 reserved); tolerance absorbs the Aave index
        // drift across unpinned "latest" fork blocks (aToken-drift style, 1e12).
        assertApproxEqAbs(headroomBefore, 4 ether, 1e12, "roughly 10 - 6 reserved");

        // accrue real Aave yield
        vm.warp(block.timestamp + 90 days);

        uint256 headroomAfter = guard.headroom(maker, address(AWETH));
        assertGt(headroomAfter, headroomBefore, "yield expanded the trading headroom");

        // the AMM can now pull collateral that only exists because of the yield:
        // pull an amount strictly greater than the pre-warp headroom.
        uint256 extra = headroomBefore + ((headroomAfter - headroomBefore) / 2);
        taker.swapOut(xyc, xs, false, extra, type(uint256).max);
        assertGe(guard.headroom(maker, address(AWETH)), 0);

        // the option is still honored in full despite the AMM having traded
        vm.prank(buyer);
        uint256 paid = call_.exercise(cs, 6 ether);
        assertEq(paid, 26_400e6, "6 aWETH * 4400 strike");
        assertGe(AWETH.balanceOf(buyer), 6 ether - 2, "holder received ~6 aWETH");
    }
}
