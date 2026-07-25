// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Test} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {Aqua} from "@1inch/aqua/src/Aqua.sol";

import {ISwapVM} from "swap-vm/interfaces/ISwapVM.sol";
import {MakerTraitsLib} from "swap-vm/libs/MakerTraits.sol";
import {TakerTraitsLib} from "swap-vm/libs/TakerTraits.sol";
import {Program, ProgramBuilder, Opcode} from "swap-vm-testutils/utils/ProgramBuilder.sol";
import {MockTaker} from "swap-vm-testutils/mocks/MockTaker.sol";

import {GuardedAquaSwapVMRouter} from "../src/GuardedAquaSwapVMRouter.sol";

import {IAqua} from "ryukendo/vendor/IAqua.sol";
import {ISolvencyGuard} from "ryukendo/interfaces/ISolvencyGuard.sol";
import {SolvencyGuard} from "ryukendo/SolvencyGuard.sol";
import {TokenizedCoveredCallApp} from "ryukendo/TokenizedCoveredCallApp.sol";
import {OptionToken} from "ryukendo/OptionToken.sol";

/// @title OptionSecondaryMarketTest
/// @notice Task 3 (sub-project C, market layer): proves a tokenized covered
///         call option genuinely resells on a real SwapVM Aqua-mode AMM, and
///         that the secondary buyer genuinely exercises the option they
///         bought on that market.
///
///         The order construction (build a plain `[XYCSwap, Salt]` program,
///         `MakerTraitsLib.build` the maker order, `AQUA.ship` it to the
///         router, then swap through a `MockTaker` with `TakerTraitsLib`
///         taker data) is reused verbatim from the certified, working
///         `script/sepolia/SwapVMOnchainDemo.sol` construction - only the
///         pool's tokens (optionToken/USDC instead of WETH/USDC), the
///         program (no SolvencyGuard opcode - option tokens are not reserved
///         collateral) and the AMM's liquidity provider (buyer1, the option
///         holder, instead of a collateral maker) differ.
///
/// @dev Fork test against the REAL, already-deployed Aqua on mainnet. The
///      `GuardedAquaSwapVMRouter` is deployed fresh in `setUp` (same pattern
///      as `test/SwapVMSolvency.t.sol` / `test/SwapVMDemoFork.t.sol`'s
///      `_deployRouter`), since - unlike the Sepolia demo - no router is
///      already deployed against the mainnet Aqua for this fork to reuse.
contract OptionSecondaryMarketTest is Test {
    using ProgramBuilder for Program;

    // Real Aqua + real mainnet tokens (see test/ForkBase.sol / test/tokenized/TokenizedCoveredCall.t.sol).
    address constant AQUA_ADDRESS = 0x1111113CCf1426A8E30e2bfF5E005d929bF6a90a;
    IAqua constant AQUA = IAqua(AQUA_ADDRESS);
    IERC20 constant WETH = IERC20(0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2);
    IERC20 constant USDC = IERC20(0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48);

    SolvencyGuard guard;
    TokenizedCoveredCallApp app;
    TokenizedCoveredCallApp.Strategy s;

    GuardedAquaSwapVMRouter router;
    MockTaker taker;

    OptionToken optionToken;

    address maker = makeAddr("maker"); // collateral maker of the covered call
    address buyer1 = makeAddr("buyer1"); // first buyer -> becomes the AMM LP
    address buyer2 = makeAddr("buyer2"); // secondary buyer, acquires via SwapVM

    ISwapVM.Order ammOrder;
    bytes32 ammOrderHash;

    /// @dev Mirrors `SwapVMOnchainDemo.IS_A_TO_B_FOR_WETH_OUT`: token sort
    ///      order (t0 < t1) is address-dependent, so resolve once whether
    ///      `isAToB` must be true or false to route the optionToken out.
    bool isAToBForOptionOut;

    uint256 internal constant _SALT = uint256(keccak256("option-secondary-market-fixed-salt"));

    // Covered call numbers - identical shape to test/tokenized/TokenizedCoveredCall.t.sol.
    uint256 internal constant _NOTIONAL = 6 ether;
    uint256 internal constant _STRIKE = 4_400e6; // USDC (6dp) per 1e18 WETH
    uint256 internal constant _PREMIUM = 300e6; // USDC (6dp)

    // AMM pool liquidity buyer1 ships: 4 optionToken + 16,000 USDC -> ~4000
    // USDC/option spot price, per the task brief's example.
    uint256 internal constant _POOL_OPTION = 4 ether;
    uint256 internal constant _POOL_USDC = 16_000e6;

    // buyer2 buys 1 optionToken out of the pool, exact-out.
    uint256 internal constant _BUY_AMOUNT = 1 ether;

    function setUp() public {
        vm.createSelectFork(vm.rpcUrl("mainnet"));

        guard = new SolvencyGuard(AQUA);
        app = new TokenizedCoveredCallApp(AQUA, ISolvencyGuard(address(guard)));
        router = new GuardedAquaSwapVMRouter(AQUA_ADDRESS, address(0), address(this), "SwapVM", "1.0.0");
        taker = new MockTaker(Aqua(AQUA_ADDRESS), router, address(this));

        // --- Leg 0: maker ships WETH collateral, buyer1 buys the call ---
        deal(address(WETH), maker, 10 ether);
        vm.startPrank(maker);
        WETH.approve(AQUA_ADDRESS, type(uint256).max);
        USDC.approve(AQUA_ADDRESS, type(uint256).max);
        vm.stopPrank();

        s = TokenizedCoveredCallApp.Strategy({
            maker: maker,
            collateral: address(WETH),
            strikeAsset: address(USDC),
            notional: _NOTIONAL,
            strike: _STRIKE,
            premium: _PREMIUM,
            expiry: uint40(block.timestamp + 30 days),
            salt: bytes32(uint256(1))
        });

        address[] memory callTokens = new address[](2);
        callTokens[0] = address(WETH);
        callTokens[1] = address(USDC);
        uint256[] memory callAmounts = new uint256[](2);
        callAmounts[0] = _NOTIONAL;
        callAmounts[1] = 0;
        vm.prank(maker);
        AQUA.ship(address(app), abi.encode(s), callTokens, callAmounts);

        // buyer1 needs USDC for the premium AND for the AMM leg's liquidity.
        deal(address(USDC), buyer1, 200_000e6);
        vm.prank(buyer1);
        USDC.approve(address(app), type(uint256).max);

        vm.prank(buyer1);
        address optionTokenAddr = app.buy(s);
        optionToken = OptionToken(optionTokenAddr);

        // --- Leg 1: buyer1 becomes the SwapVM AMM LP: optionToken/USDC,
        //     plain [XYCSwap, Salt] program, NO SolvencyGuard opcode. ---
        vm.startPrank(buyer1);
        optionToken.approve(AQUA_ADDRESS, type(uint256).max);
        USDC.approve(AQUA_ADDRESS, type(uint256).max);
        vm.stopPrank();

        (address t0, address t1) = address(optionToken) < address(USDC)
            ? (address(optionToken), address(USDC))
            : (address(USDC), address(optionToken));

        // isAToB=true routes (tokenIn,tokenOut)=(t0,t1); isAToB=false routes
        // (tokenOut,tokenIn)=(t0,t1). We always want the swap step below to
        // pull optionToken OUT, so pick whichever makes tokenOut == optionToken.
        isAToBForOptionOut = (t1 == address(optionToken));

        bytes memory ammProgram = bytes.concat(
            ProgramBuilder.build(Program.wrap(0), Opcode.XYCSwap),
            ProgramBuilder.build(Program.wrap(0), Opcode.Salt, abi.encodePacked(_SALT))
        );

        ammOrder = MakerTraitsLib.build(
            MakerTraitsLib.Args({
                maker: buyer1,
                tokenA: t0,
                tokenB: t1,
                shouldUnwrapWeth: false,
                useAquaInsteadOfSignature: true,
                allowZeroAmountIn: false,
                receiver: address(0),
                hasPreTransferInHook: false,
                hasPostTransferInHook: false,
                hasPreTransferOutHook: false,
                hasPostTransferOutHook: false,
                preTransferInTarget: address(0),
                preTransferInData: "",
                postTransferInTarget: address(0),
                postTransferInData: "",
                preTransferOutTarget: address(0),
                preTransferOutData: "",
                postTransferOutTarget: address(0),
                postTransferOutData: "",
                program: ammProgram
            })
        );

        address[] memory ammTokens = new address[](2);
        ammTokens[0] = t0;
        ammTokens[1] = t1;
        uint256[] memory ammAmounts = new uint256[](2);
        ammAmounts[0] = (t0 == address(optionToken)) ? _POOL_OPTION : _POOL_USDC;
        ammAmounts[1] = (t0 == address(optionToken)) ? _POOL_USDC : _POOL_OPTION;

        vm.prank(buyer1);
        bytes32 shippedHash = AQUA.ship(address(router), abi.encode(ammOrder), ammTokens, ammAmounts);
        ammOrderHash = router.hash(ammOrder);
        require(shippedHash == ammOrderHash, "order/strategy hash mismatch");

        // Fund the MockTaker generously with USDC so the swap fails on AMM
        // logic (if it fails at all), never on the taker's own balance.
        deal(address(USDC), address(taker), 50_000e6);
    }

    /// @dev Reimplementation of `SwapVMOnchainDemo._takerData`, adapted to
    ///      route the optionToken out to `buyer2` (via `to`) instead of the
    ///      taker itself, and to buy `_BUY_AMOUNT` optionToken exact-out.
    function _takerData() internal view returns (bytes memory) {
        return TakerTraitsLib.build(
            TakerTraitsLib.Args({
                taker: address(taker),
                isExactIn: false,
                isAToB: isAToBForOptionOut,
                shouldUnwrapWeth: false,
                isStrictThresholdAmount: false,
                isFirstTransferFromTaker: false,
                useTransferFromAndAquaPush: false,
                threshold: "",
                to: buyer2,
                deadline: 0,
                hasPreTransferInCallback: true,
                hasPreTransferOutCallback: false,
                preTransferInHookData: "",
                postTransferInHookData: "",
                preTransferOutHookData: "",
                postTransferOutHookData: "",
                preTransferInCallbackData: "",
                preTransferOutCallbackData: "",
                instructionsArgs: "",
                signature: ""
            })
        );
    }

    function test_optionResoldOnSwapVMThenExercisedBySecondaryBuyer() public {
        // --- baseline ---
        assertEq(optionToken.balanceOf(buyer1), _NOTIONAL, "buyer1 holds the full series after buying");
        assertEq(optionToken.balanceOf(buyer2), 0, "buyer2 starts with no options");

        (uint248 poolOptionBefore,) = AQUA.rawBalances(buyer1, address(router), ammOrderHash, address(optionToken));
        (uint248 poolUsdcBefore,) = AQUA.rawBalances(buyer1, address(router), ammOrderHash, address(USDC));
        assertEq(poolOptionBefore, _POOL_OPTION, "pool shipped 4 optionToken");
        assertEq(poolUsdcBefore, _POOL_USDC, "pool shipped 16,000 USDC");

        // ------------------------------------------------------------
        // STEP: buyer2 genuinely swaps USDC -> optionToken through the
        // real SwapVM AMM (MockTaker executes the swap; the resulting
        // optionToken is routed directly to buyer2 via TakerTraits.to).
        // ------------------------------------------------------------
        (uint256 amountIn, uint256 amountOut) = taker.swap(ammOrder, _BUY_AMOUNT, _takerData());

        assertEq(amountOut, _BUY_AMOUNT, "buyer2 bought exactly 1 optionToken, exact-out");
        assertGt(amountIn, 0, "buyer2's taker paid a nonzero USDC amountIn");

        assertEq(optionToken.balanceOf(buyer2), _BUY_AMOUNT, "buyer2 genuinely holds the bought optionToken");

        (uint248 poolOptionAfter,) = AQUA.rawBalances(buyer1, address(router), ammOrderHash, address(optionToken));
        (uint248 poolUsdcAfter,) = AQUA.rawBalances(buyer1, address(router), ammOrderHash, address(USDC));
        assertEq(poolOptionAfter, poolOptionBefore - _BUY_AMOUNT, "pool's optionToken balance fell by the bought amount");
        assertEq(poolUsdcAfter, poolUsdcBefore + amountIn, "buyer1's (maker's) Aqua-side USDC balance rose - sold the option");

        // ------------------------------------------------------------
        // STEP: buyer2 exercises the option they genuinely bought on the
        // secondary market.
        // ------------------------------------------------------------
        deal(address(USDC), buyer2, 10_000e6);
        vm.prank(buyer2);
        USDC.approve(address(app), type(uint256).max);

        uint256 buyer2WethBefore = WETH.balanceOf(buyer2);
        uint256 supplyBefore = optionToken.totalSupply();
        uint256 reservedBefore = guard.totalReserved(maker, address(WETH));

        vm.prank(buyer2);
        uint256 strikePaid = app.exercise(s, _BUY_AMOUNT);

        assertEq(strikePaid, app.quoteExercise(s, _BUY_AMOUNT), "strike quote matches what was paid");
        assertEq(WETH.balanceOf(buyer2), buyer2WethBefore + _BUY_AMOUNT, "buyer2 received WETH collateral");
        assertEq(optionToken.totalSupply(), supplyBefore - _BUY_AMOUNT, "optionToken supply fell by the exercised amount");
        assertEq(optionToken.balanceOf(buyer2), 0, "buyer2's exercised options were burned");
        assertEq(
            guard.totalReserved(maker, address(WETH)),
            reservedBefore - _BUY_AMOUNT,
            "guard reservation fell by exactly the exercised amount"
        );
    }
}
