// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Test} from "forge-std/Test.sol";
import {OptionToken} from "../../src/OptionToken.sol";

contract OptionTokenTest is Test {
    OptionToken token;
    address issuer = address(this);
    address alice = makeAddr("alice");

    function setUp() public {
        token = new OptionToken("Aqua Covered Call Option", "aCALL");
    }

    function test_issuerIsDeployer_decimals18() public view {
        assertEq(token.issuer(), issuer);
        assertEq(token.decimals(), 18);
    }

    function test_issuerCanMintAndBurn() public {
        token.mint(alice, 6 ether);
        assertEq(token.balanceOf(alice), 6 ether);
        token.burn(alice, 2 ether);
        assertEq(token.balanceOf(alice), 4 ether);
        assertEq(token.totalSupply(), 4 ether);
    }

    function test_nonIssuerCannotMint() public {
        vm.prank(alice);
        vm.expectRevert(OptionToken.OnlyIssuer.selector);
        token.mint(alice, 1 ether);
    }

    function test_nonIssuerCannotBurn() public {
        token.mint(alice, 1 ether);
        vm.prank(alice);
        vm.expectRevert(OptionToken.OnlyIssuer.selector);
        token.burn(alice, 1 ether);
    }

    function test_transfersLikeNormalErc20() public {
        token.mint(alice, 5 ether);
        vm.prank(alice);
        token.transfer(makeAddr("bob"), 2 ether);
        assertEq(token.balanceOf(alice), 3 ether);
        assertEq(token.balanceOf(makeAddr("bob")), 2 ether);
    }
}
