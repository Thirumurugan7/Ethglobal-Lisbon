// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {console2} from "forge-std/Test.sol";
import {ForkBase} from "../ForkBase.sol";
import {TakerHarness} from "../harness/TakerHarness.sol";
import {SolvencyGuard} from "../../src/SolvencyGuard.sol";
import {CoveredCallApp} from "../../src/CoveredCallApp.sol";
import {GuardedXYCApp} from "../../src/GuardedXYCApp.sol";
import {SolvencyHandler} from "./SolvencyHandler.sol";

contract SolvencyInvariantTest is ForkBase {
    SolvencyGuard guard;
    CoveredCallApp call_;
    GuardedXYCApp xyc;
    TakerHarness taker;
    SolvencyHandler handler;

    function setUp() public {
        _forkAndFund();
        guard = new SolvencyGuard(AQUA);
        call_ = new CoveredCallApp(AQUA, guard);
        xyc = new GuardedXYCApp(AQUA, guard);
        taker = new TakerHarness(AQUA);

        CoveredCallApp.Strategy memory cs = CoveredCallApp.Strategy({
            maker: maker,
            collateral: address(WETH),
            strikeAsset: address(USDC),
            notional: 6 ether,
            strike: 4_400e6,
            premium: 300e6,
            expiry: uint40(block.timestamp + 7 days),
            salt: bytes32(uint256(1))
        });

        GuardedXYCApp.Strategy memory xs = GuardedXYCApp.Strategy({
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
        deal(address(USDC), buyer, 1_000_000e6);
        deal(address(USDC), address(taker), 5_000_000e6);
        deal(address(WETH), address(taker), 1_000 ether);

        handler = new SolvencyHandler(call_, xyc, taker, buyer, cs, xs);
        targetContract(address(handler));
    }

    /// @notice The single claim this project makes.
    function invariant_walletCoversReservations() public view {
        assertGe(
            WETH.balanceOf(maker),
            guard.totalReserved(maker, address(WETH)),
            "maker's wallet must always cover every WETH reservation"
        );
    }

    function invariant_callLoggerSanity() public view {
        console2.log("handled reverts", handler.ghostReverts());
    }
}
