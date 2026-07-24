// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {IAqua} from "./vendor/IAqua.sol";
import {AquaAppBase} from "./vendor/AquaAppBase.sol";
import {ISolvencyGuard} from "./interfaces/ISolvencyGuard.sol";

/// @title CoveredCallApp
/// @notice A covered call written against collateral that stays in the maker's
///         wallet and may simultaneously back other Aqua strategies.
/// @dev No taker callback and no reentrancy lock are needed: unlike the AMM leg,
///      this app collects payment BEFORE delivering collateral, so there is no
///      window in which the maker is exposed.
contract CoveredCallApp is AquaAppBase {
    using SafeERC20 for IERC20;
    using Math for uint256;

    error AlreadySold();
    error AlreadySettled();
    error NotHolder();
    error NotSold();
    error Expired();
    error NotYetExpired();
    error ZeroAmount();
    error ExceedsOutstanding(uint256 requested, uint256 outstanding);
    error InsufficientShippedCollateral(uint256 shipped, uint256 notional);

    event Sold(bytes32 indexed strategyHash, address indexed holder, uint256 notional, uint256 premium);
    event Exercised(bytes32 indexed strategyHash, address indexed holder, uint256 collateralOut, uint256 amountIn);
    event Settled(bytes32 indexed strategyHash, uint256 releasedCollateral);

    struct Strategy {
        address maker;
        address collateral;
        address strikeAsset;
        uint256 notional;
        uint256 strike;      // strikeAsset units per 1e18 collateral units
        uint256 premium;     // strikeAsset units, total, for the full notional
        uint40 expiry;
        bytes32 salt;
    }

    struct CallState {
        address holder;
        uint256 outstanding;
        bool settled;
    }

    uint256 private constant _ONE = 1e18;

    ISolvencyGuard public immutable GUARD;

    mapping(bytes32 strategyHash => CallState) public calls;

    constructor(IAqua aqua, ISolvencyGuard guard) AquaAppBase(aqua) {
        GUARD = guard;
    }

    function hashStrategy(Strategy calldata strategy) public pure returns (bytes32) {
        return keccak256(abi.encode(strategy));
    }

    /// @notice Strike cost for `collateralOut`, rounded UP so dust is never free.
    function quoteExercise(Strategy calldata strategy, uint256 collateralOut)
        public pure returns (uint256 amountIn)
    {
        amountIn = (collateralOut * strategy.strike).ceilDiv(_ONE);
    }

    /// @notice Buy the call. Pays `premium` to the maker and reserves the
    ///         collateral so no other guard-aware strategy can spend it.
    function buy(Strategy calldata strategy) external {
        bytes32 strategyHash = keccak256(abi.encode(strategy));
        require(block.timestamp < strategy.expiry, Expired());
        require(strategy.notional > 0, ZeroAmount());

        CallState storage state = calls[strategyHash];
        require(state.holder == address(0), AlreadySold());

        (uint248 shipped,) = AQUA.rawBalances(strategy.maker, address(this), strategyHash, strategy.collateral);
        require(shipped >= strategy.notional, InsufficientShippedCollateral(shipped, strategy.notional));

        state.holder = msg.sender;
        state.outstanding = strategy.notional;

        GUARD.reserve(strategy.maker, strategyHash, strategy.collateral, strategy.notional);

        IERC20(strategy.strikeAsset).safeTransferFrom(msg.sender, strategy.maker, strategy.premium);

        emit Sold(strategyHash, msg.sender, strategy.notional, strategy.premium);
    }

    /// @notice Exercise all or part of the call at the strike price.
    /// @dev Ordering is load-bearing. The reservation is decremented BEFORE the
    ///      pull, so the wallet balance and totalReserved fall together and the
    ///      solvency invariant holds at every intermediate point.
    function exercise(Strategy calldata strategy, uint256 collateralOut)
        external returns (uint256 amountIn)
    {
        bytes32 strategyHash = keccak256(abi.encode(strategy));
        CallState storage state = calls[strategyHash];

        require(msg.sender == state.holder, NotHolder());
        require(block.timestamp < strategy.expiry, Expired());
        require(collateralOut > 0, ZeroAmount());
        require(collateralOut <= state.outstanding, ExceedsOutstanding(collateralOut, state.outstanding));

        amountIn = (collateralOut * strategy.strike).ceilDiv(_ONE);

        uint256 remaining = state.outstanding - collateralOut;
        state.outstanding = remaining;

        // 1. Give up the claim on the collateral before taking it.
        if (remaining == 0) {
            state.settled = true;
            GUARD.release(strategy.maker, strategyHash, strategy.collateral);
        } else {
            GUARD.decrease(strategy.maker, strategyHash, strategy.collateral, collateralOut);
        }

        // 2. Collect payment. Aqua.push transfers from msg.sender, so this app
        //    must hold the tokens and push them itself.
        IERC20(strategy.strikeAsset).safeTransferFrom(msg.sender, address(this), amountIn);
        IERC20(strategy.strikeAsset).forceApprove(address(AQUA), amountIn);
        AQUA.push(strategy.maker, address(this), strategyHash, strategy.strikeAsset, amountIn);

        // 3. Deliver.
        AQUA.pull(strategy.maker, strategyHash, strategy.collateral, collateralOut, msg.sender);

        emit Exercised(strategyHash, msg.sender, collateralOut, amountIn);
    }

    /// @notice Release the reservation once the call has expired unexercised.
    ///         Permissionless: anyone may clean up, the outcome is fixed.
    function expire(Strategy calldata strategy) external {
        bytes32 strategyHash = keccak256(abi.encode(strategy));
        CallState storage state = calls[strategyHash];

        require(block.timestamp >= strategy.expiry, NotYetExpired());
        require(state.holder != address(0), NotSold());
        require(!state.settled, AlreadySettled());

        uint256 released = state.outstanding;
        state.outstanding = 0;
        state.settled = true;

        GUARD.release(strategy.maker, strategyHash, strategy.collateral);

        emit Settled(strategyHash, released);
    }
}
