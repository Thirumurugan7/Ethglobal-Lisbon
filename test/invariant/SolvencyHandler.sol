// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Test} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {TakerHarness} from "../harness/TakerHarness.sol";
import {CoveredCallApp} from "../../src/CoveredCallApp.sol";
import {GuardedXYCApp} from "../../src/GuardedXYCApp.sol";

/// @dev Drives both legs with bounded random actions. Every call is wrapped in
///      try/catch: reverts are legitimate outcomes (that IS the guard working),
///      the invariant is what must never break.
contract SolvencyHandler is Test {
    CoveredCallApp public call_;
    GuardedXYCApp public xyc;
    TakerHarness public taker;
    address public buyer;

    CoveredCallApp.Strategy internal cs;
    GuardedXYCApp.Strategy internal xs;

    uint256 public ghostReverts;

    constructor(
        CoveredCallApp c,
        GuardedXYCApp x,
        TakerHarness t,
        address b,
        CoveredCallApp.Strategy memory cs_,
        GuardedXYCApp.Strategy memory xs_
    ) {
        call_ = c;
        xyc = x;
        taker = t;
        buyer = b;
        cs = cs_;
        xs = xs_;
    }

    function ammPullWeth(uint256 amountOut) external {
        amountOut = bound(amountOut, 1, 9 ether);
        try taker.swapOut(xyc, xs, false, amountOut, type(uint256).max) {} catch { ghostReverts++; }
    }

    function ammPushWeth(uint256 amountIn) external {
        amountIn = bound(amountIn, 1, 5 ether);
        try taker.swapIn(xyc, xs, true, amountIn, 0) {} catch { ghostReverts++; }
    }

    function buyCall() external {
        vm.prank(buyer);
        try call_.buy(cs) {} catch { ghostReverts++; }
    }

    function exerciseCall(uint256 collateralOut) external {
        collateralOut = bound(collateralOut, 1, 6 ether);
        vm.prank(buyer);
        try call_.exercise(cs, collateralOut) {} catch { ghostReverts++; }
    }

    function warpForward(uint256 dt) external {
        vm.warp(block.timestamp + bound(dt, 1, 3 days));
    }

    function expireCall() external {
        try call_.expire(cs) {} catch { ghostReverts++; }
    }
}
