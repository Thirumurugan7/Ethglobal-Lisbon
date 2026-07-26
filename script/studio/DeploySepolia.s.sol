// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Script, console2} from "forge-std/Script.sol";
import {IAqua} from "../../src/vendor/IAqua.sol";
import {ISolvencyGuard} from "../../src/interfaces/ISolvencyGuard.sol";
import {SolvencyGuard} from "../../src/SolvencyGuard.sol";
import {CoveredCallApp} from "../../src/CoveredCallApp.sol";
import {GuardedXYCApp} from "../../src/GuardedXYCApp.sol";
import {TokenizedCoveredCallApp} from "../../src/TokenizedCoveredCallApp.sol";
import {TakerHarness} from "../../test/harness/TakerHarness.sol";
import {MockERC20Mintable} from "./MockERC20Mintable.sol";

/// @notice One-time standalone deploy for the Sepolia studio: two public-mint
///         mock tokens, the guard, the three apps, and a taker helper. Reused
///         by the web UI; addresses are logged for web/config/networks.ts.
contract DeploySepolia is Script {
    IAqua constant AQUA = IAqua(0x1111113CCf1426A8E30e2bfF5E005d929bF6a90a);

    function run() external {
        vm.startBroadcast();
        MockERC20Mintable weth = new MockERC20Mintable("Studio Wrapped Ether", "sWETH", 18);
        MockERC20Mintable usdc = new MockERC20Mintable("Studio USD Coin", "sUSDC", 6);
        SolvencyGuard guard = new SolvencyGuard(AQUA);
        CoveredCallApp call_ = new CoveredCallApp(AQUA, ISolvencyGuard(address(guard)));
        GuardedXYCApp xyc = new GuardedXYCApp(AQUA, ISolvencyGuard(address(guard)));
        TokenizedCoveredCallApp tok = new TokenizedCoveredCallApp(AQUA, ISolvencyGuard(address(guard)));
        TakerHarness taker = new TakerHarness(AQUA);
        vm.stopBroadcast();

        console2.log("mWETH", address(weth));
        console2.log("mUSDC", address(usdc));
        console2.log("SolvencyGuard", address(guard));
        console2.log("CoveredCallApp", address(call_));
        console2.log("GuardedXYCApp", address(xyc));
        console2.log("TokenizedCoveredCallApp", address(tok));
        console2.log("UITaker", address(taker));
    }
}
