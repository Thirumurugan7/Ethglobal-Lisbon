// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {Aqua} from "@1inch/aqua/src/Aqua.sol";

import {ISwapVM} from "swap-vm/interfaces/ISwapVM.sol";
import {SwapVM} from "swap-vm/SwapVM.sol";
import {MakerTraitsLib} from "swap-vm/libs/MakerTraits.sol";
import {TakerTraitsLib} from "swap-vm/libs/TakerTraits.sol";
import {Program, ProgramBuilder, Opcode} from "swap-vm-testutils/utils/ProgramBuilder.sol";
import {MockTaker} from "swap-vm-testutils/mocks/MockTaker.sol";

import {IAqua} from "ryukendo/vendor/IAqua.sol";
import {ISolvencyGuard} from "ryukendo/interfaces/ISolvencyGuard.sol";
import {SolvencyGuard} from "ryukendo/SolvencyGuard.sol";
import {CoveredCallApp} from "ryukendo/CoveredCallApp.sol";

import {MockERC20} from "./MockERC20.sol";

/// @notice A distinct buyer/holder address so option movements are real
///         transfers (not self-transfers). Deployed and funded by the demo.
///         Verbatim pattern from ../../../script/sepolia/SepoliaDemo.sol.
contract DemoBuyer {
    function approveMax(IERC20 token, address spender) external {
        token.approve(spender, type(uint256).max);
    }

    function buy(CoveredCallApp call, CoveredCallApp.Strategy calldata s) external {
        call.buy(s);
    }

    function exercise(CoveredCallApp call, CoveredCallApp.Strategy calldata s, uint256 amount) external {
        call.exercise(s, amount);
    }
}

