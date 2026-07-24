// SPDX-License-Identifier: LicenseRef-Degensoft-Aqua-Source-1.1
pragma solidity 0.8.30;

/// @custom:license-url https://github.com/1inch/aqua/blob/main/LICENSES/Aqua-Source-1.1.txt
/// @custom:copyright © 2025 Degensoft Ltd
/// @dev Behavioural reimplementation of 1inch/aqua@main src/AquaApp.sol, using
///      OpenZeppelin TransientSlot instead of @1inch/solidity-utils TransientLock
///      so this repo needs no 1inch dependency.

import {TransientSlot} from "@openzeppelin/contracts/utils/TransientSlot.sol";
import {IAqua} from "./IAqua.sol";

abstract contract AquaAppBase {
    using TransientSlot for bytes32;
    using TransientSlot for TransientSlot.BooleanSlot;

    error MissingTakerAquaPush(address token, uint256 newBalance, uint256 expectedBalance);
    error MissingNonReentrantModifier();
    error ReentrantStrategyCall();

    IAqua public immutable AQUA;

    bytes32 private constant _LOCK_NAMESPACE =
        keccak256("aqua-ryukendo.AquaAppBase.reentrancyLock");

    constructor(IAqua aqua) {
        AQUA = aqua;
    }

    modifier nonReentrantStrategy(address maker, bytes32 strategyHash) {
        TransientSlot.BooleanSlot slot = _lockSlot(maker, strategyHash).asBoolean();
        require(!slot.tload(), ReentrantStrategyCall());
        slot.tstore(true);
        _;
        slot.tstore(false);
    }

    function _lockSlot(address maker, bytes32 strategyHash) private pure returns (bytes32) {
        return keccak256(abi.encode(_LOCK_NAMESPACE, maker, strategyHash));
    }

    function _isLocked(address maker, bytes32 strategyHash) internal view returns (bool) {
        return _lockSlot(maker, strategyHash).asBoolean().tload();
    }

    /// @dev Verifies the taker pushed enough tokenIn. Must run inside the lock,
    ///      otherwise a nested swap could satisfy the check with someone else's push.
    function _safeCheckAquaPush(
        address maker,
        bytes32 strategyHash,
        address token,
        uint256 expectedBalance
    ) internal view {
        require(_isLocked(maker, strategyHash), MissingNonReentrantModifier());
        (uint256 newBalance,) = AQUA.rawBalances(maker, address(this), strategyHash, token);
        require(newBalance >= expectedBalance, MissingTakerAquaPush(token, newBalance, expectedBalance));
    }
}
