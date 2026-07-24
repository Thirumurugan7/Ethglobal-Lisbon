// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Test, console2} from "forge-std/Test.sol";
import {IAqua} from "../src/vendor/IAqua.sol";

contract Phase0SanityTest is Test {
    // NOTE: the brief's literals had invalid EIP-55 checksums (same underlying
    // address, wrong letter casing). solc rejects mis-checksummed literals, so
    // these are re-cased to the correct checksum for the identical address.
    address constant CANDIDATE_README = 0x499943E74FB0cE105688beeE8Ef2ABec5D936d31;
    address constant CANDIDATE_SDK    = 0x1111113CCf1426A8E30e2bfF5E005d929bF6a90a;

    function setUp() public {
        vm.createSelectFork(vm.rpcUrl("mainnet"));
    }

    function test_resolveAquaAddress() public view {
        address resolved = address(0);

        address[2] memory candidates = [CANDIDATE_README, CANDIDATE_SDK];
        for (uint256 i = 0; i < candidates.length; i++) {
            address c = candidates[i];
            if (c.code.length == 0) {
                console2.log("no code at", c);
                continue;
            }
            console2.log("codesize at", c);
            console2.log("  bytes", c.code.length);
            console2.logBytes32(c.codehash);
            try IAqua(c).rawBalances(address(1), address(2), bytes32(0), address(3))
                returns (uint248, uint8)
            {
                console2.log("RESPONDS to rawBalances:", c);
                resolved = c;
            } catch {
                console2.log("has code but rejects rawBalances:", c);
            }
        }

        console2.log("fork block", block.number);
        assertTrue(resolved != address(0), "neither candidate is Aqua");
    }
}
