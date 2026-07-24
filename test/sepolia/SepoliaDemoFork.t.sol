// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Test} from "forge-std/Test.sol";
import {IAqua} from "../../src/vendor/IAqua.sol";
import {ISolvencyGuard} from "../../src/interfaces/ISolvencyGuard.sol";
import {SepoliaDemo} from "../../script/sepolia/SepoliaDemo.sol";

interface MockLike {
    function balanceOf(address) external view returns (uint256);
}

/// @dev Proves the whole Sepolia demo sequence works against the REAL Aqua
///      deployed on Sepolia, before we spend gas broadcasting it for real.
contract SepoliaDemoForkTest is Test {
    IAqua constant AQUA = IAqua(0x1111113CCf1426A8E30e2bfF5E005d929bF6a90a);

    function test_fullSequenceOnSepolia() public {
        vm.createSelectFork("https://ethereum-sepolia-rpc.publicnode.com");

        SepoliaDemo demo = new SepoliaDemo(AQUA);
        address maker = address(demo);
        address buyer = address(demo.BUYER());
        MockLike weth = MockLike(address(demo.WETH()));
        MockLike usdc = MockLike(address(demo.USDC()));

        // baseline: maker holds 10 WETH; buyer holds 0 WETH and 100k USDC
        assertEq(weth.balanceOf(maker), 10 ether);
        assertEq(weth.balanceOf(buyer), 0);
        uint256 makerUsdc0 = usdc.balanceOf(maker);
        uint256 buyerUsdc0 = usdc.balanceOf(buyer);

        // step 1: sell the call -> premium moves buyer->maker, 6 WETH reserved
        demo.sellCall();
        assertEq(usdc.balanceOf(maker), makerUsdc0 + 300e6, "maker received 300 USDC premium");
        assertEq(usdc.balanceOf(buyer), buyerUsdc0 - 300e6, "buyer paid 300 USDC premium");
        assertEq(demo.GUARD().totalReserved(maker, address(weth)), 6 ether);
        assertEq(demo.GUARD().headroom(maker, address(weth)), 4 ether);

        // step 2: AMM pulls exactly 4 WETH -> boundary
        demo.ammTradeToBoundary();
        assertEq(weth.balanceOf(maker), 6 ether, "maker WETH drawn to reservation floor");
        assertEq(demo.GUARD().headroom(maker, address(weth)), 0);

        // step 3: one more WETH must revert -> the guarantee
        vm.expectRevert(
            abi.encodeWithSelector(
                ISolvencyGuard.InsufficientHeadroom.selector, maker, address(weth), 5 ether, 6 ether
            )
        );
        demo.tryOverPull();

        // step 4: exercise -> 6 WETH really moves maker->buyer, honored in full
        demo.exercise();
        assertEq(weth.balanceOf(maker), 0, "maker delivered all collateral");
        assertEq(weth.balanceOf(buyer), 6 ether, "buyer received 6 WETH");
        assertEq(demo.GUARD().totalReserved(maker, address(weth)), 0, "reservation released");
    }
}
