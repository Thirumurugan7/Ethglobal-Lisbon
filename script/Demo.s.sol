// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Script, console2} from "forge-std/Script.sol";
import {StdCheats} from "forge-std/StdCheats.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IAqua} from "../src/vendor/IAqua.sol";
import {SolvencyGuard} from "../src/SolvencyGuard.sol";
import {CoveredCallApp} from "../src/CoveredCallApp.sol";
import {GuardedXYCApp} from "../src/GuardedXYCApp.sol";
import {TakerHarness} from "../test/harness/TakerHarness.sol";

/// @notice Narrated end-to-end demo. Run against a fork:
///   source .env && forge script script/Demo.s.sol --fork-url $ETH_RPC_URL -vv
/// @dev Inherits StdCheats (not just Script's StdCheatsSafe) because the
///      demo needs `deal` to fund wallets from a fork with no faucet.
contract Demo is Script, StdCheats {
    // Same address resolved in Task 1 / used by ForkBase.
    IAqua constant AQUA = IAqua(0x1111113CCf1426A8E30e2bfF5E005d929bF6a90a);
    IERC20 constant WETH = IERC20(0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2);
    IERC20 constant USDC = IERC20(0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48);

    address maker = makeAddr("maker");
    address buyer = makeAddr("buyer");

    function _log(string memory label) internal view {
        console2.log(
            string.concat(
                label,
                "  WETH=", vm.toString(WETH.balanceOf(maker) / 1e14),
                "e-4  USDC=", vm.toString(USDC.balanceOf(maker) / 1e6)
            )
        );
    }

    function run() external {
        SolvencyGuard guard = new SolvencyGuard(AQUA);
        CoveredCallApp call_ = new CoveredCallApp(AQUA, guard);
        GuardedXYCApp xyc = new GuardedXYCApp(AQUA, guard);
        TakerHarness taker = new TakerHarness(AQUA);

        deal(address(WETH), maker, 10 ether);
        deal(address(USDC), maker, 50_000e6);
        deal(address(USDC), buyer, 100_000e6);
        deal(address(USDC), address(taker), 500_000e6);
        deal(address(WETH), address(taker), 100 ether);

        vm.startPrank(maker);
        WETH.approve(address(AQUA), type(uint256).max);
        USDC.approve(address(AQUA), type(uint256).max);
        vm.stopPrank();

        CoveredCallApp.Strategy memory cs = CoveredCallApp.Strategy({
            maker: maker, collateral: address(WETH), strikeAsset: address(USDC),
            notional: 6 ether, strike: 4_400e6, premium: 300e6,
            expiry: uint40(block.timestamp + 7 days), salt: bytes32(uint256(1))
        });
        GuardedXYCApp.Strategy memory xs = GuardedXYCApp.Strategy({
            maker: maker, token0: address(WETH), token1: address(USDC),
            feeBps: 30, salt: bytes32(uint256(1))
        });

        address[] memory tokens = new address[](2);
        tokens[0] = address(WETH);
        tokens[1] = address(USDC);
        uint256[] memory callAmts = new uint256[](2);
        callAmts[0] = 6 ether;
        uint256[] memory xycAmts = new uint256[](2);
        xycAmts[0] = 10 ether;
        xycAmts[1] = 40_000e6;

        console2.log("=== 1. maker ships BOTH legs from ONE wallet balance ===");
        _log("before ship");
        vm.startPrank(maker);
        AQUA.ship(address(call_), abi.encode(cs), tokens, callAmts);
        AQUA.ship(address(xyc), abi.encode(xs), tokens, xycAmts);
        vm.stopPrank();
        _log("after  ship");
        console2.log("16 virtual WETH allocated against 10 real WETH. Tokens never moved.");
        console2.log("reserved:", guard.totalReserved(maker, address(WETH)) / 1e14, "e-4 -- unsold call constrains nothing");

        console2.log("");
        console2.log("=== 2. buyer purchases the 4400 call for 300 USDC ===");
        vm.startPrank(buyer);
        USDC.approve(address(call_), type(uint256).max);
        call_.buy(cs);
        vm.stopPrank();
        _log("after  buy ");
        console2.log("reserved:", guard.totalReserved(maker, address(WETH)) / 1e14, "e-4");
        console2.log("headroom:", guard.headroom(maker, address(WETH)) / 1e14, "e-4 -- AMM leg still live");

        console2.log("");
        console2.log("=== 3. AMM leg trades inside its headroom ===");
        taker.swapOut(xyc, xs, false, 4 ether, type(uint256).max);
        _log("after  AMM ");
        console2.log("headroom:", guard.headroom(maker, address(WETH)) / 1e14, "e-4 -- at the boundary");

        console2.log("");
        console2.log("=== 4. one more WETH would break the option. Guard refuses. ===");
        try taker.swapOut(xyc, xs, false, 1 ether, type(uint256).max) {
            console2.log("!!! UNEXPECTED: the guard did not bite");
        } catch {
            console2.log("REVERTED as designed -- collateral is protected");
        }

        console2.log("");
        console2.log("=== 5. buyer exercises. Honored in full. ===");
        vm.prank(buyer);
        uint256 paid = call_.exercise(cs, 6 ether);
        _log("after  exer");
        console2.log("buyer paid USDC:", paid / 1e6);
        console2.log("");
        console2.log("Maker earned the 300 USDC premium AND the AMM spread,");
        console2.log("both on the same 10 WETH, with the sold call never at risk.");
    }
}
