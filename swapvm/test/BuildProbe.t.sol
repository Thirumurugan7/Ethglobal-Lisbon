// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Test} from "forge-std/Test.sol";
import {AquaSwapVMRouter} from "swap-vm/routers/AquaSwapVMRouter.sol";
import {SolvencyGuard} from "ryukendo/SolvencyGuard.sol";
import {IAqua} from "ryukendo/vendor/IAqua.sol";

/// @dev Proves vendored swap-vm AND our own contracts compile together in this
///      sub-project, resolving through the mixed npm + ../src remappings.
contract BuildProbeTest is Test {
    function test_bothCompileAndDeploy() public {
        SolvencyGuard guard = new SolvencyGuard(IAqua(address(1)));
        AquaSwapVMRouter router =
            new AquaSwapVMRouter(address(1), address(0), address(this), "SwapVM", "1.0.0");
        assertTrue(address(guard) != address(0));
        assertTrue(address(router) != address(0));
    }
}
