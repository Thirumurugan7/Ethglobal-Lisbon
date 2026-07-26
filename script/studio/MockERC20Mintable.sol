// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";

/// @notice Public-mint mock for the Sepolia studio. Deployed ONCE, reused.
///         Anyone may mint — this is a testnet faucet token, no value.
contract MockERC20Mintable is ERC20 {
    uint8 private immutable _DECIMALS;

    constructor(string memory n, string memory s, uint8 d) ERC20(n, s) {
        _DECIMALS = d;
    }

    function decimals() public view override returns (uint8) {
        return _DECIMALS;
    }

    function mint(address to, uint256 amount) external {
        _mint(to, amount);
    }
}
