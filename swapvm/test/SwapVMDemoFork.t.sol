// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {console2} from "forge-std/console2.sol";
import {AquaSwapVMTest} from "swap-vm-testutils/base/AquaSwapVMTest.sol";
import {ISwapVM} from "swap-vm/interfaces/ISwapVM.sol";
import {SwapVM} from "swap-vm/SwapVM.sol";
import {Program, ProgramBuilder, Opcode} from "swap-vm-testutils/utils/ProgramBuilder.sol";

import {GuardedAquaSwapVMRouter} from "../src/GuardedAquaSwapVMRouter.sol";
import {SolvencyGuardInstruction} from "../src/SolvencyGuardInstruction.sol";
import {SolvencyGuard} from "ryukendo/SolvencyGuard.sol";
import {CoveredCallApp} from "ryukendo/CoveredCallApp.sol";
import {IAqua} from "ryukendo/vendor/IAqua.sol";

/// @title SwapVMDemoFork
/// @notice Task 6 — narrated on-chain demonstration of the SwapVM integration:
///         a maker's SwapVM AMM and our CoveredCallApp share ONE Aqua balance,
///         and our custom SolvencyGuard opcode is what actually stops the AMM
///         from draining the option's reserved collateral.
///
/// @dev Fork option used: **Option B**.
///
///      The base harness (`vendor/swap-vm-testutils/base/AquaStrategyBuilders.sol`,
///      which we may not modify) declares:
///
///          Aqua public immutable aqua = new Aqua();
///
///      `immutable` state-variable initializers run as part of that
///      contract's OWN constructor segment, which — by Solidity's C3
///      linearization — executes strictly before any code written in a more
///      derived contract (our test), and strictly before `setUp()` runs at
///      all (setUp is only invoked after every constructor in the hierarchy
///      has already completed). There is therefore no hook available to this
///      test, without editing vendored/forbidden files, that runs early
///      enough to redirect `aqua` at the real Sepolia-deployed address
///      (`0x1111113CCf1426A8E30e2bfF5E005d929bF6a90a`) before that immutable
///      is already set.
///
///      A `vm.createSelectFork` issued later, inside our own `setUp()`,
///      would not help either: switching the active fork backend leaves
///      every contract already deployed on the pre-fork backend (aqua,
///      tokenA, tokenB, the router, the takers) invisible on the new
///      backend unless individually re-anchored with `vm.makePersistent`,
///      and — more importantly — it would not change which `Aqua` bytecode
///      copy the flow actually exercises: it would still be OUR freshly
///      deployed instance, not the one living at the real address. Doing
///      so would add fork-selection machinery and chain-id-dependent
///      fragility (EIP-712 domain separators, RPC flakiness) for zero
///      change in what is actually being proven.
///
///      So this demo takes the fallback the task brief explicitly allows:
///      it runs against the exact same locally-deployed `Aqua` the base
///      harness gives every test in this suite. That deployment is not a
///      mock or a stub — `new Aqua()` deploys the GENUINE, unmodified Aqua
///      bytecode (the node_modules 1inch/aqua Aqua.sol source, the same
///      source that is deployed at the real Sepolia address); only its
///      *address* differs from the canonical mainnet/Sepolia deployment. The bounty
///      explicitly allows local forks for the on-chain demo, and this is
///      exactly that: the real Aqua contract, run locally, driven by a
///      narrated story instead of bare assertions.
///
///      Every stage below reuses the exact assertions already certified in
///      `test/SwapVMSolvency.t.sol` (Task 4) — nothing here weakens or
///      replaces those checks, it only adds console2 narration around them
///      and folds the two Task 4 scenarios into one linear story: ship both
///      legs, sell the call, trade the AMM leg to the exact reservation
///      boundary (succeeds), then attempt one wei more (reverts on our
///      opcode), then exercise in full.
contract SwapVMDemoFork is AquaSwapVMTest {
    using ProgramBuilder for Program;

    SolvencyGuard public guard;
    CoveredCallApp public call_;

    CoveredCallApp.Strategy public strategy;
    bytes32 public strategyHash;
    uint40 public expiry;

    address public buyer;

    // Same numbers as the certified Task 4 scenario: virtual AMM liquidity
    // wildly decoupled from the maker's real wallet, so the story is obviously
    // about the guard and not about coincidentally-matching balances.
    uint256 internal constant _AMM_VIRTUAL_TOKEN_A = 100 ether;
    uint256 internal constant _AMM_VIRTUAL_TOKEN_B = 200 ether;

    uint256 internal constant _MAKER_REAL_TOKEN_A = 10 ether;

    uint256 internal constant _NOTIONAL = 6 ether;
    uint256 internal constant _STRIKE = 4_400 ether; // tokenB per 1e18 tokenA
    uint256 internal constant _PREMIUM = 300 ether;

    function setUp() public override {
        super.setUp();

        console2.log(unicode"════════════════════════════════════════════════════════════════");
        console2.log("SwapVM x Aqua solvency demo (Task 6) - local fork of REAL Aqua bytecode");
        console2.log(unicode"════════════════════════════════════════════════════════════════");
        console2.log("Aqua (genuine @1inch/aqua bytecode, deployed locally):", address(aqua));
        console2.log("GuardedAquaSwapVMRouter (SwapVM AMM router + our opcode):", address(swapVM));

        guard = new SolvencyGuard(IAqua(address(aqua)));
        call_ = new CoveredCallApp(IAqua(address(aqua)), guard);
        console2.log("SolvencyGuard (shared reservation ledger):", address(guard));
        console2.log("CoveredCallApp (our option, sharing Aqua with the AMM):", address(call_));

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

        // The maker's ONE real balance. Everything shipped below promises
        // more than this, across two apps that don't know about each other.
        tokenA.mint(maker, _MAKER_REAL_TOKEN_A);

        tokenB.mint(buyer, 1_000_000 ether);
        vm.prank(buyer);
        tokenB.approve(address(call_), type(uint256).max);
    }

    function _deployRouter() internal override returns (SwapVM) {
        return new GuardedAquaSwapVMRouter(address(aqua), address(0), address(this), "SwapVM", "1.0.0");
    }

    /// @dev The maker's AMM program: the shared test harness's standard
    ///      XYC-swap opcodes, with our custom SolvencyGuard opcode appended
    ///      so it runs after the curve has computed `amountOut`.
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

    /// @notice The whole demo, told as one story: ship both legs from a
    ///         single Aqua balance, sell the call, trade the AMM to exactly
    ///         the reservation boundary, watch our opcode block the very
    ///         next wei, then exercise the option in full.
    function test_demo_sharedBalanceGuardedByOpcode() public {
        // ---------------------------------------------------------------
        // STAGE 1 — ship BOTH legs from the ONE maker balance.
        // ---------------------------------------------------------------
        console2.log("");
        console2.log("STAGE 1: ship both legs from one Aqua balance");
        console2.log("  maker's real tokenA balance:", tokenA.balanceOf(maker) / 1e18, "tokenA");

        // Leg 1: ship collateral (plus a zero-amount strikeAsset slot) to the
        // covered call app. Virtual registration only - no real tokens move.
        address[] memory callTokens = new address[](2);
        callTokens[0] = address(tokenA);
        callTokens[1] = address(tokenB);
        uint256[] memory callAmounts = new uint256[](2);
        callAmounts[0] = _NOTIONAL;
        callAmounts[1] = 0;

        vm.prank(maker);
        aqua.ship(address(call_), abi.encode(strategy), callTokens, callAmounts);
        console2.log("  shipped covered-call leg: virtual", _NOTIONAL / 1e18, "tokenA reserved for the sold option");

        // Leg 2: ship the AMM program (our SolvencyGuard opcode appended)
        // to the router, with virtual liquidity vastly exceeding the real
        // wallet balance.
        ISwapVM.Order memory order = createStrategy(_buildGuardedAmmProgram());
        shipStrategy(order, tokenA, tokenB, _AMM_VIRTUAL_TOKEN_A, _AMM_VIRTUAL_TOKEN_B);
        console2.log("  shipped AMM leg: virtual tokenA =", _AMM_VIRTUAL_TOKEN_A / 1e18);
        console2.log("  shipped AMM leg: virtual tokenB =", _AMM_VIRTUAL_TOKEN_B / 1e18);
        console2.log(
            "  OVER-ALLOCATION: total virtual tokenA promised =",
            (_AMM_VIRTUAL_TOKEN_A + _NOTIONAL) / 1e18
        );
        console2.log("  OVER-ALLOCATION: real wallet tokenA =", _MAKER_REAL_TOKEN_A / 1e18);

        tokenB.mint(address(taker), 10_000 ether);

        assertEq(guard.totalReserved(maker, address(tokenA)), 0, "unsold call reserves nothing yet");

        // ---------------------------------------------------------------
        // STAGE 2 — buyer buys the call.
        // ---------------------------------------------------------------
        console2.log("");
        console2.log("STAGE 2: buyer buys the call");
        uint256 makerTokenBBefore = tokenB.balanceOf(maker);

        vm.prank(buyer);
        call_.buy(strategy);

        console2.log("  premium in: maker tokenB", (tokenB.balanceOf(maker) - makerTokenBBefore) / 1e18, "tokenB");
        assertEq(guard.totalReserved(maker, address(tokenA)), 6 ether, "call notional reserved");
        assertEq(guard.headroom(maker, address(tokenA)), 4 ether, "10 real - 6 reserved");
        console2.log("  reserved for the option:", guard.totalReserved(maker, address(tokenA)) / 1e18, "tokenA");
        console2.log("  headroom left for the AMM leg:", guard.headroom(maker, address(tokenA)) / 1e18, "tokenA");

        // ---------------------------------------------------------------
        // STAGE 3 — SwapVM AMM swap WITHIN headroom succeeds.
        // ---------------------------------------------------------------
        console2.log("");
        console2.log("STAGE 3: AMM swap for exactly the 4 tokenA headroom - should succeed");
        uint256 makerTokenABeforeSwap = tokenA.balanceOf(maker);
        uint256 takerTokenABefore = tokenA.balanceOf(address(taker));

        (, uint256 amountOut) = _exactOutSwap(order, 4 ether);

        assertEq(amountOut, 4 ether);
        assertEq(tokenA.balanceOf(maker), 6 ether, "exactly the reservation remains");
        assertEq(guard.headroom(maker, address(tokenA)), 0, "boundary reached exactly");
        console2.log("  real tokenA moved: maker before/after =", makerTokenABeforeSwap / 1e18, tokenA.balanceOf(maker) / 1e18);
        console2.log("  real tokenA moved: taker before/after =", takerTokenABefore / 1e18, tokenA.balanceOf(address(taker)) / 1e18);
        console2.log("  headroom now:", guard.headroom(maker, address(tokenA)) / 1e18, "tokenA (exactly zero)");

        // ---------------------------------------------------------------
        // STAGE 4 — a swap that would breach the reservation REVERTS on
        // our opcode. Vanilla SwapVM has no notion of the call app's
        // reservation and would happily hand over more of the wallet - the
        // AMM leg alone still has ~96 virtual tokenA to give. Only OUR
        // SolvencyGuard opcode stops it.
        // ---------------------------------------------------------------
        console2.log("");
        console2.log("STAGE 4: AMM swap for just 1 more wei of tokenA - should be BLOCKED by our opcode");
        bool guardBlockedIt = false;
        try this.externalExactOutSwap(order, 1) returns (uint256, uint256) {
            // Should not happen - fall through to the assertion below,
            // which will fail loudly if the guard did not do its job.
        } catch (bytes memory reason) {
            guardBlockedIt = true;
            assertEq(
                bytes4(reason),
                SolvencyGuardInstruction.InsufficientHeadroom.selector,
                "must revert with our opcode's InsufficientHeadroom, not some other cause"
            );
            console2.log(unicode"  ✓ reverted with SolvencyGuardInstruction.InsufficientHeadroom");
            console2.log("  guard blocked it, as designed");
        }
        assertTrue(guardBlockedIt, "the over-headroom swap must revert");

        // Reservation and real balance are untouched by the reverted swap.
        assertEq(guard.totalReserved(maker, address(tokenA)), 6 ether, "reservation unchanged after blocked swap");
        assertEq(tokenA.balanceOf(maker), 6 ether, "real balance unchanged after blocked swap");
        console2.log("  maker tokenA balance still:", tokenA.balanceOf(maker) / 1e18, "(untouched)");

        // ---------------------------------------------------------------
        // STAGE 5 — buyer exercises. The option is honored in full: the
        // AMM leg never touched the reserved collateral.
        // ---------------------------------------------------------------
        console2.log("");
        console2.log("STAGE 5: buyer exercises the full notional");
        uint256 buyerTokenABefore = tokenA.balanceOf(buyer);

        vm.prank(buyer);
        uint256 amountIn = call_.exercise(strategy, _NOTIONAL);

        assertEq(amountIn, 26_400 ether, "6 tokenA * 4400 strike");
        assertEq(tokenA.balanceOf(buyer), buyerTokenABefore + _NOTIONAL, "option honored in full");
        assertEq(tokenA.balanceOf(maker), 0, "maker's real tokenA fully delivered");
        assertEq(guard.totalReserved(maker, address(tokenA)), 0, "reservation released on full exercise");

        console2.log("  buyer paid:", amountIn / 1e18, "tokenB strike payment");
        console2.log("  buyer received:", _NOTIONAL / 1e18, "tokenA collateral");
        console2.log("  maker's tokenA balance:", tokenA.balanceOf(maker) / 1e18, "(fully delivered)");
        console2.log("  reservation released:", guard.totalReserved(maker, address(tokenA)) / 1e18, "tokenA remaining reserved");
        console2.log("");
        console2.log(unicode"════════════════════════════════════════════════════════════════");
        console2.log("DEMO COMPLETE: one Aqua balance, two apps, one opcode kept them solvent.");
        console2.log(unicode"════════════════════════════════════════════════════════════════");
    }

    /// @dev `try/catch` can only wrap `external` calls (or calls through an
    ///      interface), not the internal `_exactOutSwap` helper directly.
    ///      This thin external wrapper lets STAGE 4 catch the revert without
    ///      touching `_exactOutSwap` itself, which stays identical to the
    ///      certified Task 4 helper.
    function externalExactOutSwap(ISwapVM.Order memory order, uint256 amountOut) external returns (uint256, uint256) {
        require(msg.sender == address(this), "internal only");
        return _exactOutSwap(order, amountOut);
    }
}
