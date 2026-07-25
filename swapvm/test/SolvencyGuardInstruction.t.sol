// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Test} from "forge-std/Test.sol";
import {Context} from "swap-vm/libs/VM.sol";
import {SolvencyGuardInstruction} from "../src/SolvencyGuardInstruction.sol";

contract MockGuard {
    uint256 public h;
    function setHeadroom(uint256 v) external { h = v; }
    function headroom(address, address) external view returns (uint256) { return h; }
}

// NOTE: swap-vm's `Context` struct embeds `VM`, which itself has an internal
// `function(Context memory, uint256, bytes calldata) internal dispatch` field.
// Solidity forbids structs containing internal function-type members from
// crossing an external/public function boundary ("Internal type is not
// allowed for public or external functions"). Since `_solvencyGuard`'s `args`
// must stay `bytes calldata` (matching production: SwapVM's dispatcher calls
// instructions with a calldata slice of the program bytecode), the harness's
// external entrypoint takes scalar fields instead of a `Context memory`
// parameter and builds `Context` internally before delegating to
// `_solvencyGuard`. This is the only change from a literal `Context`-typed
// harness signature; `_solvencyGuard` itself is untouched.
contract Harness is SolvencyGuardInstruction {
    function run(address maker, address tokenOut, uint256 amountOut, bytes calldata args) external view {
        Context memory ctx;
        ctx.query.maker = maker;
        ctx.query.tokenOut = tokenOut;
        ctx.swap.amountOut = amountOut;
        _solvencyGuard(ctx, args);
    }
}

contract SolvencyGuardInstructionTest is Test {
    Harness harness;
    MockGuard guard;

    function setUp() public {
        harness = new Harness();
        guard = new MockGuard();
    }

    function test_passesWhenAmountOutWithinHeadroom() public {
        guard.setHeadroom(4 ether);
        harness.run(address(1), address(2), 4 ether, abi.encodePacked(address(guard)));
    }

    function test_revertsWhenAmountOutExceedsHeadroom() public {
        guard.setHeadroom(4 ether);
        vm.expectRevert(SolvencyGuardInstruction.InsufficientHeadroom.selector);
        harness.run(address(1), address(2), 4 ether + 1, abi.encodePacked(address(guard)));
    }

    function test_readsGuardAddressFromArgs() public {
        MockGuard other = new MockGuard();
        other.setHeadroom(0);
        vm.expectRevert(SolvencyGuardInstruction.InsufficientHeadroom.selector);
        harness.run(address(1), address(2), 1, abi.encodePacked(address(other)));
    }
}
