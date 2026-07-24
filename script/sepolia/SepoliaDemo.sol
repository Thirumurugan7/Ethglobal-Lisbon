// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IAqua} from "../../src/vendor/IAqua.sol";
import {ISolvencyGuard} from "../../src/interfaces/ISolvencyGuard.sol";
import {SolvencyGuard} from "../../src/SolvencyGuard.sol";
import {CoveredCallApp} from "../../src/CoveredCallApp.sol";
import {GuardedXYCApp} from "../../src/GuardedXYCApp.sol";
import {TakerHarness} from "../../test/harness/TakerHarness.sol";
import {MockERC20} from "./MockERC20.sol";

/// @notice A distinct buyer/holder address so option movements are real
///         transfers (not self-transfers). Deployed and funded by the demo.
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

/// @notice On-chain orchestrator for the Sepolia demo. Deploys the full stack
///         (against the REAL Aqua at construction time), then exposes one
///         function per narrative step so each becomes a distinct, labeled
///         Sepolia transaction with its own hash.
///
///         This contract itself is the "maker" and the "buyer/holder" — roles
///         are collapsed onto one address purely to keep the demo to a single
///         funded key. Every step is still a genuine Aqua interaction on a
///         public chain. Tokens are mocks (real WETH/USDC don't exist on
///         Sepolia); the logic is identical for any ERC20.
contract SepoliaDemo {
    IAqua public immutable AQUA;
    MockERC20 public immutable WETH;
    MockERC20 public immutable USDC;
    SolvencyGuard public immutable GUARD;
    CoveredCallApp public immutable CALL;
    GuardedXYCApp public immutable XYC;
    TakerHarness public immutable TAKER;
    DemoBuyer public immutable BUYER;

    CoveredCallApp.Strategy public callStrat;
    GuardedXYCApp.Strategy public xycStrat;

    event Deployed(
        address weth, address usdc, address guard, address callApp, address xycApp, address taker
    );
    event Step(string what, uint256 makerWeth, uint256 makerUsdc, uint256 reservedWeth, uint256 headroomWeth);

    constructor(IAqua aqua) {
        AQUA = aqua;

        // --- deploy mock tokens (WETH 18dp, USDC 6dp, matching mainnet) ---
        WETH = new MockERC20("Mock Wrapped Ether", "mWETH", 18);
        USDC = new MockERC20("Mock USD Coin", "mUSDC", 6);

        // --- deploy our stack against the REAL Aqua ---
        GUARD = new SolvencyGuard(aqua);
        CALL = new CoveredCallApp(aqua, ISolvencyGuard(address(GUARD)));
        XYC = new GuardedXYCApp(aqua, ISolvencyGuard(address(GUARD)));
        TAKER = new TakerHarness(aqua);
        BUYER = new DemoBuyer();

        // --- fund: this contract is the maker; taker & buyer need USDC ---
        WETH.mint(address(this), 10 ether);
        USDC.mint(address(this), 200_000e6);
        USDC.mint(address(TAKER), 200_000e6);
        USDC.mint(address(BUYER), 100_000e6); // for premium + strike

        // --- maker approves Aqua to move its tokens during pull/push ---
        WETH.approve(address(aqua), type(uint256).max);
        USDC.approve(address(aqua), type(uint256).max);
        // buyer approves the call app for premium + strike payments
        BUYER.approveMax(IERC20(address(USDC)), address(CALL));

        // --- define both strategies sharing this maker's 10 WETH ---
        callStrat = CoveredCallApp.Strategy({
            maker: address(this),
            collateral: address(WETH),
            strikeAsset: address(USDC),
            notional: 6 ether,
            strike: 4_400e6,
            premium: 300e6,
            expiry: uint40(block.timestamp + 7 days),
            salt: bytes32(uint256(1))
        });
        xycStrat = GuardedXYCApp.Strategy({
            maker: address(this),
            token0: address(WETH),
            token1: address(USDC),
            feeBps: 30,
            salt: bytes32(uint256(1))
        });

        // --- ship BOTH legs from the one balance (no tokens move) ---
        address[] memory ct = new address[](2);
        ct[0] = address(WETH);
        ct[1] = address(USDC);
        uint256[] memory ca = new uint256[](2);
        ca[0] = 6 ether;
        ca[1] = 0;
        AQUA.ship(address(CALL), abi.encode(callStrat), ct, ca);

        uint256[] memory xa = new uint256[](2);
        xa[0] = 10 ether;
        xa[1] = 40_000e6;
        AQUA.ship(address(XYC), abi.encode(xycStrat), ct, xa);

        emit Deployed(address(WETH), address(USDC), address(GUARD), address(CALL), address(XYC), address(TAKER));
        _emit("shipped both legs (16 virtual WETH vs 10 real)");
    }

    /// Step 1: buyer purchases the call — premium in, 6 WETH reserved.
    function sellCall() external {
        BUYER.buy(CALL, callStrat);
        _emit("call sold: premium in, 6 WETH reserved");
    }

    /// Step 2: AMM trades within headroom — pulls exactly 4 WETH to the boundary.
    function ammTradeToBoundary() external {
        TAKER.swapOut(XYC, xycStrat, false, 4 ether, type(uint256).max);
        _emit("AMM pulled 4 WETH; headroom now 0");
    }

    /// Step 3: the over-pull. Pulling 1 more WETH would breach the reservation.
    ///         This MUST revert (InsufficientHeadroom) — that is the guarantee.
    function tryOverPull() external {
        TAKER.swapOut(XYC, xycStrat, false, 1 ether, type(uint256).max);
    }

    /// Step 4: buyer exercises all 6 WETH — honored in full at the strike.
    function exercise() external {
        BUYER.exercise(CALL, callStrat, 6 ether);
        _emit("exercised 6 WETH: option honored, reservation released");
    }

    function _emit(string memory what) private {
        (uint256 r) = GUARD.totalReserved(address(this), address(WETH));
        emit Step(what, WETH.balanceOf(address(this)), USDC.balanceOf(address(this)), r, GUARD.headroom(address(this), address(WETH)));
    }
}
