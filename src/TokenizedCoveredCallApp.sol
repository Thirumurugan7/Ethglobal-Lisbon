// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {IAqua} from "./vendor/IAqua.sol";
import {AquaAppBase} from "./vendor/AquaAppBase.sol";
import {ISolvencyGuard} from "./interfaces/ISolvencyGuard.sol";
import {OptionToken} from "./OptionToken.sol";

/// @title TokenizedCoveredCallApp
/// @notice A covered call whose position is a fungible per-series OptionToken.
///         Any token holder can exercise. Invariant: the SolvencyGuard
///         reservation for a series equals that series' outstanding OptionToken
///         supply. No taker callback / reentrancy lock needed — like
///         CoveredCallApp, payment is collected before collateral is delivered.
contract TokenizedCoveredCallApp is AquaAppBase {
    using SafeERC20 for IERC20;
    using Math for uint256;

    error AlreadyIssued();
    error AlreadySettled();
    error Expired();
    error NotYetExpired();
    error ZeroAmount();
    error NotIssued();
    error ExceedsOutstanding(uint256 requested, uint256 outstanding);
    error InsufficientShippedCollateral(uint256 shipped, uint256 notional);

    event Issued(bytes32 indexed strategyHash, address indexed buyer, address optionToken, uint256 notional, uint256 premium);
    event Exercised(bytes32 indexed strategyHash, address indexed holder, uint256 amount, uint256 amountIn);
    event Settled(bytes32 indexed strategyHash, uint256 released);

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

    uint256 private constant _ONE = 1e18;

    ISolvencyGuard public immutable GUARD;
    mapping(bytes32 strategyHash => address optionToken) public optionTokenOf;
    mapping(bytes32 strategyHash => bool) public settled;

    constructor(IAqua aqua, ISolvencyGuard guard) AquaAppBase(aqua) {
        GUARD = guard;
    }

    function hashStrategy(Strategy calldata s) public pure returns (bytes32) {
        return keccak256(abi.encode(s));
    }

    /// @notice Strike cost for `amount`, rounded UP so dust is never free.
    function quoteExercise(Strategy calldata s, uint256 amount) public pure returns (uint256) {
        return (amount * s.strike).ceilDiv(_ONE);
    }

    /// @notice Buy the whole series once: deploy its OptionToken, reserve the
    ///         collateral, take the premium, and mint `notional` option tokens.
    function buy(Strategy calldata s) external returns (address optionToken) {
        bytes32 h = hashStrategy(s);
        require(block.timestamp < s.expiry, Expired());
        require(s.notional > 0, ZeroAmount());
        require(optionTokenOf[h] == address(0), AlreadyIssued());

        (uint248 shipped,) = AQUA.rawBalances(s.maker, address(this), h, s.collateral);
        require(shipped >= s.notional, InsufficientShippedCollateral(shipped, s.notional));

        optionToken = address(new OptionToken("Aqua Covered Call Option", "aCALL"));
        optionTokenOf[h] = optionToken;

        GUARD.reserve(s.maker, h, s.collateral, s.notional);
        IERC20(s.strikeAsset).safeTransferFrom(msg.sender, s.maker, s.premium);
        OptionToken(optionToken).mint(msg.sender, s.notional);

        emit Issued(h, msg.sender, optionToken, s.notional, s.premium);
    }

    /// @notice Exercise `amount` — permissionless: caller must hold `amount`
    ///         option tokens. Drops the guard claim BEFORE pulling collateral.
    function exercise(Strategy calldata s, uint256 amount) external returns (uint256 amountIn) {
        bytes32 h = hashStrategy(s);
        address optionToken = optionTokenOf[h];
        require(optionToken != address(0), NotIssued());
        require(block.timestamp < s.expiry, Expired());
        require(amount > 0, ZeroAmount());

        amountIn = quoteExercise(s, amount);

        // supply IS the outstanding notional
        uint256 outstanding = IERC20(optionToken).totalSupply();
        require(amount <= outstanding, ExceedsOutstanding(amount, outstanding));
        uint256 remaining = outstanding - amount;

        // 1. give up the collateral claim before taking it
        if (remaining == 0) GUARD.release(s.maker, h, s.collateral);
        else GUARD.decrease(s.maker, h, s.collateral, amount);

        // 2. burn the exercised claim (reverts if caller lacks `amount`)
        OptionToken(optionToken).burn(msg.sender, amount);

        // 3. collect the strike, push it to the maker's Aqua balance
        IERC20(s.strikeAsset).safeTransferFrom(msg.sender, address(this), amountIn);
        IERC20(s.strikeAsset).forceApprove(address(AQUA), amountIn);
        AQUA.push(s.maker, address(this), h, s.strikeAsset, amountIn);

        // 4. deliver the collateral
        AQUA.pull(s.maker, h, s.collateral, amount, msg.sender);

        emit Exercised(h, msg.sender, amount, amountIn);
    }

    /// @notice After expiry, release whatever reservation remains. Unexercised
    ///         option tokens can no longer be exercised (see `exercise` expiry check).
    function expire(Strategy calldata s) external {
        bytes32 h = hashStrategy(s);
        require(optionTokenOf[h] != address(0), NotIssued());
        require(block.timestamp >= s.expiry, NotYetExpired());
        require(!settled[h], AlreadySettled());

        settled[h] = true;

        uint256 released = GUARD.reservationOf(s.maker, s.collateral, address(this), h);
        if (released > 0) GUARD.release(s.maker, h, s.collateral);

        emit Settled(h, released);
    }
}
