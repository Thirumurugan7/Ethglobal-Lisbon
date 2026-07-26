// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Script} from "forge-std/Script.sol";
import {IAqua} from "../../src/vendor/IAqua.sol";
import {ISolvencyGuard} from "../../src/interfaces/ISolvencyGuard.sol";
import {SolvencyGuard} from "../../src/SolvencyGuard.sol";
import {CoveredCallApp} from "../../src/CoveredCallApp.sol";
import {GuardedXYCApp} from "../../src/GuardedXYCApp.sol";
import {TokenizedCoveredCallApp} from "../../src/TokenizedCoveredCallApp.sol";
import {TakerHarness} from "../../test/harness/TakerHarness.sol";

/// @notice Deploys the studio apps against a running Anvil mainnet fork (Aqua,
///         WETH/USDC/Aave are the REAL mainnet contracts on the fork). Writes the
///         deployed addresses to web/config/fork-addresses.json for the UI.
contract DeployFork is Script {
    IAqua constant AQUA = IAqua(0x1111113CCf1426A8E30e2bfF5E005d929bF6a90a);

    function run() external {
        vm.startBroadcast();
        SolvencyGuard guard = new SolvencyGuard(AQUA);
        CoveredCallApp call_ = new CoveredCallApp(AQUA, ISolvencyGuard(address(guard)));
        GuardedXYCApp xyc = new GuardedXYCApp(AQUA, ISolvencyGuard(address(guard)));
        TokenizedCoveredCallApp tok = new TokenizedCoveredCallApp(AQUA, ISolvencyGuard(address(guard)));
        TakerHarness taker = new TakerHarness(AQUA);
        vm.stopBroadcast();

        string memory obj = "fork";
        vm.serializeAddress(obj, "solvencyGuard", address(guard));
        vm.serializeAddress(obj, "coveredCall", address(call_));
        vm.serializeAddress(obj, "guardedXyc", address(xyc));
        vm.serializeAddress(obj, "uiTaker", address(taker));
        string memory out = vm.serializeAddress(obj, "tokenizedCall", address(tok));
        vm.writeJson(out, "./web/config/fork-addresses.json");
    }
}
