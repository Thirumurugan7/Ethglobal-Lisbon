// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Test} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IAqua} from "../../src/vendor/IAqua.sol";
import {IAavePool} from "./IAavePool.sol";

abstract contract YieldForkBase is Test {
    IAqua constant AQUA = IAqua(0x1111113CCf1426A8E30e2bfF5E005d929bF6a90a);
    IAavePool constant POOL = IAavePool(0x87870Bca3F3fD6335C3F4ce8392D69350B4fA4E2);
    IERC20 constant WETH = IERC20(0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2);
    IERC20 constant AWETH = IERC20(0x4d5F47FA6A74757f35C14fD3a6Ef8E3C9BC514E8);
    IERC20 constant USDC = IERC20(0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48);

    address maker = makeAddr("maker");
    address buyer = makeAddr("buyer");

    /// @dev Supplies `wethAmount` WETH to Aave as the maker (→ aEthWETH), deals
    ///      USDC, and approves Aqua for both collateral and strike asset.
    function _forkAndFundYield(uint256 wethAmount, uint256 usdcAmount) internal {
        vm.createSelectFork(vm.rpcUrl("mainnet"));

        deal(address(WETH), maker, wethAmount);
        vm.startPrank(maker);
        WETH.approve(address(POOL), wethAmount);
        POOL.supply(address(WETH), wethAmount, maker, 0);
        AWETH.approve(address(AQUA), type(uint256).max);
        USDC.approve(address(AQUA), type(uint256).max);
        vm.stopPrank();

        deal(address(USDC), maker, usdcAmount);
        deal(address(USDC), buyer, 200_000e6);
    }

    function _tokens(address a, address b) internal pure returns (address[] memory t) {
        t = new address[](2); t[0] = a; t[1] = b;
    }
    function _amounts(uint256 a, uint256 b) internal pure returns (uint256[] memory v) {
        v = new uint256[](2); v[0] = a; v[1] = b;
    }
}