/// @title SwapVMOnchainDemo
/// @notice On-chain orchestrator for the SwapVM leg of the Sepolia demo, the
///         SwapVM sibling of `../../../script/sepolia/SepoliaDemo.sol` (read
///         that file first - this is the same structural pattern, adapted to
///         SwapVM's AMM order instead of `GuardedXYCApp`). Deploys the demo
///         stack (against the REAL Aqua and the already-deployed
///         `GuardedAquaSwapVMRouter`, both passed in at construction time),
///         then exposes one function per narrative step so each becomes a
///         distinct, labeled Sepolia transaction with its own hash.
///
///         This contract itself is the "maker" and the SwapVM order's
///         taker-side owner; the buyer/holder role is collapsed onto the
///         separate `BUYER` contract so option movement is a real transfer.
///         Every step is a genuine on-chain interaction: the SwapVM AMM order
///         (carrying our custom SolvencyGuard opcode, appended to the maker's
///         program) and `CoveredCallApp` share ONE Aqua balance for this
///         maker, exactly like the certified `SwapVMSolvency.t.sol` /
///         `SwapVMDemoFork.t.sol` scenarios, but driven as real transactions.
///
/// @dev Cannot inherit swap-vm's Test-based `AquaStrategyBuilders` /
///      `AquaSwapVMTest` (they use `vm` cheatcodes and this contract is
///      broadcast for real). The pure order-building logic from
///      `AquaStrategyBuilders.createStrategy` / `shipStrategy` and
///      `AquaSwapVMTest.takerData` is reimplemented here directly against the
///      same libraries (`MakerTraitsLib`, `TakerTraitsLib`, `ProgramBuilder`),
///      which are all `pure` and work fine outside a Test contract. The one
///      cheatcode-dependent piece - `vm.randomUint()` used for the program's
///      `Salt` opcode - is replaced with a fixed constant (`_SALT`); the Salt
///      opcode only needs to be present and does not need to be random for
///      this demo's correctness.
contract SwapVMOnchainDemo {
    using ProgramBuilder for Program;

    IAqua public immutable AQUA;
    SwapVM public immutable ROUTER;

    MockERC20 public immutable WETH;
    MockERC20 public immutable USDC;

    SolvencyGuard public immutable GUARD;
    CoveredCallApp public immutable CALL;
    MockTaker public immutable TAKER;
    DemoBuyer public immutable BUYER;

    CoveredCallApp.Strategy public callStrat;
    ISwapVM.Order public ammOrder;
    bytes32 public ammOrderHash;

    /// @dev true if the SwapVM order's sorted tokenA slot is WETH (so a
    ///      tokenOut-is-WETH swap must set the taker's isAToB accordingly).
    ///      Token sort order is address-dependent (CREATE addresses are not
    ///      predictable ahead of deployment), so this is resolved once in the
    ///      constructor and reused by every swap step.
    bool public immutable IS_A_TO_B_FOR_WETH_OUT;

    // Fixed salt for the program's Salt opcode, replacing vm.randomUint()
    // (unavailable outside a Test contract / cheatcode context). Any fixed
    // value works: the opcode only needs to be present in the program.
    uint256 internal constant _SALT = uint256(keccak256("swapvm-onchain-demo-fixed-salt"));

    // Virtual liquidity shipped to the SwapVM AMM leg - wildly decoupled from
    // the maker's real 10 WETH wallet, same magnitude as the certified
    // SwapVMSolvency.t.sol / SwapVMDemoFork.t.sol scenarios (proven not to
    // underflow the reverse XYC formula for the 4/5 WETH amounts this demo
    // pulls). These are raw Aqua ledger integers for the AMM curve only, not
    // decimal-scaled to either mock token's `decimals()`.
    uint256 internal constant _AMM_VIRTUAL_WETH = 100 ether;
    uint256 internal constant _AMM_VIRTUAL_USDC = 200 ether;

    // Real wallet + covered-call numbers, identical to SepoliaDemo.sol.
    uint256 internal constant _MAKER_REAL_WETH = 10 ether;
    uint256 internal constant _NOTIONAL = 6 ether;
    uint256 internal constant _STRIKE = 4_400e6; // USDC (6dp) per 1e18 WETH
    uint256 internal constant _PREMIUM = 300e6; // USDC (6dp)

    event Deployed(address weth, address usdc, address guard, address callApp, address taker, address router);
    event Step(string what, uint256 makerWeth, uint256 makerUsdc, uint256 reservedWeth, uint256 headroomWeth);

    constructor(address router, address aqua) {
        AQUA = IAqua(aqua);
        ROUTER = SwapVM(payable(router));

        // --- deploy mock tokens (WETH 18dp, USDC 6dp, matching mainnet) ---
        WETH = new MockERC20("Mock Wrapped Ether", "mWETH", 18);
        USDC = new MockERC20("Mock USD Coin", "mUSDC", 6);

        // --- deploy our stack against the REAL Aqua ---
        GUARD = new SolvencyGuard(IAqua(aqua));
        CALL = new CoveredCallApp(IAqua(aqua), ISolvencyGuard(address(GUARD)));
        TAKER = new MockTaker(Aqua(aqua), ROUTER, address(this));
        BUYER = new DemoBuyer();

        // --- fund: this contract is the maker; taker & buyer need USDC ---
        WETH.mint(address(this), _MAKER_REAL_WETH);
        USDC.mint(address(TAKER), 10_000 ether); // generous: swap fills never fail on taker balance
        USDC.mint(address(BUYER), 100_000e6); // for premium + strike

        // --- maker approves Aqua to move its tokens during pull/push ---
        WETH.approve(aqua, type(uint256).max);
        USDC.approve(aqua, type(uint256).max);
        // buyer approves the call app for premium + strike payments
        BUYER.approveMax(IERC20(address(USDC)), address(CALL));

        // --- Leg 1: ship the covered call's collateral (virtual registration
        //     only - no real tokens move) ---
        callStrat = CoveredCallApp.Strategy({
            maker: address(this),
            collateral: address(WETH),
            strikeAsset: address(USDC),
            notional: _NOTIONAL,
            strike: _STRIKE,
            premium: _PREMIUM,
            expiry: uint40(block.timestamp + 7 days),
            salt: bytes32(uint256(1))
        });

        address[] memory callTokens = new address[](2);
        callTokens[0] = address(WETH);
        callTokens[1] = address(USDC);
        uint256[] memory callAmounts = new uint256[](2);
        callAmounts[0] = _NOTIONAL;
        callAmounts[1] = 0;
        AQUA.ship(address(CALL), abi.encode(callStrat), callTokens, callAmounts);

        // --- Leg 2: build + ship the SwapVM AMM order (XYC AMM + our
        //     SolvencyGuard opcode, sharing the SAME maker/Aqua balance) ---
        (address t0, address t1) = address(WETH) < address(USDC)
            ? (address(WETH), address(USDC))
            : (address(USDC), address(WETH));

        // isAToB=true routes (tokenIn,tokenOut)=(t0,t1); isAToB=false routes
        // (tokenOut,tokenIn)=(t0,t1) [see SwapVM.swap/quote]. We always want
        // the swap steps below to pull WETH OUT, so pick whichever setting
        // makes tokenOut == WETH, regardless of which slot WETH sorted into.
        IS_A_TO_B_FOR_WETH_OUT = (t1 == address(WETH));

        bytes memory ammProgram = bytes.concat(
            ProgramBuilder.build(Program.wrap(0), Opcode.XYCSwap),
            ProgramBuilder.build(Program.wrap(0), Opcode.Salt, abi.encodePacked(_SALT)),
            ProgramBuilder.build(Program.wrap(0), Opcode.SolvencyGuard, abi.encodePacked(address(GUARD)))
        );

        ammOrder = MakerTraitsLib.build(
            MakerTraitsLib.Args({
                maker: address(this),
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
        ammAmounts[0] = (t0 == address(WETH)) ? _AMM_VIRTUAL_WETH : _AMM_VIRTUAL_USDC;
        ammAmounts[1] = (t0 == address(WETH)) ? _AMM_VIRTUAL_USDC : _AMM_VIRTUAL_WETH;

        bytes32 shippedHash = AQUA.ship(address(ROUTER), abi.encode(ammOrder), ammTokens, ammAmounts);
        ammOrderHash = ROUTER.hash(ammOrder);
        require(shippedHash == ammOrderHash, "order/strategy hash mismatch");

        emit Deployed(address(WETH), address(USDC), address(GUARD), address(CALL), address(TAKER), address(ROUTER));
        _emit("shipped both legs (106 virtual WETH vs 10 real)");
    }

    /// Step 1: buyer purchases the call - premium in, 6 WETH reserved.
    function sellCall() external {
        BUYER.buy(CALL, callStrat);
        _emit("call sold: premium in, 6 WETH reserved");
    }

    /// Step 2: SwapVM AMM swap WITHIN headroom - pulls exactly 4 WETH to the
    ///         reservation boundary via the MockTaker. Succeeds: our opcode
    ///         reads `guard.headroom(maker, WETH)` == 4 at this point and
    ///         `amountOut == 4 ether <= 4 ether` passes.
    function ammSwapInHeadroom() external {
        TAKER.swap(ammOrder, 4 ether, abi.encodePacked(_takerData()));
        _emit("AMM pulled 4 WETH; headroom now 0");
    }

    /// Step 3: the over-pull. Headroom is now 0, so pulling even 1 more wei
    ///         of WETH breaches the covered call's reservation. This MUST
    ///         revert with `SolvencyGuardInstruction.InsufficientHeadroom` -
    ///         that is the guarantee this whole demo exists to prove. Not
    ///         caught here: the caller (fork test / controller broadcast) is
    ///         meant to observe the genuine revert.
    function tryOverPull() external {
        TAKER.swap(ammOrder, 1 ether, abi.encodePacked(_takerData()));
    }

    /// Step 4: buyer exercises all 6 WETH - honored in full at the strike.
    ///         The AMM leg never touched the reserved collateral.
    function exercise() external {
        BUYER.exercise(CALL, callStrat, _NOTIONAL);
        _emit("exercised 6 WETH: option honored, reservation released");
    }

    /// @dev Reimplementation of `AquaSwapVMTest.takerData(taker, isExactIn,
    ///      zeroForOne)`, fixed to this demo's taker/direction: exact-out
    ///      swaps (`amount` param IS the requested WETH amountOut), routed so
    ///      tokenOut is always WETH regardless of which token sorted first.
    function _takerData() internal view returns (bytes memory) {
        return TakerTraitsLib.build(
            TakerTraitsLib.Args({
                taker: address(TAKER),
                isExactIn: false,
                isAToB: IS_A_TO_B_FOR_WETH_OUT,
                shouldUnwrapWeth: false,
                isStrictThresholdAmount: false,
                isFirstTransferFromTaker: false,
                useTransferFromAndAquaPush: false,
                threshold: "",
                to: address(0),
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

    function _emit(string memory what) private {
        uint256 r = GUARD.totalReserved(address(this), address(WETH));
        emit Step(
            what,
            WETH.balanceOf(address(this)),
            USDC.balanceOf(address(this)),
            r,
            GUARD.headroom(address(this), address(WETH))
        );
    }
}
