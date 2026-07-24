// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {ForkBase} from "./ForkBase.sol";
import {IAqua} from "../src/vendor/IAqua.sol";

contract AquaSemanticsTest is ForkBase {
    address app = makeAddr("app");

    function setUp() public {
        _forkAndFund();
    }

    function _ship(bytes32 salt) internal returns (bytes32 h) {
        bytes memory strategy = abi.encode(salt, maker);
        h = keccak256(strategy);
        vm.prank(maker);
        AQUA.ship(app, strategy, _tokens(address(WETH), address(USDC)), _amounts(1 ether, 0));
    }

    function test_reshipSameSaltRevertsEvenAfterDock() public {
        bytes32 salt = bytes32(uint256(1));
        bytes32 h = _ship(salt);

        vm.prank(maker);
        AQUA.dock(app, h, _tokens(address(WETH), address(USDC)));

        // dock sets tokensCount to 0xff, not 0, so ship's `tokensCount == 0`
        // guard can never be satisfied again for this hash.
        bytes memory strategy = abi.encode(salt, maker);
        vm.prank(maker);
        vm.expectRevert(abi.encodeWithSelector(IAqua.StrategiesMustBeImmutable.selector, app, h));
        AQUA.ship(app, strategy, _tokens(address(WETH), address(USDC)), _amounts(1 ether, 0));
    }

    function test_reshipWithNewSaltSucceeds() public {
        bytes32 h1 = _ship(bytes32(uint256(1)));
        vm.prank(maker);
        AQUA.dock(app, h1, _tokens(address(WETH), address(USDC)));

        bytes32 h2 = _ship(bytes32(uint256(2)));
        (uint248 bal,) = AQUA.rawBalances(maker, app, h2, address(WETH));
        assertEq(bal, 1 ether, "re-parameterization requires a new salt");
    }

    function test_partialDockReverts() public {
        bytes32 h = _ship(bytes32(uint256(1)));

        address[] memory one = new address[](1);
        one[0] = address(WETH);

        vm.prank(maker);
        vm.expectRevert(abi.encodeWithSelector(IAqua.DockingShouldCloseAllTokens.selector, app, h));
        AQUA.dock(app, h, one);
    }

    function test_safeBalancesRevertsForTokenNotInStrategy() public {
        bytes32 h = _ship(bytes32(uint256(1)));
        address dai = 0x6B175474E89094C44Da98b954EedeAC495271d0F;

        vm.expectRevert(
            abi.encodeWithSelector(IAqua.SafeBalancesForTokenNotInActiveStrategy.selector, maker, app, h, dai)
        );
        AQUA.safeBalances(maker, app, h, address(WETH), dai);
    }

    function test_safeBalancesRevertsAfterDock() public {
        bytes32 h = _ship(bytes32(uint256(1)));
        vm.prank(maker);
        AQUA.dock(app, h, _tokens(address(WETH), address(USDC)));

        vm.expectRevert(
            abi.encodeWithSelector(
                IAqua.SafeBalancesForTokenNotInActiveStrategy.selector, maker, app, h, address(WETH)
            )
        );
        AQUA.safeBalances(maker, app, h, address(WETH), address(USDC));
    }
}
