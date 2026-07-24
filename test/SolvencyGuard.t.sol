// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {ForkBase} from "./ForkBase.sol";
import {ISolvencyGuard} from "../src/interfaces/ISolvencyGuard.sol";
import {SolvencyGuard} from "../src/SolvencyGuard.sol";

/// @dev Stands in for an app: ships on the maker's behalf then reserves as itself.
contract FakeApp {
    SolvencyGuard public guard;

    constructor(SolvencyGuard g) {
        guard = g;
    }

    function reserve(address maker, bytes32 h, address token, uint256 amount) external {
        guard.reserve(maker, h, token, amount);
    }

    function decrease(address maker, bytes32 h, address token, uint256 amount) external {
        guard.decrease(maker, h, token, amount);
    }

    function release(address maker, bytes32 h, address token) external {
        guard.release(maker, h, token);
    }
}

contract SolvencyGuardTest is ForkBase {
    SolvencyGuard guard;
    FakeApp app;
    bytes32 h;

    function setUp() public {
        _forkAndFund();
        guard = new SolvencyGuard(AQUA);
        app = new FakeApp(guard);

        bytes memory strategy = abi.encode(uint256(42), maker);
        h = keccak256(strategy);

        vm.prank(maker);
        AQUA.ship(address(app), strategy, _tokens(address(WETH), address(USDC)), _amounts(6 ether, 0));
    }

    function test_reserveUpToShippedBalance() public {
        app.reserve(maker, h, address(WETH), 6 ether);
        assertEq(guard.totalReserved(maker, address(WETH)), 6 ether);
        assertEq(guard.reservationOf(maker, address(WETH), address(app), h), 6 ether);
    }

    function test_reserveAboveShippedReverts() public {
        vm.expectRevert(
            abi.encodeWithSelector(
                ISolvencyGuard.ExceedsShippedBalance.selector, maker, address(WETH), 7 ether, 6 ether
            )
        );
        app.reserve(maker, h, address(WETH), 7 ether);
    }

    function test_reserveByUnshippedAppReverts() public {
        FakeApp rogue = new FakeApp(guard);
        vm.expectRevert(
            abi.encodeWithSelector(
                ISolvencyGuard.ExceedsShippedBalance.selector, maker, address(WETH), 1, 0
            )
        );
        rogue.reserve(maker, h, address(WETH), 1);
    }

    function test_headroomIsBalanceMinusReserved() public {
        assertEq(guard.headroom(maker, address(WETH)), 10 ether);
        app.reserve(maker, h, address(WETH), 6 ether);
        assertEq(guard.headroom(maker, address(WETH)), 4 ether);
    }

    function test_headroomFloorsAtZeroWhenUnderwater() public {
        app.reserve(maker, h, address(WETH), 6 ether);
        vm.prank(maker);
        WETH.transfer(address(0xdead), 8 ether);
        assertEq(guard.headroom(maker, address(WETH)), 0, "must floor, not underflow");
    }

    function test_assertSolventRevertsWhenUnderwater() public {
        app.reserve(maker, h, address(WETH), 6 ether);
        vm.prank(maker);
        WETH.transfer(address(0xdead), 8 ether);

        vm.expectRevert(
            abi.encodeWithSelector(
                ISolvencyGuard.InsufficientHeadroom.selector, maker, address(WETH), 2 ether, 6 ether
            )
        );
        guard.assertSolvent(maker, address(WETH));
    }

    function test_decreaseReducesTotal() public {
        app.reserve(maker, h, address(WETH), 6 ether);
        app.decrease(maker, h, address(WETH), 2 ether);
        assertEq(guard.totalReserved(maker, address(WETH)), 4 ether);
        assertEq(guard.reservationOf(maker, address(WETH), address(app), h), 4 ether);
    }

    function test_releaseZeroesReservation() public {
        app.reserve(maker, h, address(WETH), 6 ether);
        app.release(maker, h, address(WETH));
        assertEq(guard.totalReserved(maker, address(WETH)), 0);
        assertEq(guard.reservationOf(maker, address(WETH), address(app), h), 0);
    }

    function test_onlyCreatingAppCanRelease() public {
        app.reserve(maker, h, address(WETH), 6 ether);
        FakeApp other = new FakeApp(guard);
        vm.expectRevert(
            abi.encodeWithSelector(
                ISolvencyGuard.NoReservation.selector, maker, address(WETH), address(other), h
            )
        );
        other.release(maker, h, address(WETH));
    }

    function test_doubleReserveReverts() public {
        app.reserve(maker, h, address(WETH), 3 ether);
        vm.expectRevert(
            abi.encodeWithSelector(
                ISolvencyGuard.ReservationExists.selector, maker, address(WETH), address(app), h
            )
        );
        app.reserve(maker, h, address(WETH), 1 ether);
    }

    function test_zeroReserveReverts() public {
        vm.expectRevert(ISolvencyGuard.ZeroAmount.selector);
        app.reserve(maker, h, address(WETH), 0);
    }

    // --- Multi-reservation coverage for `_totalReserved` running-sum logic ---
    //
    // Every test above exercises at most one live reservation, so none can
    // distinguish `_totalReserved[maker][token] += amount` from `= amount`.
    // These tests hold two simultaneous reservations against the same
    // (maker, WETH) pair and assert the sum, closing that gap.

    function test_totalReservedSumsAcrossDifferentApps() public {
        FakeApp app2 = new FakeApp(guard);
        bytes memory strategy2 = abi.encode(uint256(43), maker);
        bytes32 h2 = keccak256(strategy2);

        vm.prank(maker);
        AQUA.ship(address(app2), strategy2, _tokens(address(WETH), address(USDC)), _amounts(3 ether, 0));

        app.reserve(maker, h, address(WETH), 6 ether);
        app2.reserve(maker, h2, address(WETH), 3 ether);

        assertEq(guard.totalReserved(maker, address(WETH)), 9 ether);
        assertEq(guard.reservationOf(maker, address(WETH), address(app), h), 6 ether);
        assertEq(guard.reservationOf(maker, address(WETH), address(app2), h2), 3 ether);
    }

    function test_totalReservedSumsAcrossDifferentStrategyHashesSameApp() public {
        bytes memory strategy2 = abi.encode(uint256(44), maker);
        bytes32 h2 = keccak256(strategy2);

        vm.prank(maker);
        AQUA.ship(address(app), strategy2, _tokens(address(WETH), address(USDC)), _amounts(3 ether, 0));

        app.reserve(maker, h, address(WETH), 6 ether);
        app.reserve(maker, h2, address(WETH), 3 ether);

        assertEq(guard.totalReserved(maker, address(WETH)), 9 ether);
        assertEq(guard.reservationOf(maker, address(WETH), address(app), h), 6 ether);
        assertEq(guard.reservationOf(maker, address(WETH), address(app), h2), 3 ether);
    }

    function test_releaseOneOfTwoLeavesOtherIntact() public {
        FakeApp app2 = new FakeApp(guard);
        bytes memory strategy2 = abi.encode(uint256(45), maker);
        bytes32 h2 = keccak256(strategy2);

        vm.prank(maker);
        AQUA.ship(address(app2), strategy2, _tokens(address(WETH), address(USDC)), _amounts(3 ether, 0));

        app.reserve(maker, h, address(WETH), 6 ether);
        app2.reserve(maker, h2, address(WETH), 3 ether);

        app.release(maker, h, address(WETH));

        assertEq(guard.totalReserved(maker, address(WETH)), 3 ether);
        assertEq(guard.reservationOf(maker, address(WETH), address(app), h), 0);
        assertEq(guard.reservationOf(maker, address(WETH), address(app2), h2), 3 ether);
    }

    function test_decreaseOneOfTwoLeavesOtherIntact() public {
        FakeApp app2 = new FakeApp(guard);
        bytes memory strategy2 = abi.encode(uint256(46), maker);
        bytes32 h2 = keccak256(strategy2);

        vm.prank(maker);
        AQUA.ship(address(app2), strategy2, _tokens(address(WETH), address(USDC)), _amounts(3 ether, 0));

        app.reserve(maker, h, address(WETH), 6 ether);
        app2.reserve(maker, h2, address(WETH), 3 ether);

        app.decrease(maker, h, address(WETH), 2 ether);

        assertEq(guard.totalReserved(maker, address(WETH)), 7 ether);
        assertEq(guard.reservationOf(maker, address(WETH), address(app), h), 4 ether);
        assertEq(guard.reservationOf(maker, address(WETH), address(app2), h2), 3 ether);
    }
}
