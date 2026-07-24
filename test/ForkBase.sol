// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Test} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IAqua} from "../src/vendor/IAqua.sol";

abstract contract ForkBase is Test {
    // Resolved in Task 1 Step 6: the deployed AquaRouter address on mainnet.
    // EIP-55 checksum verified; do not re-case from memory.
    address constant AQUA_ADDRESS = 0x1111113CCf1426A8E30e2bfF5E005d929bF6a90a;

    IAqua constant AQUA = IAqua(AQUA_ADDRESS);
    IERC20 constant WETH = IERC20(0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2);
    IERC20 constant USDC = IERC20(0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48);

    address maker = makeAddr("maker");
    address buyer = makeAddr("buyer");
    address arber = makeAddr("arber");

    function _forkAndFund() internal {
        // FORK_BLOCK is optional: unset (or 0) forks at latest, which works on
        // any RPC endpoint. Setting it pins a specific block for byte-identical
        // reruns, but requires an archive-capable endpoint.
        uint256 pin = vm.envOr("FORK_BLOCK", uint256(0));
        if (pin == 0) {
            vm.createSelectFork(vm.rpcUrl("mainnet"));
        } else {
            vm.createSelectFork(vm.rpcUrl("mainnet"), pin);
        }

        deal(address(WETH), maker, 10 ether);
        deal(address(USDC), maker, 50_000e6);
        deal(address(USDC), buyer, 100_000e6);

        vm.startPrank(maker);
        WETH.approve(AQUA_ADDRESS, type(uint256).max);
        USDC.approve(AQUA_ADDRESS, type(uint256).max);
        vm.stopPrank();
    }

    function _tokens(address a, address b) internal pure returns (address[] memory t) {
        t = new address[](2);
        t[0] = a;
        t[1] = b;
    }

    function _amounts(uint256 a, uint256 b) internal pure returns (uint256[] memory v) {
        v = new uint256[](2);
        v[0] = a;
        v[1] = b;
    }
}
