// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {ForkBase} from "../ForkBase.sol";
import {YieldForkBase} from "../yield/YieldForkBase.sol";
import {TakerHarness} from "../harness/TakerHarness.sol";
import {IAavePool} from "../yield/IAavePool.sol";
import {SolvencyGuard} from "../../src/SolvencyGuard.sol";
import {ISolvencyGuard} from "../../src/interfaces/ISolvencyGuard.sol";
import {CoveredCallApp} from "../../src/CoveredCallApp.sol";
import {GuardedXYCApp} from "../../src/GuardedXYCApp.sol";
import {TokenizedCoveredCallApp} from "../../src/TokenizedCoveredCallApp.sol";
import {OptionToken} from "../../src/OptionToken.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";

/// @notice Wiring smoke test for the web UI (sub-project D). It exercises the
///         EXACT contract calls and reads the frontend performs, in the order
///         the panels perform them, and asserts the exact values the dashboard
///         renders. Its job is not to re-test the contracts (the certified
///         suites do that) but to prove the ABIs / addresses / call-sequences
///         the UI consumes are correct end-to-end.
///
/// Mirrors the Sepolia panels: Ship (call leg + AMM leg) → SellCall → TradeAMM
/// (over-pull blocked, the "🛡 Guard blocked it" UX) → Exercise → Tokenize.
contract StudioSmoke is ForkBase {
    SolvencyGuard guard;
    CoveredCallApp call_;
    GuardedXYCApp xyc;
    TokenizedCoveredCallApp tok;
    TakerHarness taker; // the pre-deployed "uiTaker" the TradeAmmPanel calls

    CoveredCallApp.Strategy cs; // demoStrategy() analog
    GuardedXYCApp.Strategy xs; // demoXycStrategy() analog
    TokenizedCoveredCallApp.Strategy ts;
    uint40 expiry;

    function setUp() public {
        _forkAndFund();
        guard = new SolvencyGuard(AQUA);
        call_ = new CoveredCallApp(AQUA, guard);
        xyc = new GuardedXYCApp(AQUA, guard);
        tok = new TokenizedCoveredCallApp(AQUA, guard);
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
        ts = TokenizedCoveredCallApp.Strategy({
            maker: maker,
            collateral: address(WETH),
            strikeAsset: address(USDC),
            notional: 6 ether,
            strike: 4_400e6,
            premium: 300e6,
            expiry: expiry,
            salt: bytes32(uint256(2))
        });

        deal(address(USDC), address(taker), 500_000e6);
        deal(address(WETH), address(taker), 100 ether);
        vm.prank(buyer);
        USDC.approve(address(call_), type(uint256).max);
    }

    /// @dev The Ship → SellCall → TradeAMM → Exercise panel sequence, asserting
    ///      the dashboard reads (rawBalances / totalReserved / headroom) at each
    ///      step and the guard-block revert the TradeAmmPanel renders as success.
    function test_ui_sharedCollateralFlow() public {
        // --- ShipPanel: call leg + AMM leg on the same 10 WETH ---
        vm.startPrank(maker);
        bytes32 callHash =
            AQUA.ship(address(call_), abi.encode(cs), _tokens(address(WETH), address(USDC)), _amounts(6 ether, 0));
        AQUA.ship(address(xyc), abi.encode(xs), _tokens(address(WETH), address(USDC)), _amounts(10 ether, 40_000e6));
        vm.stopPrank();

        // dashboard: AQUA.rawBalances(maker, coveredCall, hash, collateral)
        (uint248 shipped,) = AQUA.rawBalances(maker, address(call_), callHash, address(WETH));
        assertEq(shipped, 6 ether, "shipped collateral read");
        assertEq(guard.totalReserved(maker, address(WETH)), 0, "nothing reserved until sold");

        // --- SellCallPanel: buyer buys the call ---
        vm.prank(buyer);
        call_.buy(cs);
        assertEq(guard.totalReserved(maker, address(WETH)), 6 ether, "reserved after sale");
        assertEq(guard.headroom(maker, address(WETH)), 4 ether, "headroom = 10 real - 6 reserved");

        // --- TradeAmmPanel: over-pull beyond headroom → InsufficientHeadroom ---
        //     This is the revert the panel renders as "🛡 Guard blocked it".
        vm.expectRevert(
            abi.encodeWithSelector(ISolvencyGuard.InsufficientHeadroom.selector, maker, address(WETH), 5 ether, 6 ether)
        );
        taker.swapOut(xyc, xs, false, 5 ether, type(uint256).max);

        // --- TradeAmmPanel: a pull within headroom succeeds ---
        taker.swapOut(xyc, xs, false, 4 ether, type(uint256).max);
        assertEq(WETH.balanceOf(maker), 6 ether, "drained to the reservation boundary");
        assertEq(guard.headroom(maker, address(WETH)), 0, "headroom exhausted");

        // --- ExercisePanel: the option is honored in full at the boundary ---
        uint256 buyerWethBefore = WETH.balanceOf(buyer);
        vm.prank(buyer);
        uint256 paid = call_.exercise(cs, 6 ether);
        assertEq(paid, 26_400e6, "strike cost");
        assertEq(WETH.balanceOf(buyer), buyerWethBefore + 6 ether, "collateral delivered");
        assertEq(guard.totalReserved(maker, address(WETH)), 0, "reservation released");
    }

    /// @dev The Tokenize + BuyOption panels: ship → buy mints a per-series
    ///      OptionToken, then the dashboard reads optionTokenOf + totalSupply.
    function test_ui_tokenizedFlow() public {
        bytes32 h = tok.hashStrategy(ts);

        vm.prank(maker);
        AQUA.ship(address(tok), abi.encode(ts), _tokens(address(WETH), address(USDC)), _amounts(6 ether, 0));

        // dashboard: no series yet
        assertEq(tok.optionTokenOf(h), address(0), "no option series before buy");

        vm.prank(buyer);
        USDC.approve(address(tok), type(uint256).max);
        vm.prank(buyer);
        address optionToken = tok.buy(ts);

        // dashboard: optionTokenOf(hash) + OptionToken.totalSupply()
        assertEq(tok.optionTokenOf(h), optionToken, "option series address read");
        assertEq(OptionToken(optionToken).totalSupply(), 6 ether, "option supply = notional");
        assertEq(OptionToken(optionToken).balanceOf(buyer), 6 ether, "buyer holds the option");
        assertEq(guard.totalReserved(maker, address(WETH)), 6 ether, "collateral reserved for the series");

        // BuyOptionPanel: a holder exercises part of the series
        vm.prank(buyer);
        uint256 paid = tok.exercise(ts, 6 ether);
        assertEq(paid, 26_400e6, "strike cost");
        assertEq(OptionToken(optionToken).totalSupply(), 0, "series fully exercised");
        assertEq(guard.totalReserved(maker, address(WETH)), 0, "reservation released");
    }
}

