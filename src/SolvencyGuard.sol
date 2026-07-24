// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IAqua} from "./vendor/IAqua.sol";
import {ISolvencyGuard} from "./interfaces/ISolvencyGuard.sol";

/// @title SolvencyGuard
/// @notice Reserves a maker's wallet collateral so one strategy's obligation
///         cannot be drained by another strategy sharing the same balance.
/// @dev No owner, no allowlist, no upgrade path. `ship()` IS the authorization:
///      an app may only reserve what the maker shipped to that app for that
///      strategy, which is verified against Aqua on every call.
///
///      Scope limit, stated plainly: this guard only binds apps that call it.
///      A maker who also ships to an unguarded app can still be drained.
contract SolvencyGuard is ISolvencyGuard {
    IAqua public immutable AQUA;

    mapping(address maker =>
        mapping(address token =>
            mapping(address app =>
                mapping(bytes32 strategyHash => uint256)))) private _reservations;

    mapping(address maker => mapping(address token => uint256)) private _totalReserved;

    constructor(IAqua aqua) {
        AQUA = aqua;
    }

    function totalReserved(address maker, address token) public view returns (uint256) {
        return _totalReserved[maker][token];
    }

    function reservationOf(address maker, address token, address app, bytes32 strategyHash)
        public view returns (uint256)
    {
        return _reservations[maker][token][app][strategyHash];
    }

    function headroom(address maker, address token) public view returns (uint256) {
        uint256 balance = IERC20(token).balanceOf(maker);
        uint256 reserved = _totalReserved[maker][token];
        return balance > reserved ? balance - reserved : 0;
    }

    function reserve(address maker, bytes32 strategyHash, address token, uint256 amount) external {
        require(amount > 0, ZeroAmount());
        require(
            _reservations[maker][token][msg.sender][strategyHash] == 0,
            ReservationExists(maker, token, msg.sender, strategyHash)
        );

        (uint248 shipped,) = AQUA.rawBalances(maker, msg.sender, strategyHash, token);
        require(amount <= shipped, ExceedsShippedBalance(maker, token, amount, shipped));

        _reservations[maker][token][msg.sender][strategyHash] = amount;
        _totalReserved[maker][token] += amount;

        uint256 bal = IERC20(token).balanceOf(maker);
        require(bal >= _totalReserved[maker][token], InsufficientHeadroom(maker, token, bal, _totalReserved[maker][token]));

        emit Reserved(maker, token, msg.sender, strategyHash, amount);
    }

    function decrease(address maker, bytes32 strategyHash, address token, uint256 amount) external {
        uint256 current = _reservations[maker][token][msg.sender][strategyHash];
        require(current > 0, NoReservation(maker, token, msg.sender, strategyHash));
        require(amount <= current, DecreaseExceedsReservation(amount, current));

        uint256 remaining = current - amount;
        _reservations[maker][token][msg.sender][strategyHash] = remaining;
        _totalReserved[maker][token] -= amount;

        emit Decreased(maker, token, msg.sender, strategyHash, amount, remaining);
    }

    function release(address maker, bytes32 strategyHash, address token) external {
        uint256 current = _reservations[maker][token][msg.sender][strategyHash];
        require(current > 0, NoReservation(maker, token, msg.sender, strategyHash));

        delete _reservations[maker][token][msg.sender][strategyHash];
        _totalReserved[maker][token] -= current;

        emit Released(maker, token, msg.sender, strategyHash, current);
    }

    function assertSolvent(address maker, address token) external view {
        uint256 balance = IERC20(token).balanceOf(maker);
        uint256 reserved = _totalReserved[maker][token];
        require(balance >= reserved, InsufficientHeadroom(maker, token, balance, reserved));
    }
}
