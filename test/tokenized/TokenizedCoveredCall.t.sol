// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Test} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IAqua} from "../../src/vendor/IAqua.sol";
import {ISolvencyGuard} from "../../src/interfaces/ISolvencyGuard.sol";
import {SolvencyGuard} from "../../src/SolvencyGuard.sol";
import {TokenizedCoveredCallApp} from "../../src/TokenizedCoveredCallApp.sol";
import {OptionToken} from "../../src/OptionToken.sol";

contract TokenizedCoveredCallTest is Test {
    IAqua constant AQUA = IAqua(0x1111113CCf1426A8E30e2bfF5E005d929bF6a90a);
    IERC20 constant WETH = IERC20(0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2);
    IERC20 constant USDC = IERC20(0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48);

    SolvencyGuard guard;
    TokenizedCoveredCallApp app;
    TokenizedCoveredCallApp.Strategy s;

    address maker = makeAddr("maker");
    address buyer = makeAddr("buyer");
    address secondary = makeAddr("secondary");

    function setUp() public {
        vm.createSelectFork(vm.rpcUrl("mainnet"));
        guard = new SolvencyGuard(AQUA);
        app = new TokenizedCoveredCallApp(AQUA, ISolvencyGuard(address(guard)));

        deal(address(WETH), maker, 10 ether);
        deal(address(USDC), buyer, 200_000e6);
        deal(address(USDC), secondary, 200_000e6);

        vm.startPrank(maker);
        WETH.approve(address(AQUA), type(uint256).max);
        USDC.approve(address(AQUA), type(uint256).max);
        vm.stopPrank();

        s = TokenizedCoveredCallApp.Strategy({
            maker: maker, collateral: address(WETH), strikeAsset: address(USDC),
            notional: 6 ether, strike: 4_400e6, premium: 300e6,
            expiry: uint40(block.timestamp + 30 days), salt: bytes32(uint256(1))
        });

        address[] memory t = new address[](2); t[0] = address(WETH); t[1] = address(USDC);
        uint256[] memory a = new uint256[](2); a[0] = 6 ether; a[1] = 0;
        vm.prank(maker);
        AQUA.ship(address(app), abi.encode(s), t, a);

        vm.prank(buyer);
        USDC.approve(address(app), type(uint256).max);
        vm.prank(secondary);
        USDC.approve(address(app), type(uint256).max);
    }

    function _hash() internal view returns (bytes32) { return keccak256(abi.encode(s)); }

    function test_buyMintsAndReserves() public {
        vm.prank(buyer);
        address ot = app.buy(s);
        assertEq(OptionToken(ot).balanceOf(buyer), 6 ether, "buyer holds 6 option tokens");
        assertEq(OptionToken(ot).totalSupply(), 6 ether);
        assertEq(guard.totalReserved(maker, address(WETH)), 6 ether, "reservation == supply");
        assertEq(USDC.balanceOf(maker), 300e6, "premium to maker");
    }

    function test_anyHolderCanExercise_permissionless() public {
        vm.prank(buyer);
        address ot = app.buy(s);
        // buyer transfers the option to a secondary holder (simulating a resale)
        vm.prank(buyer);
        OptionToken(ot).transfer(secondary, 6 ether);

        uint256 secWethBefore = WETH.balanceOf(secondary);
        vm.prank(secondary);
        uint256 amountIn = app.exercise(s, 6 ether);

        assertEq(amountIn, 26_400e6, "6 * 4400 strike");
        assertEq(WETH.balanceOf(secondary), secWethBefore + 6 ether, "secondary got collateral");
        assertEq(OptionToken(ot).totalSupply(), 0, "all burned");
        assertEq(guard.totalReserved(maker, address(WETH)), 0, "reservation released");
    }

    function test_partialExercise_reservationTracksSupply() public {
        vm.prank(buyer);
        address ot = app.buy(s);
        vm.prank(buyer);
        app.exercise(s, 2 ether);
        assertEq(OptionToken(ot).totalSupply(), 4 ether);
        assertEq(guard.totalReserved(maker, address(WETH)), 4 ether, "reservation == supply after partial");
    }

    function test_doubleBuyReverts() public {
        vm.prank(buyer);
        app.buy(s);
        vm.prank(secondary);
        vm.expectRevert(TokenizedCoveredCallApp.AlreadyIssued.selector);
        app.buy(s);
    }

    function test_expireReleasesRemainder_thenExerciseReverts() public {
        vm.prank(buyer);
        app.buy(s);
        vm.warp(uint256(s.expiry));
        app.expire(s);
        assertEq(guard.totalReserved(maker, address(WETH)), 0, "expire released");
        vm.prank(buyer);
        vm.expectRevert(TokenizedCoveredCallApp.Expired.selector);
        app.exercise(s, 1 ether);
    }

    function test_exerciseMoreThanHeldReverts() public {
        vm.prank(buyer);
        app.buy(s);

        // (a) secondary holds 0 option tokens; exercising 1 ether (within the
        // 6 ether total supply) reverts on burn with an OZ insufficient-balance error.
        vm.prank(secondary);
        vm.expectRevert();
        app.exercise(s, 1 ether);

        // (b) exercising more than the 6 ether total supply reverts with the
        // descriptive ExceedsOutstanding error instead of a bare underflow panic.
        vm.prank(buyer);
        vm.expectRevert(
            abi.encodeWithSelector(TokenizedCoveredCallApp.ExceedsOutstanding.selector, 7 ether, 6 ether)
        );
        app.exercise(s, 7 ether);
    }

    function test_quoteExercise() public view {
        assertEq(app.quoteExercise(s, 6 ether), 26_400e6, "6 * 4400 strike");
    }

    function test_hashStrategy() public view {
        assertEq(app.hashStrategy(s), keccak256(abi.encode(s)));
    }
}
