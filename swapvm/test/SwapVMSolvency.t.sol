// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {AquaSwapVMTest} from "swap-vm-testutils/base/AquaSwapVMTest.sol";
import {ISwapVM} from "swap-vm/interfaces/ISwapVM.sol";
import {SwapVM} from "swap-vm/SwapVM.sol";
import {Program, ProgramBuilder, Opcode} from "swap-vm-testutils/utils/ProgramBuilder.sol";

import {GuardedAquaSwapVMRouter} from "../src/GuardedAquaSwapVMRouter.sol";
import {SolvencyGuardInstruction} from "../src/SolvencyGuardInstruction.sol";
import {SolvencyGuard} from "ryukendo/SolvencyGuard.sol";
import {CoveredCallApp} from "ryukendo/CoveredCallApp.sol";
import {IAqua} from "ryukendo/vendor/IAqua.sol";

/// @title SwapVMSolvencyTest
/// @notice The payoff integration test for the SwapVM fork: a SwapVM AMM order
///         and our CoveredCallApp share ONE maker wallet balance through the
///         SAME local Aqua deployment. The maker over-commits (100 virtual
///         tokenA to the AMM leg + 6 virtual tokenA to the sold call, against
///         only 10 real tokenA in the wallet). Vanilla SwapVM has no idea the
///         call app even exists, so nothing stops its AMM leg from draining
///         the wallet straight through the call's collateral. Our custom
///         `SolvencyGuard` opcode, appended to the end of the maker's AMM
///         program and dispatched by `GuardedAquaSwapVMRouter`, is what
///         actually stops it: it reads the SAME `SolvencyGuard` the call app
///         reserves against, and reverts a swap that would pull the maker's
///         real balance below its reservations.
///
/// @dev `tokenA` stands in for WETH (the shared collateral) and `tokenB`
///      stands in for the strike asset (e.g. USDC), matching the base's mock
///      tokens per the task brief ("adapt token choices to the base's mock
///      tokens"). Numbers mirror the sibling `test/Solvency.t.sol` scenario
///      in the parent project (10 real WETH backing both a 6 WETH call and an
///      AMM leg simultaneously), adapted to SwapVM's own AMM mechanics.
contract SwapVMSolvencyTest is AquaSwapVMTest {
    using ProgramBuilder for Program;

    SolvencyGuard public guard;
    CoveredCallApp public call_;

    CoveredCallApp.Strategy public strategy;
    bytes32 public strategyHash;
    uint40 public expiry;

    address public buyer;

    // Virtual liquidity shipped to the SwapVM AMM leg. Chosen so the reverse
    // XYC formula (exact-out) never underflows for the 4/5 tokenA amounts
    // this test pulls, and large enough to be obviously decoupled from the
    // maker's real 10 tokenA wallet balance.
    uint256 internal constant _AMM_VIRTUAL_TOKEN_A = 100 ether;
    uint256 internal constant _AMM_VIRTUAL_TOKEN_B = 200 ether;

    uint256 internal constant _MAKER_REAL_TOKEN_A = 10 ether;

    uint256 internal constant _NOTIONAL = 6 ether;
    uint256 internal constant _STRIKE = 4_400 ether; // tokenB per 1e18 tokenA
    uint256 internal constant _PREMIUM = 300 ether;

    function setUp() public override {
        super.setUp();

        guard = new SolvencyGuard(IAqua(address(aqua)));
        call_ = new CoveredCallApp(IAqua(address(aqua)), guard);

        buyer = makeAddr("buyer");

        expiry = uint40(block.timestamp + 7 days);
        strategy = CoveredCallApp.Strategy({
            maker: maker,
            collateral: address(tokenA),
            strikeAsset: address(tokenB),
            notional: _NOTIONAL,
            strike: _STRIKE,
            premium: _PREMIUM,
            expiry: expiry,
            salt: bytes32(uint256(1))
        });
        strategyHash = call_.hashStrategy(strategy);

        // The maker's ONE real balance: 10 tokenA. Everything below promises
        // more than this against it, across two apps that don't know about
        // each other.
        tokenA.mint(maker, _MAKER_REAL_TOKEN_A);

        // Leg 1: ship the collateral (and a zero-amount strikeAsset entry, so
        // Aqua registers a token slot the app can later push into) to the
        // covered call app. This is a virtual registration only - no real
        // tokens move.
        address[] memory callTokens = new address[](2);
        callTokens[0] = address(tokenA);
        callTokens[1] = address(tokenB);
        uint256[] memory callAmounts = new uint256[](2);
        callAmounts[0] = _NOTIONAL;
        callAmounts[1] = 0;

        vm.prank(maker);
        aqua.ship(address(call_), abi.encode(strategy), callTokens, callAmounts);

        // Buyer needs tokenB for the premium and, later, the strike payment.
        tokenB.mint(buyer, 1_000_000 ether);
        vm.prank(buyer);
        tokenB.approve(address(call_), type(uint256).max);
    }

    function _deployRouter() internal override returns (SwapVM) {
        return new GuardedAquaSwapVMRouter(address(aqua), address(0), address(this), "SwapVM", "1.0.0");
    }

    /// @dev The maker's AMM program: the standard XYC-swap opcodes built by
    ///      the shared test harness (not fabricated - this is the exact
    ///      helper the reference `SwapVMAquaTest` uses), with our custom
    ///      SolvencyGuard opcode appended at the end so it runs after the
    ///      curve has computed `amountOut`.
    function _buildGuardedAmmProgram() internal view returns (bytes memory) {
        MakerSetup memory setup = MakerSetup({
            balanceA: _AMM_VIRTUAL_TOKEN_A,
            balanceB: _AMM_VIRTUAL_TOKEN_B,
            priceMin: 0,
            priceMax: 0,
            protocolFeeBps: 0,
            feeInBps: 0,
            protocolFeeRecipient: address(0),
            swapType: SwapType.XYC
        });

        Program p;
        return bytes.concat(
            buildProgram(setup),
            ProgramBuilder.build(p, Opcode.SolvencyGuard, abi.encodePacked(address(guard)))
        );
    }

    /// @dev Ships the AMM leg (Leg 2): 100 virtual tokenA + 200 virtual
    ///      tokenB, on top of the 6 virtual tokenA already promised to the
    ///      call app in setUp - 106 virtual tokenA against 10 real tokenA.
    function _shipAmmLeg() internal returns (ISwapVM.Order memory order) {
        order = createStrategy(_buildGuardedAmmProgram());
        shipStrategy(order, tokenA, tokenB, _AMM_VIRTUAL_TOKEN_A, _AMM_VIRTUAL_TOKEN_B);
    }

    function _sellTheCall() internal {
        vm.prank(buyer);
        call_.buy(strategy);
    }

    /// @dev Funds the taker with tokenB well beyond anything this test's
    ///      exact-out swaps could ever require, so that a swap which reverts
    ///      does so on the guard and never on the taker's own balance. Called
    ///      up front, never right before an `expectRevert`-guarded call -
    ///      `expectRevert` only applies to the NEXT call, and mint() itself
    ///      does not revert.
    function _fundTakerGenerously() internal {
        tokenB.mint(address(taker), 10_000 ether);
    }

    function _exactOutSwap(ISwapVM.Order memory order, uint256 amountOut) internal returns (uint256, uint256) {
        SwapProgram memory swapProgram = SwapProgram({
            amount: amountOut,
            taker: taker,
            tokenA: tokenA,
            tokenB: tokenB,
            zeroForOne: false, // isAToB = false -> tokenIn = tokenB, tokenOut = tokenA (the shared collateral)
            isExactIn: false // exact-out: `amount` IS the requested amountOut
        });

        return swap(swapProgram, order);
    }

    /// @notice The whole point of the fork: selling the call reserves 6 of
    ///         the maker's 10 real tokenA. The AMM leg can then freely pull
    ///         tokenA up to the remaining 4 headroom, but a pull for 5 -
    ///         which vanilla SwapVM would happily execute since it has no
    ///         notion of the call app's reservation - is blocked by our
    ///         SolvencyGuard opcode. Afterwards, the option is still honored
    ///         in full: the AMM leg never touched the reserved collateral.
    function test_ammBlockedAtCoveredCallReservationBoundary_optionStillHonored() public {
        ISwapVM.Order memory order = _shipAmmLeg();
        _fundTakerGenerously();

        // Before the call is sold, nothing is reserved and the guard has
        // nothing to bite on.
        assertEq(guard.totalReserved(maker, address(tokenA)), 0, "unsold call reserves nothing");

        _sellTheCall();

        // Reserved 6, headroom 10 - 6 = 4.
        assertEq(guard.totalReserved(maker, address(tokenA)), 6 ether, "call notional reserved");
        assertEq(guard.headroom(maker, address(tokenA)), 4 ether, "10 real - 6 reserved");

        // A swap pulling 5 tokenA out of the maker exceeds the 4 tokenA
        // headroom and must revert on OUR guard opcode, not on any AMM or
        // Aqua-ledger constraint (the AMM leg alone has 100 virtual tokenA
        // to give, so nothing but the guard would stop this).
        vm.expectRevert(SolvencyGuardInstruction.InsufficientHeadroom.selector);
        _exactOutSwap(order, 5 ether);

        // Reservation and real balance are untouched by the reverted swap.
        assertEq(guard.totalReserved(maker, address(tokenA)), 6 ether);
        assertEq(tokenA.balanceOf(maker), _MAKER_REAL_TOKEN_A);

        // A swap pulling exactly 4 tokenA stays within headroom and succeeds.
        (, uint256 amountOut) = _exactOutSwap(order, 4 ether);
        assertEq(amountOut, 4 ether);
        assertEq(tokenA.balanceOf(maker), 6 ether, "exactly the reservation remains");
        assertEq(guard.headroom(maker, address(tokenA)), 0, "boundary reached exactly");

        // Now that the AMM leg has drawn the wallet all the way down to the
        // reservation boundary, the buyer can still exercise the FULL
        // notional: the option was honored, the guard did its job.
        uint256 buyerTokenABefore = tokenA.balanceOf(buyer);

        vm.prank(buyer);
        uint256 amountIn = call_.exercise(strategy, _NOTIONAL);

        assertEq(amountIn, 26_400 ether, "6 tokenA * 4400 strike");
        assertEq(tokenA.balanceOf(buyer), buyerTokenABefore + _NOTIONAL, "option honored in full");
        assertEq(tokenA.balanceOf(maker), 0);
        assertEq(guard.totalReserved(maker, address(tokenA)), 0, "reservation released on full exercise");
    }

    /// @notice Isolated boundary check: a swap that stays exactly at the
    ///         headroom limit succeeds; one wei more of amountOut reverts.
    function test_ammSwapAtExactHeadroomSucceeds_oneMoreReverts() public {
        ISwapVM.Order memory order = _shipAmmLeg();
        _fundTakerGenerously();
        _sellTheCall();

        assertEq(guard.headroom(maker, address(tokenA)), 4 ether);

        (, uint256 amountOut) = _exactOutSwap(order, 4 ether);
        assertEq(amountOut, 4 ether);
        assertEq(guard.headroom(maker, address(tokenA)), 0);

        vm.expectRevert(SolvencyGuardInstruction.InsufficientHeadroom.selector);
        _exactOutSwap(order, 1);
    }
}
