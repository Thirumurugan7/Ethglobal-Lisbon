// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Context} from "swap-vm/libs/VM.sol";
import {Opcode} from "swap-vm/libs/OpcodeList.sol";
import {Simulator} from "@1inch/solidity-utils/contracts/mixins/Simulator.sol";
import {SwapVM} from "swap-vm/SwapVM.sol";
import {AquaOpcodes} from "swap-vm/opcodes/AquaOpcodes.sol";
import {SolvencyGuardInstruction} from "./SolvencyGuardInstruction.sol";

/// @title GuardedAquaSwapVMRouter
/// @notice AquaSwapVMRouter extended with the SolvencyGuard instruction, so a
///         maker's AMM program cannot drain collateral reserved by another
///         Aqua app (our CoveredCallApp). A modified-SwapVM redeploy.
contract GuardedAquaSwapVMRouter is Simulator, SwapVM, AquaOpcodes, SolvencyGuardInstruction {
    constructor(address aqua, address weth, address owner, string memory name, string memory version)
        SwapVM(aqua, weth, owner, name, version)
        AquaOpcodes(aqua)
    {}

    function _dispatch(Context memory ctx, uint256 opcode, bytes calldata args) internal override {
        if (opcode == uint256(Opcode.SolvencyGuard)) {
            _solvencyGuard(ctx, args);
        } else {
            _runOpcode(ctx, opcode, args);
        }
    }
}
