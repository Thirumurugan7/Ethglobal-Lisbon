// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";

/// @notice Freely-mintable ERC20 for the Sepolia demo only (no real value).
///         Real WETH/USDC are not deployed on Sepolia, so we stand in our own.
/// @dev Verbatim copy of ../../../script/sepolia/MockERC20.sol, duplicated here
///      because the swapvm sub-project's forge sandbox (fs_permissions/allow_paths
///      in swapvm/foundry.toml) does not reach outside swapvm/ except for the
///      explicitly allowed "../src" path.
contract MockERC20 is ERC20 {
    uint8 private immutable _DECIMALS;

    constructor(string memory name_, string memory symbol_, uint8 decimals_) ERC20(name_, symbol_) {
        _DECIMALS = decimals_;
    }

    function decimals() public view override returns (uint8) {
        return _DECIMALS;
    }

    function mint(address to, uint256 amount) external {
        _mint(to, amount);
    }
}