/// @notice Wiring smoke test for the FORK yield path: aEthWETH is the live
///         collateral, and the ⏩ time-warp makes it accrue so the dashboard's
///         headroom visibly GROWS while a call is written against it.
contract StudioYieldSmoke is YieldForkBase {
    SolvencyGuard guard;
    CoveredCallApp call_;
    CoveredCallApp.Strategy cs;

    function test_ui_forkYieldGrowsHeadroom() public {
        _forkAndFundYield(10 ether, 50_000e6);
        guard = new SolvencyGuard(AQUA);
        call_ = new CoveredCallApp(AQUA, guard);

        cs = CoveredCallApp.Strategy({
            maker: maker,
            collateral: address(AWETH), // real Aave aEthWETH
            strikeAsset: address(USDC),
            notional: 6 ether,
            strike: 4_400e6,
            premium: 300e6,
            expiry: uint40(block.timestamp + 90 days),
            salt: bytes32(uint256(1))
        });

        vm.prank(maker);
        AQUA.ship(address(call_), abi.encode(cs), _tokens(address(AWETH), address(USDC)), _amounts(6 ether, 0));

        vm.prank(buyer);
        USDC.approve(address(call_), type(uint256).max);
        vm.prank(buyer);
        call_.buy(cs);

        uint256 balBefore = AWETH.balanceOf(maker);
        uint256 headroomBefore = guard.headroom(maker, address(AWETH));

        // ⏩ time-warp: the aToken rebases upward as Aave interest accrues.
        vm.warp(block.timestamp + 30 days);
        vm.roll(block.number + 1);

        uint256 balAfter = AWETH.balanceOf(maker);
        uint256 headroomAfter = guard.headroom(maker, address(AWETH));

        assertGt(balAfter, balBefore, "aEthWETH accrued interest");
        assertGt(headroomAfter, headroomBefore, "headroom grows while the call still backs 6");
        assertEq(guard.totalReserved(maker, address(AWETH)), 6 ether, "reservation unchanged by yield");
    }
}
