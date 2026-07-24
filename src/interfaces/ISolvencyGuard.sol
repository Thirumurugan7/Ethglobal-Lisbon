// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

interface ISolvencyGuard {
    error ExceedsShippedBalance(address maker, address token, uint256 requested, uint256 available);
    error InsufficientHeadroom(address maker, address token, uint256 balance, uint256 reserved);
    error DecreaseExceedsReservation(uint256 requested, uint256 current);
    error ReservationExists(address maker, address token, address app, bytes32 strategyHash);
    error NoReservation(address maker, address token, address app, bytes32 strategyHash);
    error ZeroAmount();

    event Reserved(address indexed maker, address indexed token, address indexed app, bytes32 strategyHash, uint256 amount);
    event Decreased(address indexed maker, address indexed token, address indexed app, bytes32 strategyHash, uint256 amount, uint256 remaining);
    event Released(address indexed maker, address indexed token, address indexed app, bytes32 strategyHash, uint256 amount);

    function totalReserved(address maker, address token) external view returns (uint256);
    function reservationOf(address maker, address token, address app, bytes32 strategyHash) external view returns (uint256);
    function headroom(address maker, address token) external view returns (uint256);

    function reserve(address maker, bytes32 strategyHash, address token, uint256 amount) external;
    function decrease(address maker, bytes32 strategyHash, address token, uint256 amount) external;
    function release(address maker, bytes32 strategyHash, address token) external;
    function assertSolvent(address maker, address token) external view;
}
