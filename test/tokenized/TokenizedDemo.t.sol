// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Test, console2} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IAqua} from "../../src/vendor/IAqua.sol";
import {ISolvencyGuard} from "../../src/interfaces/ISolvencyGuard.sol";
import {SolvencyGuard} from "../../src/SolvencyGuard.sol";
import {TokenizedCoveredCallApp} from "../../src/TokenizedCoveredCallApp.sol";
import {OptionToken} from "../../src/OptionToken.sol";

/// @title TokenizedDemo
/// @notice Narrated fork demo: a covered call is issued as a fungible
///         `OptionToken`, resold to a party who never dealt with the writer,
///         and exercised by that secondary holder — with the SolvencyGuard
///         reservation tracking the option's outstanding supply the whole
///         time. This test stands the resale in with a plain
///         `optionToken.transfer` to keep the demo self-contained and fast;
///         the real SwapVM AMM resale (buyer ships liquidity, a secondary
///         buyer genuinely swaps in through `GuardedAquaSwapVMRouter`) is
///         proven end-to-end on a mainnet fork in
///         `swapvm/test/OptionSecondaryMarket.t.sol` (Task 3).
///
///         Every number printed below is read from live fork state
///         (OptionToken.balanceOf/totalSupply, guard.totalReserved,
///         WETH/USDC balances) at the moment it is printed — nothing is
///         hardcoded. Run with:
///           source .env && forge test --match-contract TokenizedDemo -vv
contract TokenizedDemoTest is Test {
    IAqua constant AQUA = IAqua(0x1111113CCf1426A8E30e2bfF5E005d929bF6a90a);
    IERC20 constant WETH = IERC20(0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2);
    IERC20 constant USDC = IERC20(0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48);

    SolvencyGuard guard;
    TokenizedCoveredCallApp app;
    TokenizedCoveredCallApp.Strategy s;
    OptionToken optionToken;

    address maker = makeAddr("maker");
    address buyer1 = makeAddr("buyer1");
    address secondaryHolder = makeAddr("secondaryHolder");

    function setUp() public {
        vm.createSelectFork(vm.rpcUrl("mainnet"));
        guard = new SolvencyGuard(AQUA);
        app = new TokenizedCoveredCallApp(AQUA, ISolvencyGuard(address(guard)));

        deal(address(WETH), maker, 10 ether);
        deal(address(USDC), buyer1, 200_000e6);
        deal(address(USDC), secondaryHolder, 200_000e6);

        vm.startPrank(maker);
        WETH.approve(address(AQUA), type(uint256).max);
        USDC.approve(address(AQUA), type(uint256).max);
        vm.stopPrank();

        s = TokenizedCoveredCallApp.Strategy({
            maker: maker,
            collateral: address(WETH),
            strikeAsset: address(USDC),
            notional: 6 ether,
            strike: 4_400e6,
            premium: 300e6,
            expiry: uint40(block.timestamp + 30 days),
            salt: bytes32(uint256(1))
        });

        vm.prank(buyer1);
        USDC.approve(address(app), type(uint256).max);
        vm.prank(secondaryHolder);
        USDC.approve(address(app), type(uint256).max);
    }

    function test_narratedTokenizedOptionResale() public {
        console2.log("===============================================================");
        console2.log("  Tokenized covered call: issued by one party, resold, and");
        console2.log("  exercised by a holder who never transacted with the writer.");
        console2.log("===============================================================");

        _stage1ShipCollateral();
        _stage2Buy();
        _stage3Resell();
        _stage4SecondaryExercises();
        _stage5ReservationReleased();

        console2.log("");
        console2.log("---------------------------------------------------------------");
        console2.log("SUMMARY: the option was minted by one party, changed hands, and");
        console2.log("  was exercised by a holder that never bought it from the");
        console2.log("  writer -- a fungible, tradeable option.");
        console2.log("---------------------------------------------------------------");
    }

    /// @dev [1] maker ships 6 WETH collateral to the app for this strategy.
    function _stage1ShipCollateral() internal {
        address[] memory t = new address[](2);
        t[0] = address(WETH);
        t[1] = address(USDC);
        uint256[] memory a = new uint256[](2);
        a[0] = 6 ether;
        a[1] = 0;

        vm.prank(maker);
        AQUA.ship(address(app), abi.encode(s), t, a);

        (uint248 shipped,) = AQUA.rawBalances(maker, address(app), app.hashStrategy(s), address(WETH));

        console2.log("");
        console2.log("[1] maker shipped WETH collateral to TokenizedCoveredCallApp");
        console2.log("    shipped collateral (wei):", uint256(shipped));
        assertEq(uint256(shipped), 6 ether, "maker shipped 6 WETH");
    }

    /// @dev [2] buyer1 buys the series: mints 6 optionToken, premium to
    ///      maker, 6 WETH reserved -- reservation == supply.
    function _stage2Buy() internal {
        uint256 makerUsdcBefore = USDC.balanceOf(maker);

        vm.prank(buyer1);
        address optionTokenAddr = app.buy(s);
        optionToken = OptionToken(optionTokenAddr);

        uint256 premiumReceived = USDC.balanceOf(maker) - makerUsdcBefore;
        uint256 supply = optionToken.totalSupply();
        uint256 reserved = guard.totalReserved(maker, address(WETH));

        console2.log("");
        console2.log("[2] buyer1 bought the series");
        console2.log("    optionToken deployed at:          ", optionTokenAddr);
        console2.log("    optionToken minted to buyer1 (wei):", optionToken.balanceOf(buyer1));
        console2.log("    premium paid to maker (USDC):     ", premiumReceived);
        console2.log("    WETH reserved by the guard (wei): ", reserved);
        console2.log("    outstanding optionToken supply (wei):", supply);
        assertEq(optionToken.balanceOf(buyer1), 6 ether, "buyer1 holds 6 option tokens");
        assertEq(supply, 6 ether, "supply is 6 option tokens");
        assertEq(premiumReceived, 300e6, "300 USDC premium to maker");
        assertEq(reserved, supply, "reservation == outstanding supply");
    }

    /// @dev [3] buyer1 sells the option to a secondary holder. A plain
    ///      transfer stands in for the trade here; the genuine SwapVM AMM
    ///      resale (a real swap through GuardedAquaSwapVMRouter) is proven
    ///      end-to-end in swapvm/test/OptionSecondaryMarket.t.sol (Task 3).
    function _stage3Resell() internal {
        uint256 amount = optionToken.balanceOf(buyer1);

        vm.prank(buyer1);
        optionToken.transfer(secondaryHolder, amount);

        console2.log("");
        console2.log("[3] buyer1 sold/transferred the option to a secondary holder");
        console2.log("    (plain transfer here for a fast, self-contained demo -- the");
        console2.log("     real SwapVM AMM resale, where a secondary buyer genuinely");
        console2.log("     swaps in through GuardedAquaSwapVMRouter, is proven on a");
        console2.log("     mainnet fork in swapvm/test/OptionSecondaryMarket.t.sol)");
        console2.log("    secondary holder's optionToken balance (wei):", optionToken.balanceOf(secondaryHolder));
        console2.log("    buyer1's remaining optionToken balance (wei):", optionToken.balanceOf(buyer1));
        assertEq(optionToken.balanceOf(secondaryHolder), 6 ether, "secondary holder received the full position");
        assertEq(optionToken.balanceOf(buyer1), 0, "buyer1 holds nothing after the resale");
    }

    /// @dev [4] the secondary holder -- who never bought from the writer --
    ///      exercises: burns option tokens, pays strike, receives collateral.
    function _stage4SecondaryExercises() internal {
        uint256 secondaryWethBefore = WETH.balanceOf(secondaryHolder);
        uint256 secondaryUsdcBefore = USDC.balanceOf(secondaryHolder);

        vm.prank(secondaryHolder);
        uint256 strikePaid = app.exercise(s, 6 ether);

        uint256 usdcSpent = secondaryUsdcBefore - USDC.balanceOf(secondaryHolder);
        uint256 wethReceived = WETH.balanceOf(secondaryHolder) - secondaryWethBefore;

        console2.log("");
        console2.log("[4] secondary holder exercised (never transacted with the writer)");
        console2.log("    strike paid (USDC):        ", strikePaid);
        console2.log("    WETH collateral received:  ", wethReceived);
        console2.log("    secondary optionToken balance after burn (wei):", optionToken.balanceOf(secondaryHolder));
        assertEq(strikePaid, 26_400e6, "6 WETH * 4400 strike");
        assertEq(usdcSpent, 26_400e6, "secondary holder actually paid the strike");
        assertEq(wethReceived, 6 ether, "secondary holder received all 6 WETH collateral");
        assertEq(optionToken.balanceOf(secondaryHolder), 0, "exercised option tokens were burned");
    }

    /// @dev [5] reservation released to 0; totalSupply 0.
    function _stage5ReservationReleased() internal view {
        uint256 supply = optionToken.totalSupply();
        uint256 reserved = guard.totalReserved(maker, address(WETH));

        console2.log("");
        console2.log("[5] reservation released, supply fully burned");
        console2.log("    outstanding optionToken supply (wei):", supply);
        console2.log("    WETH reserved by the guard (wei):    ", reserved);
        assertEq(supply, 0, "all option tokens burned");
        assertEq(reserved, 0, "reservation fully released");
    }
}
