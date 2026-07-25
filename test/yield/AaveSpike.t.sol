// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Test, console2} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IAavePool} from "./IAavePool.sol";

/// @dev Phase-0 gate: proves the three Aave mechanics sub-project B rests on,
///      against real Aave v3 on a mainnet fork.
contract AaveSpikeTest is Test {
    IAavePool constant POOL = IAavePool(0x87870Bca3F3fD6335C3F4ce8392D69350B4fA4E2);
    IERC20 constant WETH = IERC20(0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2);
    IERC20 constant AWETH = IERC20(0x4d5F47FA6A74757f35C14fD3a6Ef8E3C9BC514E8);

    address maker = makeAddr("maker");

    function setUp() public {
        vm.createSelectFork(vm.rpcUrl("mainnet"));
    }

    function test_supplyMintsAToken_andWarpAccrues() public {
        // 1. supply WETH to Aave as the maker -> receive ~10 aEthWETH
        deal(address(WETH), maker, 10 ether);
        vm.startPrank(maker);
        WETH.approve(address(POOL), 10 ether);
        POOL.supply(address(WETH), 10 ether, maker, 0);
        vm.stopPrank();

        uint256 a0 = AWETH.balanceOf(maker);
        assertApproxEqAbs(a0, 10 ether, 1e12, "supply should mint ~10 aWETH");

        // 2. warp forward -> aToken balance grows from real interest, no action
        vm.warp(block.timestamp + 30 days);
        uint256 a1 = AWETH.balanceOf(maker);
        console2.log("aWETH before warp:", a0);
        console2.log("aWETH after  warp:", a1);
        console2.log("accrued (wei):    ", a1 - a0);
        assertGt(a1, a0, "aWETH balance must grow from accrued Aave interest");

        // 3. exact-amount transferFrom works (Aqua's pull relies on this)
        vm.prank(maker);
        AWETH.approve(address(this), type(uint256).max);
        AWETH.transferFrom(maker, address(0xBEEF), 1 ether);
        assertApproxEqAbs(AWETH.balanceOf(address(0xBEEF)), 1 ether, 2, "exact transfer within a couple wei");
    }
}
