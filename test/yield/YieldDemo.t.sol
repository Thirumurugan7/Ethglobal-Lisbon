// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Test, console2} from "forge-std/Test.sol";
import {YieldForkBase} from "./YieldForkBase.sol";
import {IAqua} from "../../src/vendor/IAqua.sol";
import {ISolvencyGuard} from "../../src/interfaces/ISolvencyGuard.sol";
import {SolvencyGuard} from "../../src/SolvencyGuard.sol";
import {CoveredCallApp} from "../../src/CoveredCallApp.sol";
import {GuardedXYCApp} from "../../src/GuardedXYCApp.sol";
import {TakerHarness} from "../harness/TakerHarness.sol";

/// @title YieldDemo
/// @notice Narrated fork demo: one aEthWETH balance backs a sold covered call
///         AND a constant-product AMM leg at the same time, keeps earning
///         real Aave v3 yield the whole time, and that yield turns straight
///         into AMM headroom because SolvencyGuard reads live `balanceOf`.
///         No contract in `src/` is aware its collateral is interest-bearing.
///
///         Every number printed below is read from live fork state
///         (AWETH.balanceOf, guard.headroom, guard.totalReserved,
///         USDC.balanceOf) at the moment it is printed — nothing is
///         hardcoded. Run with:
///           source .env && forge test --match-contract YieldDemo -vv
contract YieldDemoTest is YieldForkBase {
    SolvencyGuard guard;
    CoveredCallApp call_;
    GuardedXYCApp xyc;
    TakerHarness taker;

    CoveredCallApp.Strategy cs;
    GuardedXYCApp.Strategy xs;

    // Cross-stage snapshots of live state, captured stage to stage so the
    // narration can print deltas without ever hardcoding a number.
    uint256 aWethAtSale;
    uint256 headroomAtSale;
    uint256 aWethAfterWarp;
    uint256 headroomAfterWarp;
    uint256 premiumReceived;
    uint256 feeReceivedByMaker;
    uint256 collateralMovedByAmm;
    uint256 collateralDelivered;
    uint256 strikePaid;

    function setUp() public {
        _forkAndFundYield(10 ether, 40_000e6);
        guard = new SolvencyGuard(AQUA);
        call_ = new CoveredCallApp(AQUA, ISolvencyGuard(address(guard)));
        xyc = new GuardedXYCApp(AQUA, ISolvencyGuard(address(guard)));
        taker = new TakerHarness(AQUA);

        cs = CoveredCallApp.Strategy({
            maker: maker,
            collateral: address(AWETH),
            strikeAsset: address(USDC),
            notional: 6 ether,
            strike: 4_400e6,
            premium: 300e6,
            expiry: uint40(block.timestamp + 365 days),
            salt: bytes32(uint256(1))
        });
        xs = GuardedXYCApp.Strategy({
            maker: maker,
            token0: address(AWETH),
            token1: address(USDC),
            feeBps: 30,
            salt: bytes32(uint256(1))
        });

        vm.prank(buyer);
        USDC.approve(address(call_), type(uint256).max);

        deal(address(USDC), address(taker), 500_000e6);
    }

    function test_narratedYieldCollateralDemo() public {
        console2.log("===============================================================");
        console2.log("  Yield-bearing collateral: one aEthWETH balance backs a sold");
        console2.log("  call AND an AMM leg, and keeps earning Aave yield throughout.");
        console2.log("===============================================================");

        _stage1SupplyToAave();
        _stage2ShipBothLegs();
        _stage3SellTheCall();
        _stage4WarpAndAccrueYield();
        _stage5AmmTradesIntoYieldHeadroom();
        _stage6ExerciseHonored();

        console2.log("");
        console2.log("---------------------------------------------------------------");
        console2.log(
            "SUMMARY: on the SAME aEthWETH balance, the maker earned Aave yield"
        );
        console2.log(
            "  + option premium + AMM trading fees. No src/ contract changed;"
        );
        console2.log("  the collateral just happens to be an interest-bearing token.");
        console2.log("  Aave yield accrued (aWETH wei):", aWethAfterWarp - aWethAtSale);
        console2.log("  Option premium (USDC):         ", premiumReceived);
        console2.log("  AMM proceeds (USDC):            ", feeReceivedByMaker);
        console2.log("---------------------------------------------------------------");
    }

    /// @dev [1] maker supplies 10 WETH to Aave v3 -> ~10 aEthWETH.
    function _stage1SupplyToAave() internal view {
        uint256 aWethBalance = AWETH.balanceOf(maker);
        console2.log("");
        console2.log("[1] maker supplied 10 WETH to Aave v3");
        console2.log("    live aEthWETH balance (wei):", aWethBalance);
        assertApproxEqAbs(aWethBalance, 10 ether, 1e12, "~10 aWETH after supply");
    }

    /// @dev [2] ship BOTH legs from that one aWETH balance: 6 aWETH to the
    ///      call, 10 aWETH + 40k USDC to the AMM -> 16 virtual aWETH shipped
    ///      against a real balance of ~10.
    function _stage2ShipBothLegs() internal {
        vm.startPrank(maker);
        bytes32 callHash =
            AQUA.ship(address(call_), abi.encode(cs), _tokens(address(AWETH), address(USDC)), _amounts(6 ether, 0));
        bytes32 xycHash = AQUA.ship(
            address(xyc), abi.encode(xs), _tokens(address(AWETH), address(USDC)), _amounts(10 ether, 40_000e6)
        );
        vm.stopPrank();

        (uint248 shippedToCall,) = AQUA.rawBalances(maker, address(call_), callHash, address(AWETH));
        (uint248 shippedToAmm,) = AQUA.rawBalances(maker, address(xyc), xycHash, address(AWETH));
        uint256 virtualAWeth = uint256(shippedToCall) + uint256(shippedToAmm);
        uint256 realAWeth = AWETH.balanceOf(maker);

        console2.log("");
        console2.log("[2] shipped both legs from the same balance");
        console2.log("    virtual aWETH shipped (call + AMM, wei):", virtualAWeth);
        console2.log("    real aEthWETH balance (wei):            ", realAWeth);
        assertGt(virtualAWeth, realAWeth, "virtual allocation exceeds the real balance");
    }

    /// @dev [3] sell the call -> premium in, 6 aWETH reserved, headroom ~4.
    function _stage3SellTheCall() internal {
        uint256 usdcBefore = USDC.balanceOf(maker);

        vm.prank(buyer);
        call_.buy(cs);

        uint256 usdcAfter = USDC.balanceOf(maker);
        premiumReceived = usdcAfter - usdcBefore;

        aWethAtSale = AWETH.balanceOf(maker);
        uint256 reserved = guard.totalReserved(maker, address(AWETH));
        headroomAtSale = guard.headroom(maker, address(AWETH));

        console2.log("");
        console2.log("[3] sold the call to the buyer");
        console2.log("    premium received (USDC, live balance delta):", premiumReceived);
        console2.log("    aWETH reserved by the guard (wei):          ", reserved);
        console2.log("    headroom left for the AMM leg (wei):        ", headroomAtSale);
        assertEq(premiumReceived, 300e6, "300 USDC premium");
        assertEq(reserved, 6 ether, "6 aWETH reserved for the sold call");
    }

    /// @dev [4] warp 90 days -> both the aWETH balance and the headroom grow
    ///      by the real Aave-accrued yield. Print both deltas.
    function _stage4WarpAndAccrueYield() internal {
        vm.warp(block.timestamp + 90 days);

        aWethAfterWarp = AWETH.balanceOf(maker);
        headroomAfterWarp = guard.headroom(maker, address(AWETH));

        uint256 aWethYield = aWethAfterWarp - aWethAtSale;
        uint256 headroomGrowth = headroomAfterWarp - headroomAtSale;

        console2.log("");
        console2.log("[4] warped 90 days -> real Aave yield accrued");
        console2.log("    aWETH balance grew by (wei):", aWethYield);
        console2.log("    headroom grew by (wei):     ", headroomGrowth);
        assertGt(aWethAfterWarp, aWethAtSale, "aWETH balance grew from Aave yield");
        assertGt(headroomAfterWarp, headroomAtSale, "yield expanded the trading headroom");
    }

    /// @dev [5] the AMM pulls MORE aWETH than existed as headroom before the
    ///      warp -- only possible because the accrued yield became headroom.
    function _stage5AmmTradesIntoYieldHeadroom() internal {
        // Strictly greater than the pre-warp headroom, but still within the
        // post-warp headroom, so the trade succeeds.
        uint256 extra = headroomAtSale + ((headroomAfterWarp - headroomAtSale) / 2);
        assertGt(extra, headroomAtSale, "trade size exceeds the pre-warp headroom");

        uint256 usdcBefore = USDC.balanceOf(maker);
        uint256 aWethBefore = AWETH.balanceOf(maker);

        // zeroForOne = false: taker sends USDC in, pulls aWETH out.
        taker.swapOut(xyc, xs, false, extra, type(uint256).max);

        uint256 usdcAfter = USDC.balanceOf(maker);
        uint256 aWethAfter = AWETH.balanceOf(maker);

        feeReceivedByMaker = usdcAfter - usdcBefore;
        collateralMovedByAmm = aWethBefore - aWethAfter;

        console2.log("");
        console2.log("[5] AMM leg traded into the new (post-yield) headroom");
        console2.log("    pulled beyond pre-warp headroom (wei):  ", extra);
        console2.log("    USDC the maker received on the trade:  ", feeReceivedByMaker);
        console2.log("    aWETH collateral moved to the taker:   ", collateralMovedByAmm);
        assertGe(
            AWETH.balanceOf(maker),
            guard.totalReserved(maker, address(AWETH)),
            "still solvent after trading into yield headroom"
        );
    }

    /// @dev [6] buyer exercises -> 6 aWETH delivered, option fully honored
    ///      despite the AMM having traded in between.
    function _stage6ExerciseHonored() internal {
        uint256 buyerAWethBefore = AWETH.balanceOf(buyer);

        vm.prank(buyer);
        strikePaid = call_.exercise(cs, 6 ether);

        uint256 buyerAWethAfter = AWETH.balanceOf(buyer);
        collateralDelivered = buyerAWethAfter - buyerAWethBefore;

        console2.log("");
        console2.log("[6] buyer exercised the call");
        console2.log("    strike paid (USDC):            ", strikePaid);
        console2.log("    aWETH delivered to buyer (wei):", collateralDelivered);
        assertEq(strikePaid, 26_400e6, "6 aWETH * 4400 strike");
        assertApproxEqAbs(collateralDelivered, 6 ether, 2, "buyer received ~6 aWETH");
    }
}
