// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Test} from "forge-std/Test.sol";
import {Opcode} from "swap-vm/libs/OpcodeList.sol";
import {GuardedAquaSwapVMRouter} from "../src/GuardedAquaSwapVMRouter.sol";

// NOTE: the brief's reference test imports `ProgramBuilder` from
// swap-vm-testutils, but that vendored file has a pre-existing broken
// relative import (`../../src/libs/VM.sol` resolves to a nonexistent
// `vendor/src/...` path; it should be `vendor/swap-vm-src/...`). It is
// unused by this test's assertions, so it is dropped here rather than
// patching vendored code out of scope for this task.
contract GuardedRouterDispatchTest is Test {
    function test_solvencyGuardEnumIsIndex0x21() public pure {
        assertEq(uint256(Opcode.SolvencyGuard), 0x21);
    }

    function test_routerDeploys() public {
        GuardedAquaSwapVMRouter r =
            new GuardedAquaSwapVMRouter(address(1), address(0), address(this), "SwapVM", "1.0.0");
        assertTrue(address(r) != address(0));
    }
}
