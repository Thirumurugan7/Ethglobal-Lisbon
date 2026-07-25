// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Test} from "forge-std/Test.sol";

import {SolvencyGuardInstruction} from "../src/SolvencyGuardInstruction.sol";
import {SwapVMOnchainDemo} from "../script/sepolia/SwapVMOnchainDemo.sol";

interface MockLike {
    function balanceOf(address) external view returns (uint256);
}

/// @notice Proves the whole SwapVM-leg on-chain demo sequence works against
///         the REAL Aqua and the REAL, already-deployed `GuardedAquaSwapVMRouter`
///         on Sepolia, before spending gas broadcasting it for real. Mirrors
///         `test/sepolia/SepoliaDemoFork.t.sol` in the parent project, but
///         drives the SwapVM AMM leg via the deployed `GuardedAquaSwapVMRouter`
///         instead of `GuardedXYCApp`.
contract SwapVMOnchainDemoForkTest is Test {
    // Real Aqua on Sepolia (and mainnet - same address, per 1inch/aqua deploy).
    address constant AQUA = 0x1111113CCf1426A8E30e2bfF5E005d929bF6a90a;

    // GuardedAquaSwapVMRouter, redeployed to Sepolia in Task 6
    // (deploy tx 0x9e0cefa998e6b56d6e826dac506899e1dcb7f5ddbed25ca8e3ce5a3a4b18aecd).
    address constant ROUTER = 0x3aDdeB15B29d958c58013f1Fd5CB7aF9BE804E61;

    function test_fullSequenceOnSepolia() public {
        string memory rpc = vm.envOr("SEPOLIA_RPC_URL", string("https://ethereum-sepolia-rpc.publicnode.com"));
        vm.createSelectFork(rpc);

        SwapVMOnchainDemo demo = new SwapVMOnchainDemo(ROUTER, AQUA);
        address maker = address(demo);
        address buyer = address(demo.BUYER());
        MockLike weth = MockLike(address(demo.WETH()));
        MockLike usdc = MockLike(address(demo.USDC()));

        // baseline: maker holds 10 WETH; buyer holds 0 WETH and 100k USDC
        assertEq(weth.balanceOf(maker), 10 ether, "maker starts with 10 real WETH");
        assertEq(weth.balanceOf(buyer), 0, "buyer starts with 0 WETH");
        uint256 makerUsdc0 = usdc.balanceOf(maker);
        uint256 buyerUsdc0 = usdc.balanceOf(buyer);

        assertEq(demo.GUARD().totalReserved(maker, address(weth)), 0, "unsold call reserves nothing yet");

        // step 1: sell the call -> premium moves buyer->maker, 6 WETH reserved
        demo.sellCall();
        assertEq(usdc.balanceOf(maker), makerUsdc0 + 300e6, "maker received 300 USDC premium");
        assertEq(usdc.balanceOf(buyer), buyerUsdc0 - 300e6, "buyer paid 300 USDC premium");
        assertEq(demo.GUARD().totalReserved(maker, address(weth)), 6 ether, "call notional reserved");
        assertEq(demo.GUARD().headroom(maker, address(weth)), 4 ether, "10 real - 6 reserved");

        // step 2: SwapVM AMM swap for exactly 4 WETH -> reaches the boundary.
        //         Real WETH actually moves maker -> MockTaker through the
        //         REAL router + REAL Aqua on the fork.
        uint256 takerWethBefore = weth.balanceOf(address(demo.TAKER()));
        demo.ammSwapInHeadroom();
        assertEq(weth.balanceOf(maker), 6 ether, "maker WETH drawn to reservation floor");
        assertEq(weth.balanceOf(address(demo.TAKER())), takerWethBefore + 4 ether, "taker received the 4 WETH");
        assertEq(demo.GUARD().headroom(maker, address(weth)), 0, "headroom exhausted exactly at the boundary");

        // step 3: one more WETH must revert on OUR opcode - the guarantee.
        //         Vanilla SwapVM has no notion of the call's reservation and
        //         the AMM leg alone still has ~96 virtual WETH to give; only
        //         SolvencyGuardInstruction stops this.
        vm.expectRevert(SolvencyGuardInstruction.InsufficientHeadroom.selector);
        demo.tryOverPull();

        // reservation and real balance are untouched by the reverted swap
        assertEq(demo.GUARD().totalReserved(maker, address(weth)), 6 ether, "reservation unchanged after blocked swap");
        assertEq(weth.balanceOf(maker), 6 ether, "real balance unchanged after blocked swap");

        // step 4: exercise -> 6 WETH really moves maker->buyer, honored in full
        uint256 buyerWethBefore = weth.balanceOf(buyer);
        demo.exercise();
        assertEq(weth.balanceOf(maker), 0, "maker delivered all collateral");
        assertEq(weth.balanceOf(buyer), buyerWethBefore + 6 ether, "buyer received 6 WETH");
        assertEq(demo.GUARD().totalReserved(maker, address(weth)), 0, "reservation released");
    }
}
