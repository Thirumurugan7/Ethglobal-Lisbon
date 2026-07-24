// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {console2} from "forge-std/Test.sol";
import {ForkBase} from "./ForkBase.sol";

contract Phase0SanityTest is ForkBase {
    function setUp() public {
        _forkAndFund();
    }

    function test_shipCreditsVirtualBalance() public {
        bytes memory strategy = abi.encode(uint256(1), maker);
        bytes32 h = keccak256(strategy);

        vm.prank(maker);
        bytes32 returned = AQUA.ship(
            address(this),
            strategy,
            _tokens(address(WETH), address(USDC)),
            _amounts(1 ether, 0)
        );

        assertEq(returned, h, "ship must return keccak256 of the raw strategy bytes");

        (uint248 bal, uint8 count) = AQUA.rawBalances(maker, address(this), h, address(WETH));
        assertEq(bal, 1 ether);
        assertEq(count, 2, "tokensCount is the array length, for every token");

        assertEq(WETH.balanceOf(maker), 10 ether, "ship must NOT move tokens");
    }
}
