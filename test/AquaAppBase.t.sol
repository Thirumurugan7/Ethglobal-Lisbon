// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Test} from "forge-std/Test.sol";
import {IAqua} from "../src/vendor/IAqua.sol";
import {AquaAppBase} from "../src/vendor/AquaAppBase.sol";

contract LockProbe is AquaAppBase {
    constructor() AquaAppBase(IAqua(address(0))) {}

    function lockedInside(address maker, bytes32 h)
        external
        nonReentrantStrategy(maker, h)
        returns (bool)
    {
        return _isLocked(maker, h);
    }

    function reenter(address maker, bytes32 h) external nonReentrantStrategy(maker, h) {
        this.reenter(maker, h);
    }

    function probeOther(address maker, bytes32 a, bytes32 b)
        external
        nonReentrantStrategy(maker, a)
        returns (bool)
    {
        return _isLocked(maker, b);
    }

    function isLocked(address maker, bytes32 h) external view returns (bool) {
        return _isLocked(maker, h);
    }
}

contract AquaAppBaseTest is Test {
    LockProbe probe;

    function setUp() public {
        probe = new LockProbe();
    }

    function test_lockIsHeldInsideAndClearedAfter() public {
        bytes32 h = keccak256("s");
        assertTrue(probe.lockedInside(address(1), h));
        assertFalse(probe.isLocked(address(1), h), "lock must clear on exit");
    }

    function test_reentrancyReverts() public {
        vm.expectRevert(AquaAppBase.ReentrantStrategyCall.selector);
        probe.reenter(address(1), keccak256("s"));
    }

    function test_locksAreIndependentPerStrategy() public {
        assertFalse(probe.probeOther(address(1), keccak256("a"), keccak256("b")));
    }
}
