# Shared-Collateral Covered Call Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build two Aqua apps that let one wallet balance simultaneously back a constant-product AMM leg and a sold covered call, with a `SolvencyGuard` guaranteeing the option is honored regardless of AMM activity.

**Architecture:** A permissionless `SolvencyGuard` singleton holds collateral reservations keyed by `(maker, token, app, strategyHash)`, self-authorized by checking `AQUA.rawBalances` — an app may only reserve what a maker shipped to it. `CoveredCallApp` reserves on `buy()` and draws down on `exercise()`. `GuardedXYCApp` mirrors Aqua's example `XYCSwap` with a solvency post-condition appended. Tests run against the real deployed Aqua on a pinned mainnet fork.

**Tech Stack:** Solidity 0.8.30, Foundry, OpenZeppelin Contracts v5.3.0, EIP-1153 transient storage (cancun).

## Global Constraints

- Solidity version is exactly `0.8.30`; `evm_version = "cancun"` (transient storage is required for per-strategy reentrancy locks).
- All rounding favors the maker: exercise `amountIn` rounds **up** (`ceilDiv`), AMM `amountOut` rounds **down**.
- `strategyHash` is always `keccak256(abi.encode(strategy))`, matching the exact bytes passed to `Aqua.ship()`.
- `strike` is denominated in `strikeAsset` units per `1e18` collateral units (e.g. `4400e6` USDC per WETH).
- Files derived from Aqua sources keep the header `// SPDX-License-Identifier: LicenseRef-Degensoft-Aqua-Source-1.1` and the `/// @custom:copyright © 2025 Degensoft Ltd` notice. Original files in this repo use `MIT`.
- The call leg ships **both** tokens — `[collateral, strikeAsset]` with `[notional, 0]` — because `Aqua.push()` requires the strategy be active for the pushed token.
- Never re-ship a docked `strategyHash`; re-parameterization requires a new `salt`.
- Demo parameters: maker wallet 10 WETH + 50k USDC; AMM leg ships 10 WETH + 40k USDC (implied 4000); call leg ships 6 WETH + 0 USDC, strike `4400e6`, premium `300e6`, expiry +7 days.

---

## File Structure

| File | Responsibility |
|---|---|
| `foundry.toml` | solc 0.8.30, cancun, fork RPC alias |
| `src/vendor/IAqua.sol` | vendored Aqua interface (ABI fixed by deployment) |
| `src/vendor/AquaAppBase.sol` | per-strategy transient reentrancy lock + `_safeCheckAquaPush` |
| `src/interfaces/ISolvencyGuard.sol` | guard interface, errors, events |
| `src/interfaces/IGuardedXYCCallback.sol` | taker callback interface |
| `src/SolvencyGuard.sol` | reservation accounting + solvency assertion |
| `src/CoveredCallApp.sol` | sell / exercise / expire a covered call |
| `src/GuardedXYCApp.sol` | constant-product AMM honoring reservations |
| `test/ForkBase.sol` | fork pin, token addresses, maker/buyer setup |
| `test/harness/TakerHarness.sol` | contract taker implementing the callback |
| `test/Phase0Sanity.t.sol` | resolves which address is Aqua; proves round-trip |
| `test/SolvencyGuard.t.sol` | guard unit behavior |
| `test/CoveredCall.t.sol` | option mechanics |
| `test/Solvency.t.sol` | the core cross-leg claims |
| `test/AquaSemantics.t.sol` | ship/dock/immutability findings |
| `test/invariant/SolvencyInvariant.t.sol` | actor-based fuzz |
| `script/Demo.s.sol` | narrated end-to-end P&L |

Vendoring `IAqua` and a minimal `AquaAppBase` (rather than `forge install 1inch/aqua`) removes a dependency-resolution risk that is not worth carrying in a timeboxed build. The interface is safe to vendor because the deployed bytecode fixes the ABI, and every test runs against the real deployed contract.

---

### Task 1: Scaffold and resolve the Aqua address

This is Phase 0. If it fails, every downstream task is built on sand.

**Files:**
- Create: `foundry.toml`, `.env.example`, `src/vendor/IAqua.sol`
- Test: `test/Phase0Sanity.t.sol`

**Interfaces:**
- Consumes: nothing
- Produces: `IAqua` interface (all functions listed below); `AQUA_ADDRESS` constant confirmed and written into `test/ForkBase.sol` in Task 2

- [ ] **Step 1: Initialize Foundry and install OpenZeppelin**

```bash
forge init --no-git --no-commit --force .
rm -rf src/Counter.sol test/Counter.t.sol script/Counter.s.sol
forge install OpenZeppelin/openzeppelin-contracts@v5.3.0
```

- [ ] **Step 2: Write `foundry.toml`**

```toml
[profile.default]
src = "src"
out = "out"
libs = ["lib"]
solc = "0.8.30"
evm_version = "cancun"
optimizer = true
optimizer_runs = 1000
via_ir = false
fs_permissions = [{ access = "read", path = "./" }]

remappings = [
    "@openzeppelin/contracts/=lib/openzeppelin-contracts/contracts/",
    "forge-std/=lib/forge-std/src/",
]

[rpc_endpoints]
mainnet = "${ETH_RPC_URL}"
```

- [ ] **Step 3: Write `.env.example`**

```bash
# Any mainnet RPC. Free tiers work; archive access is not required
# because the fork block is recent.
ETH_RPC_URL=https://eth.llamarpc.com
```

Then create the real `.env`:

```bash
cp .env.example .env
```

- [ ] **Step 4: Vendor the Aqua interface**

Create `src/vendor/IAqua.sol`. This is the interface as published in `1inch/aqua@main`, trimmed of NatSpec for brevity but with every signature, error, and event preserved exactly.

```solidity
// SPDX-License-Identifier: LicenseRef-Degensoft-Aqua-Source-1.1
pragma solidity 0.8.30;

/// @custom:license-url https://github.com/1inch/aqua/blob/main/LICENSES/Aqua-Source-1.1.txt
/// @custom:copyright © 2025 Degensoft Ltd
/// @dev Vendored from 1inch/aqua@main src/interfaces/IAqua.sol.
///      Safe to vendor: the deployed bytecode fixes this ABI.
interface IAqua {
    error MaxNumberOfTokensExceeded(uint256 tokensCount, uint256 maxTokensCount);
    error StrategiesMustBeImmutable(address app, bytes32 strategyHash);
    error DockingShouldCloseAllTokens(address app, bytes32 strategyHash);
    error PushToNonActiveStrategyPrevented(address maker, address app, bytes32 strategyHash, address token);
    error SafeBalancesForTokenNotInActiveStrategy(address maker, address app, bytes32 strategyHash, address token);

    event Shipped(address maker, address app, bytes32 strategyHash, bytes strategy);
    event Docked(address maker, address app, bytes32 strategyHash);
    event Pulled(address maker, address app, bytes32 strategyHash, address token, uint256 amount);
    event Pushed(address maker, address app, bytes32 strategyHash, address token, uint256 amount);

    function rawBalances(address maker, address app, bytes32 strategyHash, address token)
        external view returns (uint248 balance, uint8 tokensCount);

    function safeBalances(address maker, address app, bytes32 strategyHash, address token0, address token1)
        external view returns (uint256 balance0, uint256 balance1);

    function ship(address app, bytes calldata strategy, address[] calldata tokens, uint256[] calldata amounts)
        external returns (bytes32 strategyHash);

    function dock(address app, bytes32 strategyHash, address[] calldata tokens) external;

    function pull(address maker, bytes32 strategyHash, address token, uint256 amount, address to) external;

    function push(address maker, address app, bytes32 strategyHash, address token, uint256 amount) external;
}
```

- [ ] **Step 5: Write the address-probe test**

Create `test/Phase0Sanity.t.sol`. The two candidate addresses come from conflicting documentation: the Aqua README states `0x499943e7...`, the SDK README states `0x1111113ccf...`. Exactly one should have code and answer `rawBalances`.

```solidity
// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Test, console2} from "forge-std/Test.sol";
import {IAqua} from "../src/vendor/IAqua.sol";

contract Phase0SanityTest is Test {
    address constant CANDIDATE_README = 0x499943e74Fb0Ce105688bEEe8Ef2abEc5D936d31;
    address constant CANDIDATE_SDK    = 0x1111113CcF1426a8e30E2bfF5E005D929bF6a90a;

    function setUp() public {
        vm.createSelectFork(vm.rpcUrl("mainnet"));
    }

    function test_resolveAquaAddress() public view {
        address resolved = address(0);

        address[2] memory candidates = [CANDIDATE_README, CANDIDATE_SDK];
        for (uint256 i = 0; i < candidates.length; i++) {
            address c = candidates[i];
            if (c.code.length == 0) {
                console2.log("no code at", c);
                continue;
            }
            try IAqua(c).rawBalances(address(1), address(2), bytes32(0), address(3))
                returns (uint248, uint8)
            {
                console2.log("RESPONDS to rawBalances:", c);
                console2.log("  codesize", c.code.length);
                resolved = c;
            } catch {
                console2.log("has code but rejects rawBalances:", c);
            }
        }

        console2.log("fork block", block.number);
        assertTrue(resolved != address(0), "neither candidate is Aqua");
    }
}
```

- [ ] **Step 6: Run the probe**

```bash
source .env && forge test --match-test test_resolveAquaAddress -vv
```

Expected: PASS, with console output naming exactly one responding address and printing the current fork block. **Record both values** — the winning address and the block number — they are hardcoded in Task 2.

If *both* respond, prefer the SDK address (`AQUA_CONTRACT_ADDRESSES` is generated from deployment artifacts, whereas the protocol README is hand-written) and note the discrepancy in the README at Task 11. If *neither* responds, stop and report: the fork RPC may be failing, or Aqua may not be on mainnet at this block.

- [ ] **Step 7: Commit**

```bash
git add foundry.toml .env.example src/vendor/IAqua.sol test/Phase0Sanity.t.sol remappings.txt lib
git commit -m "chore: scaffold foundry, vendor IAqua, resolve deployed Aqua address"
```

---

### Task 2: Fork base and taker harness round-trip

Proves the whole Aqua interaction pattern — ship, callback, push, pull — works before any of our logic exists.

**Files:**
- Create: `test/ForkBase.sol`, `test/harness/TakerHarness.sol`, `src/interfaces/IGuardedXYCCallback.sol`
- Test: extend `test/Phase0Sanity.t.sol`

**Interfaces:**
- Consumes: `IAqua` from Task 1
- Produces: `ForkBase` with `AQUA`, `WETH`, `USDC`, `maker`, `buyer`, `takerEOA`, `FORK_BLOCK`, and `_shipCall`/`_shipXyc` helpers used by every later test; `IGuardedXYCCallback.guardedXYCSwapCallback(address,address,uint256,uint256,address,address,bytes32,bytes)`

- [ ] **Step 1: Write the callback interface**

Create `src/interfaces/IGuardedXYCCallback.sol`:

```solidity
// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

/// @notice Implemented by contracts initiating swaps on GuardedXYCApp.
/// @dev Invoked after output tokens are pulled but before input validation.
///      The implementer MUST push `amountIn` of `tokenIn` to the maker's Aqua balance.
interface IGuardedXYCCallback {
    function guardedXYCSwapCallback(
        address tokenIn,
        address tokenOut,
        uint256 amountIn,
        uint256 amountOut,
        address maker,
        address app,
        bytes32 strategyHash,
        bytes calldata takerData
    ) external;
}
```

- [ ] **Step 2: Write the fork base**

Create `test/ForkBase.sol`. Replace `AQUA_ADDRESS` and `FORK_BLOCK` with the values recorded in Task 1 Step 6.

```solidity
// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Test} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IAqua} from "../src/vendor/IAqua.sol";

abstract contract ForkBase is Test {
    // TODO-TASK1: replace with the address resolved in Task 1 Step 6
    address constant AQUA_ADDRESS = 0x1111113CcF1426a8e30E2bfF5E005D929bF6a90a;
    // TODO-TASK1: replace with the block printed in Task 1 Step 6
    uint256 constant FORK_BLOCK = 0;

    IAqua constant AQUA = IAqua(AQUA_ADDRESS);
    IERC20 constant WETH = IERC20(0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2);
    IERC20 constant USDC = IERC20(0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48);

    address maker = makeAddr("maker");
    address buyer = makeAddr("buyer");
    address arber = makeAddr("arber");

    function _forkAndFund() internal {
        vm.createSelectFork(vm.rpcUrl("mainnet"), FORK_BLOCK);

        deal(address(WETH), maker, 10 ether);
        deal(address(USDC), maker, 50_000e6);
        deal(address(USDC), buyer, 100_000e6);

        vm.startPrank(maker);
        WETH.approve(AQUA_ADDRESS, type(uint256).max);
        USDC.approve(AQUA_ADDRESS, type(uint256).max);
        vm.stopPrank();
    }

    function _tokens(address a, address b) internal pure returns (address[] memory t) {
        t = new address[](2);
        t[0] = a;
        t[1] = b;
    }

    function _amounts(uint256 a, uint256 b) internal pure returns (uint256[] memory v) {
        v = new uint256[](2);
        v[0] = a;
        v[1] = b;
    }
}
```

**Note the `TODO-TASK1` markers are placeholders only until Task 1 has run** — they must be replaced with real values before this file compiles into a passing test. A `FORK_BLOCK` of 0 means "latest", which is non-deterministic and unacceptable for the final suite.

- [ ] **Step 3: Write the taker harness**

Create `test/harness/TakerHarness.sol`:

```solidity
// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {IAqua} from "../../src/vendor/IAqua.sol";
import {IGuardedXYCCallback} from "../../src/interfaces/IGuardedXYCCallback.sol";

/// @dev Test-only taker. A production taker MUST verify `msg.sender == app`;
///      this one does not, because tests control every caller.
contract TakerHarness is IGuardedXYCCallback {
    using SafeERC20 for IERC20;

    IAqua public immutable AQUA;

    constructor(IAqua aqua) {
        AQUA = aqua;
    }

    function guardedXYCSwapCallback(
        address tokenIn,
        address,
        uint256 amountIn,
        uint256,
        address maker,
        address app,
        bytes32 strategyHash,
        bytes calldata
    ) external {
        IERC20(tokenIn).forceApprove(address(AQUA), amountIn);
        AQUA.push(maker, app, strategyHash, tokenIn, amountIn);
    }
}
```

- [ ] **Step 4: Write the round-trip test**

Append to `test/Phase0Sanity.t.sol` — convert it to extend `ForkBase`. Full replacement file:

```solidity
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
```

- [ ] **Step 5: Run it**

```bash
source .env && forge test --match-contract Phase0SanityTest -vv
```

Expected: both tests PASS. `test_shipCreditsVirtualBalance` proves `strategyHash == keccak256(rawBytes)`, that `tokensCount` is the array length rather than an index, and that `ship` moves no tokens.

- [ ] **Step 6: Commit**

```bash
git add test/ForkBase.sol test/harness/TakerHarness.sol src/interfaces/IGuardedXYCCallback.sol test/Phase0Sanity.t.sol
git commit -m "test: fork base, taker harness, and Aqua ship round-trip"
```

---

### Task 3: AquaAppBase — per-strategy reentrancy lock

**Files:**
- Create: `src/vendor/AquaAppBase.sol`
- Test: `test/AquaAppBase.t.sol`

**Interfaces:**
- Consumes: `IAqua`
- Produces: `abstract contract AquaAppBase` with `IAqua public immutable AQUA`, `modifier nonReentrantStrategy(address maker, bytes32 strategyHash)`, `function _isLocked(address,bytes32) internal view returns (bool)`, `function _safeCheckAquaPush(address maker, bytes32 strategyHash, address token, uint256 expectedBalance) internal view`

- [ ] **Step 1: Write the failing test**

Create `test/AquaAppBase.t.sol`:

```solidity
// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Test} from "forge-std/Test.sol";
import {IAqua} from "../src/vendor/IAqua.sol";
import {AquaAppBase} from "../src/vendor/AquaAppBase.sol";

contract LockProbe is AquaAppBase {
    constructor() AquaAppBase(IAqua(address(0))) {}

    function lockedInside(address maker, bytes32 h)
        external
        nonReentrantStrategy(maker, h)
        returns (bool)
    {
        return _isLocked(maker, h);
    }

    function reenter(address maker, bytes32 h) external nonReentrantStrategy(maker, h) {
        this.reenter(maker, h);
    }

    function probeOther(address maker, bytes32 a, bytes32 b)
        external
        nonReentrantStrategy(maker, a)
        returns (bool)
    {
        return _isLocked(maker, b);
    }

    function isLocked(address maker, bytes32 h) external view returns (bool) {
        return _isLocked(maker, h);
    }
}

contract AquaAppBaseTest is Test {
    LockProbe probe;

    function setUp() public {
        probe = new LockProbe();
    }

    function test_lockIsHeldInsideAndClearedAfter() public {
        bytes32 h = keccak256("s");
        assertTrue(probe.lockedInside(address(1), h));
        assertFalse(probe.isLocked(address(1), h), "lock must clear on exit");
    }

    function test_reentrancyReverts() public {
        vm.expectRevert(AquaAppBase.ReentrantStrategyCall.selector);
        probe.reenter(address(1), keccak256("s"));
    }

    function test_locksAreIndependentPerStrategy() public {
        assertFalse(probe.probeOther(address(1), keccak256("a"), keccak256("b")));
    }
}
```

- [ ] **Step 2: Run it to confirm it fails**

```bash
forge test --match-contract AquaAppBaseTest
```

Expected: FAIL — `src/vendor/AquaAppBase.sol` does not exist.

- [ ] **Step 3: Implement**

Create `src/vendor/AquaAppBase.sol`:

```solidity
// SPDX-License-Identifier: LicenseRef-Degensoft-Aqua-Source-1.1
pragma solidity 0.8.30;

/// @custom:license-url https://github.com/1inch/aqua/blob/main/LICENSES/Aqua-Source-1.1.txt
/// @custom:copyright © 2025 Degensoft Ltd
/// @dev Behavioural reimplementation of 1inch/aqua@main src/AquaApp.sol, using
///      OpenZeppelin TransientSlot instead of @1inch/solidity-utils TransientLock
///      so this repo needs no 1inch dependency.

import {TransientSlot} from "@openzeppelin/contracts/utils/TransientSlot.sol";
import {IAqua} from "./IAqua.sol";

abstract contract AquaAppBase {
    using TransientSlot for bytes32;
    using TransientSlot for TransientSlot.BooleanSlot;

    error MissingTakerAquaPush(address token, uint256 newBalance, uint256 expectedBalance);
    error MissingNonReentrantModifier();
    error ReentrantStrategyCall();

    IAqua public immutable AQUA;

    bytes32 private constant _LOCK_NAMESPACE =
        keccak256("aqua-ryukendo.AquaAppBase.reentrancyLock");

    constructor(IAqua aqua) {
        AQUA = aqua;
    }

    modifier nonReentrantStrategy(address maker, bytes32 strategyHash) {
        TransientSlot.BooleanSlot slot = _lockSlot(maker, strategyHash).asBoolean();
        require(!slot.tload(), ReentrantStrategyCall());
        slot.tstore(true);
        _;
        slot.tstore(false);
    }

    function _lockSlot(address maker, bytes32 strategyHash) private pure returns (bytes32) {
        return keccak256(abi.encode(_LOCK_NAMESPACE, maker, strategyHash));
    }

    function _isLocked(address maker, bytes32 strategyHash) internal view returns (bool) {
        return _lockSlot(maker, strategyHash).asBoolean().tload();
    }

    /// @dev Verifies the taker pushed enough tokenIn. Must run inside the lock,
    ///      otherwise a nested swap could satisfy the check with someone else's push.
    function _safeCheckAquaPush(
        address maker,
        bytes32 strategyHash,
        address token,
        uint256 expectedBalance
    ) internal view {
        require(_isLocked(maker, strategyHash), MissingNonReentrantModifier());
        (uint256 newBalance,) = AQUA.rawBalances(maker, address(this), strategyHash, token);
        require(newBalance >= expectedBalance, MissingTakerAquaPush(token, newBalance, expectedBalance));
    }
}
```

- [ ] **Step 4: Run it to confirm it passes**

```bash
forge test --match-contract AquaAppBaseTest -vv
```

Expected: all 3 PASS. If `TransientSlot` is not found, the OpenZeppelin version is below v5.1 — re-run `forge install OpenZeppelin/openzeppelin-contracts@v5.3.0`.

- [ ] **Step 5: Commit**

```bash
git add src/vendor/AquaAppBase.sol test/AquaAppBase.t.sol
git commit -m "feat: AquaAppBase with per-strategy transient reentrancy lock"
```

---

### Task 4: SolvencyGuard

**Files:**
- Create: `src/interfaces/ISolvencyGuard.sol`, `src/SolvencyGuard.sol`
- Test: `test/SolvencyGuard.t.sol`

**Interfaces:**
- Consumes: `IAqua`, `ForkBase`
- Produces: `ISolvencyGuard` with `reserve(address maker, bytes32 strategyHash, address token, uint256 amount)`, `decrease(address,bytes32,address,uint256)`, `release(address,bytes32,address)`, `assertSolvent(address maker, address token) view`, `totalReserved(address,address) view returns (uint256)`, `reservationOf(address maker, address token, address app, bytes32 strategyHash) view returns (uint256)`, `headroom(address,address) view returns (uint256)`. Constructor is `SolvencyGuard(IAqua aqua)`.

- [ ] **Step 1: Write the interface**

Create `src/interfaces/ISolvencyGuard.sol`:

```solidity
// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

interface ISolvencyGuard {
    error ExceedsShippedBalance(address maker, address token, uint256 requested, uint256 available);
    error InsufficientHeadroom(address maker, address token, uint256 balance, uint256 reserved);
    error DecreaseExceedsReservation(uint256 requested, uint256 current);
    error ReservationExists(address maker, address token, address app, bytes32 strategyHash);
    error NoReservation(address maker, address token, address app, bytes32 strategyHash);
    error ZeroAmount();

    event Reserved(address indexed maker, address indexed token, address indexed app, bytes32 strategyHash, uint256 amount);
    event Decreased(address indexed maker, address indexed token, address indexed app, bytes32 strategyHash, uint256 amount, uint256 remaining);
    event Released(address indexed maker, address indexed token, address indexed app, bytes32 strategyHash, uint256 amount);

    function totalReserved(address maker, address token) external view returns (uint256);
    function reservationOf(address maker, address token, address app, bytes32 strategyHash) external view returns (uint256);
    function headroom(address maker, address token) external view returns (uint256);

    function reserve(address maker, bytes32 strategyHash, address token, uint256 amount) external;
    function decrease(address maker, bytes32 strategyHash, address token, uint256 amount) external;
    function release(address maker, bytes32 strategyHash, address token) external;
    function assertSolvent(address maker, address token) external view;
}
```

- [ ] **Step 2: Write the failing tests**

Create `test/SolvencyGuard.t.sol`:

```solidity
// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {ForkBase} from "./ForkBase.sol";
import {ISolvencyGuard} from "../src/interfaces/ISolvencyGuard.sol";
import {SolvencyGuard} from "../src/SolvencyGuard.sol";

/// @dev Stands in for an app: ships on the maker's behalf then reserves as itself.
contract FakeApp {
    SolvencyGuard public guard;

    constructor(SolvencyGuard g) {
        guard = g;
    }

    function reserve(address maker, bytes32 h, address token, uint256 amount) external {
        guard.reserve(maker, h, token, amount);
    }

    function decrease(address maker, bytes32 h, address token, uint256 amount) external {
        guard.decrease(maker, h, token, amount);
    }

    function release(address maker, bytes32 h, address token) external {
        guard.release(maker, h, token);
    }
}

contract SolvencyGuardTest is ForkBase {
    SolvencyGuard guard;
    FakeApp app;
    bytes32 h;

    function setUp() public {
        _forkAndFund();
        guard = new SolvencyGuard(AQUA);
        app = new FakeApp(guard);

        bytes memory strategy = abi.encode(uint256(42), maker);
        h = keccak256(strategy);

        vm.prank(maker);
        AQUA.ship(address(app), strategy, _tokens(address(WETH), address(USDC)), _amounts(6 ether, 0));
    }

    function test_reserveUpToShippedBalance() public {
        app.reserve(maker, h, address(WETH), 6 ether);
        assertEq(guard.totalReserved(maker, address(WETH)), 6 ether);
        assertEq(guard.reservationOf(maker, address(WETH), address(app), h), 6 ether);
    }

    function test_reserveAboveShippedReverts() public {
        vm.expectRevert(
            abi.encodeWithSelector(
                ISolvencyGuard.ExceedsShippedBalance.selector, maker, address(WETH), 7 ether, 6 ether
            )
        );
        app.reserve(maker, h, address(WETH), 7 ether);
    }

    function test_reserveByUnshippedAppReverts() public {
        FakeApp rogue = new FakeApp(guard);
        vm.expectRevert(
            abi.encodeWithSelector(
                ISolvencyGuard.ExceedsShippedBalance.selector, maker, address(WETH), 1, 0
            )
        );
        rogue.reserve(maker, h, address(WETH), 1);
    }

    function test_headroomIsBalanceMinusReserved() public {
        assertEq(guard.headroom(maker, address(WETH)), 10 ether);
        app.reserve(maker, h, address(WETH), 6 ether);
        assertEq(guard.headroom(maker, address(WETH)), 4 ether);
    }

    function test_headroomFloorsAtZeroWhenUnderwater() public {
        app.reserve(maker, h, address(WETH), 6 ether);
        vm.prank(maker);
        WETH.transfer(address(0xdead), 8 ether);
        assertEq(guard.headroom(maker, address(WETH)), 0, "must floor, not underflow");
    }

    function test_assertSolventRevertsWhenUnderwater() public {
        app.reserve(maker, h, address(WETH), 6 ether);
        vm.prank(maker);
        WETH.transfer(address(0xdead), 8 ether);

        vm.expectRevert(
            abi.encodeWithSelector(
                ISolvencyGuard.InsufficientHeadroom.selector, maker, address(WETH), 2 ether, 6 ether
            )
        );
        guard.assertSolvent(maker, address(WETH));
    }

    function test_decreaseReducesTotal() public {
        app.reserve(maker, h, address(WETH), 6 ether);
        app.decrease(maker, h, address(WETH), 2 ether);
        assertEq(guard.totalReserved(maker, address(WETH)), 4 ether);
    }

    function test_releaseZeroesReservation() public {
        app.reserve(maker, h, address(WETH), 6 ether);
        app.release(maker, h, address(WETH));
        assertEq(guard.totalReserved(maker, address(WETH)), 0);
        assertEq(guard.reservationOf(maker, address(WETH), address(app), h), 0);
    }

    function test_onlyCreatingAppCanRelease() public {
        app.reserve(maker, h, address(WETH), 6 ether);
        FakeApp other = new FakeApp(guard);
        vm.expectRevert(
            abi.encodeWithSelector(
                ISolvencyGuard.NoReservation.selector, maker, address(WETH), address(other), h
            )
        );
        other.release(maker, h, address(WETH));
    }

    function test_doubleReserveReverts() public {
        app.reserve(maker, h, address(WETH), 3 ether);
        vm.expectRevert(
            abi.encodeWithSelector(
                ISolvencyGuard.ReservationExists.selector, maker, address(WETH), address(app), h
            )
        );
        app.reserve(maker, h, address(WETH), 1 ether);
    }

    function test_zeroReserveReverts() public {
        vm.expectRevert(ISolvencyGuard.ZeroAmount.selector);
        app.reserve(maker, h, address(WETH), 0);
    }
}
```

- [ ] **Step 3: Run to confirm failure**

```bash
source .env && forge test --match-contract SolvencyGuardTest
```

Expected: FAIL — `src/SolvencyGuard.sol` does not exist.

- [ ] **Step 4: Implement**

Create `src/SolvencyGuard.sol`:

```solidity
// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IAqua} from "./vendor/IAqua.sol";
import {ISolvencyGuard} from "./interfaces/ISolvencyGuard.sol";

/// @title SolvencyGuard
/// @notice Reserves a maker's wallet collateral so one strategy's obligation
///         cannot be drained by another strategy sharing the same balance.
/// @dev No owner, no allowlist, no upgrade path. `ship()` IS the authorization:
///      an app may only reserve what the maker shipped to that app for that
///      strategy, which is verified against Aqua on every call.
///
///      Scope limit, stated plainly: this guard only binds apps that call it.
///      A maker who also ships to an unguarded app can still be drained.
contract SolvencyGuard is ISolvencyGuard {
    IAqua public immutable AQUA;

    mapping(address maker =>
        mapping(address token =>
            mapping(address app =>
                mapping(bytes32 strategyHash => uint256)))) private _reservations;

    mapping(address maker => mapping(address token => uint256)) private _totalReserved;

    constructor(IAqua aqua) {
        AQUA = aqua;
    }

    function totalReserved(address maker, address token) public view returns (uint256) {
        return _totalReserved[maker][token];
    }

    function reservationOf(address maker, address token, address app, bytes32 strategyHash)
        public view returns (uint256)
    {
        return _reservations[maker][token][app][strategyHash];
    }

    function headroom(address maker, address token) public view returns (uint256) {
        uint256 balance = IERC20(token).balanceOf(maker);
        uint256 reserved = _totalReserved[maker][token];
        return balance > reserved ? balance - reserved : 0;
    }

    function reserve(address maker, bytes32 strategyHash, address token, uint256 amount) external {
        require(amount > 0, ZeroAmount());
        require(
            _reservations[maker][token][msg.sender][strategyHash] == 0,
            ReservationExists(maker, token, msg.sender, strategyHash)
        );

        (uint248 shipped,) = AQUA.rawBalances(maker, msg.sender, strategyHash, token);
        require(amount <= shipped, ExceedsShippedBalance(maker, token, amount, shipped));

        _reservations[maker][token][msg.sender][strategyHash] = amount;
        _totalReserved[maker][token] += amount;

        emit Reserved(maker, token, msg.sender, strategyHash, amount);
    }

    function decrease(address maker, bytes32 strategyHash, address token, uint256 amount) external {
        uint256 current = _reservations[maker][token][msg.sender][strategyHash];
        require(current > 0, NoReservation(maker, token, msg.sender, strategyHash));
        require(amount <= current, DecreaseExceedsReservation(amount, current));

        uint256 remaining = current - amount;
        _reservations[maker][token][msg.sender][strategyHash] = remaining;
        _totalReserved[maker][token] -= amount;

        emit Decreased(maker, token, msg.sender, strategyHash, amount, remaining);
    }

    function release(address maker, bytes32 strategyHash, address token) external {
        uint256 current = _reservations[maker][token][msg.sender][strategyHash];
        require(current > 0, NoReservation(maker, token, msg.sender, strategyHash));

        delete _reservations[maker][token][msg.sender][strategyHash];
        _totalReserved[maker][token] -= current;

        emit Released(maker, token, msg.sender, strategyHash, current);
    }

    function assertSolvent(address maker, address token) external view {
        uint256 balance = IERC20(token).balanceOf(maker);
        uint256 reserved = _totalReserved[maker][token];
        require(balance >= reserved, InsufficientHeadroom(maker, token, balance, reserved));
    }
}
```

- [ ] **Step 5: Run to confirm passing**

```bash
source .env && forge test --match-contract SolvencyGuardTest -vv
```

Expected: all 11 PASS.

- [ ] **Step 6: Commit**

```bash
git add src/interfaces/ISolvencyGuard.sol src/SolvencyGuard.sol test/SolvencyGuard.t.sol
git commit -m "feat: SolvencyGuard with ship-authorized collateral reservations"
```

---

### Task 5: GuardedXYCApp

**Files:**
- Create: `src/GuardedXYCApp.sol`
- Modify: `test/harness/TakerHarness.sol` (add swap entry points)
- Test: `test/GuardedXYC.t.sol`

**Interfaces:**
- Consumes: `AquaAppBase`, `ISolvencyGuard`, `IGuardedXYCCallback`
- Produces: `GuardedXYCApp.Strategy { address maker; address token0; address token1; uint256 feeBps; bytes32 salt; }`; `swapExactIn(Strategy calldata, bool zeroForOne, uint256 amountIn, uint256 amountOutMin, address to, bytes calldata takerData) returns (uint256 amountOut)`; `swapExactOut(Strategy calldata, bool zeroForOne, uint256 amountOut, uint256 amountInMax, address to, bytes calldata takerData) returns (uint256 amountIn)`; `quoteExactIn(Strategy calldata, bool, uint256) view returns (uint256)`; `quoteExactOut(Strategy calldata, bool, uint256) view returns (uint256)`. Constructor `GuardedXYCApp(IAqua aqua, ISolvencyGuard guard)`.

- [ ] **Step 1: Write the failing test**

Create `test/GuardedXYC.t.sol`:

```solidity
// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {ForkBase} from "./ForkBase.sol";
import {TakerHarness} from "./harness/TakerHarness.sol";
import {SolvencyGuard} from "../src/SolvencyGuard.sol";
import {GuardedXYCApp} from "../src/GuardedXYCApp.sol";

contract GuardedXYCTest is ForkBase {
    SolvencyGuard guard;
    GuardedXYCApp xyc;
    TakerHarness taker;
    GuardedXYCApp.Strategy strat;
    bytes32 h;

    function setUp() public {
        _forkAndFund();
        guard = new SolvencyGuard(AQUA);
        xyc = new GuardedXYCApp(AQUA, guard);
        taker = new TakerHarness(AQUA);

        strat = GuardedXYCApp.Strategy({
            maker: maker,
            token0: address(WETH),
            token1: address(USDC),
            feeBps: 30,
            salt: bytes32(uint256(1))
        });
        h = keccak256(abi.encode(strat));

        vm.prank(maker);
        AQUA.ship(address(xyc), abi.encode(strat), _tokens(address(WETH), address(USDC)), _amounts(10 ether, 40_000e6));

        deal(address(USDC), address(taker), 100_000e6);
        deal(address(WETH), address(taker), 100 ether);
    }

    function test_swapExactInMovesRealTokens() public {
        uint256 makerWethBefore = WETH.balanceOf(maker);
        uint256 quoted = xyc.quoteExactIn(strat, false, 4_000e6); // USDC -> WETH

        uint256 out = taker.swapIn(xyc, strat, false, 4_000e6, 0);

        assertEq(out, quoted, "quote must equal execution");
        assertEq(WETH.balanceOf(maker), makerWethBefore - out, "maker's real WETH must fall");
        assertEq(WETH.balanceOf(address(taker)), 100 ether + out);
    }

    function test_quoteRoundsInMakersFavor() public view {
        uint256 out = xyc.quoteExactIn(strat, false, 4_000e6);
        uint256 backIn = xyc.quoteExactOut(strat, false, out);
        assertLe(backIn, 4_000e6 + 1, "exactOut must not undercharge beyond 1 wei of rounding");
    }

    function test_swapUnconstrainedWhenNothingReserved() public {
        assertEq(guard.totalReserved(maker, address(WETH)), 0);
        taker.swapOut(xyc, strat, false, 9 ether, type(uint256).max);
        assertEq(WETH.balanceOf(maker), 1 ether);
    }
}
```

- [ ] **Step 2: Add swap entry points to the harness**

Append these two functions to `TakerHarness` (inside the contract, after the constructor). They exist so tests call `swap` *from a contract*, which the callback pattern requires.

```solidity
    function swapIn(
        GuardedXYCApp app,
        GuardedXYCApp.Strategy calldata s,
        bool zeroForOne,
        uint256 amountIn,
        uint256 amountOutMin
    ) external returns (uint256) {
        return app.swapExactIn(s, zeroForOne, amountIn, amountOutMin, address(this), "");
    }

    function swapOut(
        GuardedXYCApp app,
        GuardedXYCApp.Strategy calldata s,
        bool zeroForOne,
        uint256 amountOut,
        uint256 amountInMax
    ) external returns (uint256) {
        return app.swapExactOut(s, zeroForOne, amountOut, amountInMax, address(this), "");
    }
```

Add the import at the top of `TakerHarness.sol`:

```solidity
import {GuardedXYCApp} from "../../src/GuardedXYCApp.sol";
```

- [ ] **Step 3: Run to confirm failure**

```bash
source .env && forge test --match-contract GuardedXYCTest
```

Expected: FAIL — `src/GuardedXYCApp.sol` does not exist.

- [ ] **Step 4: Implement**

Create `src/GuardedXYCApp.sol`:

```solidity
// SPDX-License-Identifier: LicenseRef-Degensoft-Aqua-Source-1.1
pragma solidity 0.8.30;

/// @custom:license-url https://github.com/1inch/aqua/blob/main/LICENSES/Aqua-Source-1.1.txt
/// @custom:copyright © 2025 Degensoft Ltd
/// @dev Derived from 1inch/aqua@main examples/apps/XYCSwap.sol. The constant
///      product math is unchanged; the additions are the SolvencyGuard
///      post-condition and the renamed callback interface.

import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {IAqua} from "./vendor/IAqua.sol";
import {AquaAppBase} from "./vendor/AquaAppBase.sol";
import {ISolvencyGuard} from "./interfaces/ISolvencyGuard.sol";
import {IGuardedXYCCallback} from "./interfaces/IGuardedXYCCallback.sol";

/// @title GuardedXYCApp
/// @notice Constant-product AMM on Aqua that refuses to pull collateral another
///         strategy has reserved.
contract GuardedXYCApp is AquaAppBase {
    using Math for uint256;

    error InsufficientOutputAmount(uint256 amountOut, uint256 amountOutMin);
    error ExcessiveInputAmount(uint256 amountIn, uint256 amountInMax);

    struct Strategy {
        address maker;
        address token0;
        address token1;
        uint256 feeBps;
        bytes32 salt;
    }

    uint256 internal constant BPS_BASE = 10_000;

    ISolvencyGuard public immutable GUARD;

    constructor(IAqua aqua, ISolvencyGuard guard) AquaAppBase(aqua) {
        GUARD = guard;
    }

    function quoteExactIn(Strategy calldata strategy, bool zeroForOne, uint256 amountIn)
        external view returns (uint256 amountOut)
    {
        bytes32 strategyHash = keccak256(abi.encode(strategy));
        (,, uint256 balanceIn, uint256 balanceOut) = _getInAndOut(strategy, strategyHash, zeroForOne);
        amountOut = _quoteExactIn(strategy, balanceIn, balanceOut, amountIn);
    }

    function quoteExactOut(Strategy calldata strategy, bool zeroForOne, uint256 amountOut)
        external view returns (uint256 amountIn)
    {
        bytes32 strategyHash = keccak256(abi.encode(strategy));
        (,, uint256 balanceIn, uint256 balanceOut) = _getInAndOut(strategy, strategyHash, zeroForOne);
        amountIn = _quoteExactOut(strategy, balanceIn, balanceOut, amountOut);
    }

    function swapExactIn(
        Strategy calldata strategy,
        bool zeroForOne,
        uint256 amountIn,
        uint256 amountOutMin,
        address to,
        bytes calldata takerData
    )
        external
        nonReentrantStrategy(strategy.maker, keccak256(abi.encode(strategy)))
        returns (uint256 amountOut)
    {
        bytes32 strategyHash = keccak256(abi.encode(strategy));
        (address tokenIn, address tokenOut, uint256 balanceIn, uint256 balanceOut) =
            _getInAndOut(strategy, strategyHash, zeroForOne);

        amountOut = _quoteExactIn(strategy, balanceIn, balanceOut, amountIn);
        require(amountOut >= amountOutMin, InsufficientOutputAmount(amountOut, amountOutMin));

        _settle(strategy, strategyHash, tokenIn, tokenOut, amountIn, amountOut, balanceIn, to, takerData);
    }

    function swapExactOut(
        Strategy calldata strategy,
        bool zeroForOne,
        uint256 amountOut,
        uint256 amountInMax,
        address to,
        bytes calldata takerData
    )
        external
        nonReentrantStrategy(strategy.maker, keccak256(abi.encode(strategy)))
        returns (uint256 amountIn)
    {
        bytes32 strategyHash = keccak256(abi.encode(strategy));
        (address tokenIn, address tokenOut, uint256 balanceIn, uint256 balanceOut) =
            _getInAndOut(strategy, strategyHash, zeroForOne);

        amountIn = _quoteExactOut(strategy, balanceIn, balanceOut, amountOut);
        require(amountIn <= amountInMax, ExcessiveInputAmount(amountIn, amountInMax));

        _settle(strategy, strategyHash, tokenIn, tokenOut, amountIn, amountOut, balanceIn, to, takerData);
    }

    /// @dev Pull output, invoke the taker callback, verify the push, then verify
    ///      the maker still covers every reservation. The guard check is LAST
    ///      because push can raise the maker's balance and must be counted.
    function _settle(
        Strategy calldata strategy,
        bytes32 strategyHash,
        address tokenIn,
        address tokenOut,
        uint256 amountIn,
        uint256 amountOut,
        uint256 balanceIn,
        address to,
        bytes calldata takerData
    ) private {
        AQUA.pull(strategy.maker, strategyHash, tokenOut, amountOut, to);

        IGuardedXYCCallback(msg.sender).guardedXYCSwapCallback(
            tokenIn, tokenOut, amountIn, amountOut, strategy.maker, address(this), strategyHash, takerData
        );

        _safeCheckAquaPush(strategy.maker, strategyHash, tokenIn, balanceIn + amountIn);

        // Only tokenOut can breach a reservation: push can only increase tokenIn.
        GUARD.assertSolvent(strategy.maker, tokenOut);
    }

    function _quoteExactIn(
        Strategy calldata strategy,
        uint256 balanceIn,
        uint256 balanceOut,
        uint256 amountIn
    ) internal pure returns (uint256 amountOut) {
        uint256 amountInWithFee = amountIn * (BPS_BASE - strategy.feeBps) / BPS_BASE;
        amountOut = (amountInWithFee * balanceOut) / (balanceIn + amountInWithFee);
    }

    function _quoteExactOut(
        Strategy calldata strategy,
        uint256 balanceIn,
        uint256 balanceOut,
        uint256 amountOut
    ) internal pure returns (uint256 amountIn) {
        uint256 amountOutWithFee = amountOut * BPS_BASE / (BPS_BASE - strategy.feeBps);
        amountIn = (balanceIn * amountOutWithFee).ceilDiv(balanceOut - amountOutWithFee);
    }

    function _getInAndOut(Strategy calldata strategy, bytes32 strategyHash, bool zeroForOne)
        private view
        returns (address tokenIn, address tokenOut, uint256 balanceIn, uint256 balanceOut)
    {
        tokenIn = zeroForOne ? strategy.token0 : strategy.token1;
        tokenOut = zeroForOne ? strategy.token1 : strategy.token0;
        (balanceIn, balanceOut) = AQUA.safeBalances(strategy.maker, address(this), strategyHash, tokenIn, tokenOut);
    }
}
```

- [ ] **Step 5: Run to confirm passing**

```bash
source .env && forge test --match-contract GuardedXYCTest -vv
```

Expected: all 3 PASS.

- [ ] **Step 6: Commit**

```bash
git add src/GuardedXYCApp.sol test/GuardedXYC.t.sol test/harness/TakerHarness.sol
git commit -m "feat: GuardedXYCApp - constant product AMM with solvency post-condition"
```

---

### Task 6: CoveredCallApp

**Files:**
- Create: `src/CoveredCallApp.sol`
- Test: `test/CoveredCall.t.sol`

**Interfaces:**
- Consumes: `AquaAppBase`, `ISolvencyGuard`
- Produces: `CoveredCallApp.Strategy { address maker; address collateral; address strikeAsset; uint256 notional; uint256 strike; uint256 premium; uint40 expiry; bytes32 salt; }`; `CallState { address holder; uint256 outstanding; bool settled; }`; `calls(bytes32) view returns (address,uint256,bool)`; `buy(Strategy calldata)`; `exercise(Strategy calldata, uint256 collateralOut) returns (uint256 amountIn)`; `expire(Strategy calldata)`; `quoteExercise(Strategy calldata, uint256) pure returns (uint256)`. Constructor `CoveredCallApp(IAqua aqua, ISolvencyGuard guard)`.

- [ ] **Step 1: Write the failing tests**

Create `test/CoveredCall.t.sol`:

```solidity
// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {ForkBase} from "./ForkBase.sol";
import {SolvencyGuard} from "../src/SolvencyGuard.sol";
import {CoveredCallApp} from "../src/CoveredCallApp.sol";

contract CoveredCallTest is ForkBase {
    SolvencyGuard guard;
    CoveredCallApp call_;
    CoveredCallApp.Strategy s;
    bytes32 h;

    uint40 expiry;

    function setUp() public {
        _forkAndFund();
        guard = new SolvencyGuard(AQUA);
        call_ = new CoveredCallApp(AQUA, guard);

        expiry = uint40(block.timestamp + 7 days);
        s = CoveredCallApp.Strategy({
            maker: maker,
            collateral: address(WETH),
            strikeAsset: address(USDC),
            notional: 6 ether,
            strike: 4_400e6,
            premium: 300e6,
            expiry: expiry,
            salt: bytes32(uint256(1))
        });
        h = keccak256(abi.encode(s));

        vm.prank(maker);
        AQUA.ship(address(call_), abi.encode(s), _tokens(address(WETH), address(USDC)), _amounts(6 ether, 0));

        vm.prank(buyer);
        USDC.approve(address(call_), type(uint256).max);
    }

    function test_buyTransfersPremiumAndReserves() public {
        uint256 makerUsdcBefore = USDC.balanceOf(maker);

        vm.prank(buyer);
        call_.buy(s);

        assertEq(USDC.balanceOf(maker), makerUsdcBefore + 300e6, "premium to maker's wallet");
        assertEq(guard.totalReserved(maker, address(WETH)), 6 ether);

        (address holder, uint256 outstanding, bool settled) = call_.calls(h);
        assertEq(holder, buyer);
        assertEq(outstanding, 6 ether);
        assertFalse(settled);
    }

    function test_noReservationBeforeSale() public view {
        assertEq(guard.totalReserved(maker, address(WETH)), 0, "unsold call must not constrain anything");
    }

    function test_doubleBuyReverts() public {
        vm.prank(buyer);
        call_.buy(s);
        vm.prank(arber);
        vm.expectRevert(CoveredCallApp.AlreadySold.selector);
        call_.buy(s);
    }

    function test_buyAfterExpiryReverts() public {
        vm.warp(expiry);
        vm.prank(buyer);
        vm.expectRevert(CoveredCallApp.Expired.selector);
        call_.buy(s);
    }

    function test_exerciseDeliversAtStrike() public {
        vm.prank(buyer);
        call_.buy(s);

        uint256 buyerWethBefore = WETH.balanceOf(buyer);
        uint256 makerUsdcBefore = USDC.balanceOf(maker);

        vm.prank(buyer);
        uint256 amountIn = call_.exercise(s, 6 ether);

        assertEq(amountIn, 26_400e6, "6 WETH * 4400 = 26,400 USDC");
        assertEq(WETH.balanceOf(buyer), buyerWethBefore + 6 ether);
        assertEq(USDC.balanceOf(maker), makerUsdcBefore + 26_400e6);
        assertEq(guard.totalReserved(maker, address(WETH)), 0, "full exercise releases");
    }

    function test_exerciseRoundsUpInMakersFavor() public {
        vm.prank(buyer);
        call_.buy(s);
        // 1 wei of WETH at 4400e6/1e18 is a fractional USDC amount; must round UP to 1.
        assertEq(call_.quoteExercise(s, 1), 1, "dust must not be free");
    }

    function test_partialExerciseDecrementsReservation() public {
        vm.prank(buyer);
        call_.buy(s);

        vm.prank(buyer);
        call_.exercise(s, 2 ether);

        assertEq(guard.totalReserved(maker, address(WETH)), 4 ether);
        (, uint256 outstanding,) = call_.calls(h);
        assertEq(outstanding, 4 ether);
    }

    function test_exerciseByNonHolderReverts() public {
        vm.prank(buyer);
        call_.buy(s);
        vm.prank(arber);
        vm.expectRevert(CoveredCallApp.NotHolder.selector);
        call_.exercise(s, 1 ether);
    }

    function test_exerciseAboveOutstandingReverts() public {
        vm.prank(buyer);
        call_.buy(s);
        vm.prank(buyer);
        vm.expectRevert(
            abi.encodeWithSelector(CoveredCallApp.ExceedsOutstanding.selector, 7 ether, 6 ether)
        );
        call_.exercise(s, 7 ether);
    }

    function test_exerciseAfterExpiryReverts() public {
        vm.prank(buyer);
        call_.buy(s);
        vm.warp(expiry);
        vm.prank(buyer);
        vm.expectRevert(CoveredCallApp.Expired.selector);
        call_.exercise(s, 1 ether);
    }

    function test_expireReleasesReservation() public {
        vm.prank(buyer);
        call_.buy(s);
        vm.warp(expiry);

        call_.expire(s);

        assertEq(guard.totalReserved(maker, address(WETH)), 0);
        (, uint256 outstanding, bool settled) = call_.calls(h);
        assertEq(outstanding, 0);
        assertTrue(settled);
    }

    function test_expireBeforeExpiryReverts() public {
        vm.prank(buyer);
        call_.buy(s);
        vm.expectRevert(CoveredCallApp.NotYetExpired.selector);
        call_.expire(s);
    }

    function test_expireUnsoldCallReverts() public {
        vm.warp(expiry);
        vm.expectRevert(CoveredCallApp.NotSold.selector);
        call_.expire(s);
    }

    function test_buyWithInsufficientShippedCollateralReverts() public {
        CoveredCallApp.Strategy memory big = s;
        big.notional = 100 ether;
        big.salt = bytes32(uint256(2));

        vm.prank(maker);
        AQUA.ship(address(call_), abi.encode(big), _tokens(address(WETH), address(USDC)), _amounts(1 ether, 0));

        vm.prank(buyer);
        vm.expectRevert(
            abi.encodeWithSelector(CoveredCallApp.InsufficientShippedCollateral.selector, 1 ether, 100 ether)
        );
        call_.buy(big);
    }
}
```

- [ ] **Step 2: Run to confirm failure**

```bash
source .env && forge test --match-contract CoveredCallTest
```

Expected: FAIL — `src/CoveredCallApp.sol` does not exist.

- [ ] **Step 3: Implement**

Create `src/CoveredCallApp.sol`:

```solidity
// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {IAqua} from "./vendor/IAqua.sol";
import {AquaAppBase} from "./vendor/AquaAppBase.sol";
import {ISolvencyGuard} from "./interfaces/ISolvencyGuard.sol";

/// @title CoveredCallApp
/// @notice A covered call written against collateral that stays in the maker's
///         wallet and may simultaneously back other Aqua strategies.
/// @dev No taker callback and no reentrancy lock are needed: unlike the AMM leg,
///      this app collects payment BEFORE delivering collateral, so there is no
///      window in which the maker is exposed.
contract CoveredCallApp is AquaAppBase {
    using SafeERC20 for IERC20;
    using Math for uint256;

    error AlreadySold();
    error AlreadySettled();
    error NotHolder();
    error NotSold();
    error Expired();
    error NotYetExpired();
    error ZeroAmount();
    error ExceedsOutstanding(uint256 requested, uint256 outstanding);
    error InsufficientShippedCollateral(uint256 shipped, uint256 notional);

    event Sold(bytes32 indexed strategyHash, address indexed holder, uint256 notional, uint256 premium);
    event Exercised(bytes32 indexed strategyHash, address indexed holder, uint256 collateralOut, uint256 amountIn);
    event Settled(bytes32 indexed strategyHash, uint256 releasedCollateral);

    struct Strategy {
        address maker;
        address collateral;
        address strikeAsset;
        uint256 notional;
        uint256 strike;      // strikeAsset units per 1e18 collateral units
        uint256 premium;     // strikeAsset units, total, for the full notional
        uint40 expiry;
        bytes32 salt;
    }

    struct CallState {
        address holder;
        uint256 outstanding;
        bool settled;
    }

    uint256 private constant _ONE = 1e18;

    ISolvencyGuard public immutable GUARD;

    mapping(bytes32 strategyHash => CallState) public calls;

    constructor(IAqua aqua, ISolvencyGuard guard) AquaAppBase(aqua) {
        GUARD = guard;
    }

    function hashStrategy(Strategy calldata strategy) public pure returns (bytes32) {
        return keccak256(abi.encode(strategy));
    }

    /// @notice Strike cost for `collateralOut`, rounded UP so dust is never free.
    function quoteExercise(Strategy calldata strategy, uint256 collateralOut)
        public pure returns (uint256 amountIn)
    {
        amountIn = (collateralOut * strategy.strike).ceilDiv(_ONE);
    }

    /// @notice Buy the call. Pays `premium` to the maker and reserves the
    ///         collateral so no other guard-aware strategy can spend it.
    function buy(Strategy calldata strategy) external {
        bytes32 strategyHash = keccak256(abi.encode(strategy));
        require(block.timestamp < strategy.expiry, Expired());
        require(strategy.notional > 0, ZeroAmount());

        CallState storage state = calls[strategyHash];
        require(state.holder == address(0), AlreadySold());

        (uint248 shipped,) = AQUA.rawBalances(strategy.maker, address(this), strategyHash, strategy.collateral);
        require(shipped >= strategy.notional, InsufficientShippedCollateral(shipped, strategy.notional));

        state.holder = msg.sender;
        state.outstanding = strategy.notional;

        GUARD.reserve(strategy.maker, strategyHash, strategy.collateral, strategy.notional);

        IERC20(strategy.strikeAsset).safeTransferFrom(msg.sender, strategy.maker, strategy.premium);

        emit Sold(strategyHash, msg.sender, strategy.notional, strategy.premium);
    }

    /// @notice Exercise all or part of the call at the strike price.
    /// @dev Ordering is load-bearing. The reservation is decremented BEFORE the
    ///      pull, so the wallet balance and totalReserved fall together and the
    ///      solvency invariant holds at every intermediate point.
    function exercise(Strategy calldata strategy, uint256 collateralOut)
        external returns (uint256 amountIn)
    {
        bytes32 strategyHash = keccak256(abi.encode(strategy));
        CallState storage state = calls[strategyHash];

        require(msg.sender == state.holder, NotHolder());
        require(block.timestamp < strategy.expiry, Expired());
        require(collateralOut > 0, ZeroAmount());
        require(collateralOut <= state.outstanding, ExceedsOutstanding(collateralOut, state.outstanding));

        amountIn = (collateralOut * strategy.strike).ceilDiv(_ONE);

        uint256 remaining = state.outstanding - collateralOut;
        state.outstanding = remaining;

        // 1. Give up the claim on the collateral before taking it.
        if (remaining == 0) {
            state.settled = true;
            GUARD.release(strategy.maker, strategyHash, strategy.collateral);
        } else {
            GUARD.decrease(strategy.maker, strategyHash, strategy.collateral, collateralOut);
        }

        // 2. Collect payment. Aqua.push transfers from msg.sender, so this app
        //    must hold the tokens and push them itself.
        IERC20(strategy.strikeAsset).safeTransferFrom(msg.sender, address(this), amountIn);
        IERC20(strategy.strikeAsset).forceApprove(address(AQUA), amountIn);
        AQUA.push(strategy.maker, address(this), strategyHash, strategy.strikeAsset, amountIn);

        // 3. Deliver.
        AQUA.pull(strategy.maker, strategyHash, strategy.collateral, collateralOut, msg.sender);

        emit Exercised(strategyHash, msg.sender, collateralOut, amountIn);
    }

    /// @notice Release the reservation once the call has expired unexercised.
    ///         Permissionless: anyone may clean up, the outcome is fixed.
    function expire(Strategy calldata strategy) external {
        bytes32 strategyHash = keccak256(abi.encode(strategy));
        CallState storage state = calls[strategyHash];

        require(block.timestamp >= strategy.expiry, NotYetExpired());
        require(state.holder != address(0), NotSold());
        require(!state.settled, AlreadySettled());

        uint256 released = state.outstanding;
        state.outstanding = 0;
        state.settled = true;

        GUARD.release(strategy.maker, strategyHash, strategy.collateral);

        emit Settled(strategyHash, released);
    }
}
```

- [ ] **Step 4: Run to confirm passing**

```bash
source .env && forge test --match-contract CoveredCallTest -vv
```

Expected: all 14 PASS.

- [ ] **Step 5: Commit**

```bash
git add src/CoveredCallApp.sol test/CoveredCall.t.sol
git commit -m "feat: CoveredCallApp - sell, exercise, and expire a covered call"
```

---

### Task 7: Cross-leg solvency — the core claim

This is the task the project exists for. Every test here spans both apps.

**Files:**
- Test: `test/Solvency.t.sol`

**Interfaces:**
- Consumes: everything from Tasks 4–6
- Produces: nothing consumed downstream

- [ ] **Step 1: Write the tests**

Create `test/Solvency.t.sol`:

```solidity
// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {ForkBase} from "./ForkBase.sol";
import {TakerHarness} from "./harness/TakerHarness.sol";
import {SolvencyGuard} from "../src/SolvencyGuard.sol";
import {ISolvencyGuard} from "../src/interfaces/ISolvencyGuard.sol";
import {CoveredCallApp} from "../src/CoveredCallApp.sol";
import {GuardedXYCApp} from "../src/GuardedXYCApp.sol";

/// @notice The maker's 10 WETH backs BOTH legs at once:
///   AMM leg  ships 10 WETH + 40k USDC  (implied 4000 USDC/WETH)
///   Call leg ships  6 WETH             (strike 4400, premium 300 USDC)
/// 16 virtual WETH against 10 real WETH.
contract SolvencyTest is ForkBase {
    SolvencyGuard guard;
    CoveredCallApp call_;
    GuardedXYCApp xyc;
    TakerHarness taker;

    CoveredCallApp.Strategy cs;
    GuardedXYCApp.Strategy xs;
    uint40 expiry;

    function setUp() public {
        _forkAndFund();
        guard = new SolvencyGuard(AQUA);
        call_ = new CoveredCallApp(AQUA, guard);
        xyc = new GuardedXYCApp(AQUA, guard);
        taker = new TakerHarness(AQUA);

        expiry = uint40(block.timestamp + 7 days);

        cs = CoveredCallApp.Strategy({
            maker: maker,
            collateral: address(WETH),
            strikeAsset: address(USDC),
            notional: 6 ether,
            strike: 4_400e6,
            premium: 300e6,
            expiry: expiry,
            salt: bytes32(uint256(1))
        });

        xs = GuardedXYCApp.Strategy({
            maker: maker,
            token0: address(WETH),
            token1: address(USDC),
            feeBps: 30,
            salt: bytes32(uint256(1))
        });

        vm.startPrank(maker);
        AQUA.ship(address(call_), abi.encode(cs), _tokens(address(WETH), address(USDC)), _amounts(6 ether, 0));
        AQUA.ship(address(xyc), abi.encode(xs), _tokens(address(WETH), address(USDC)), _amounts(10 ether, 40_000e6));
        vm.stopPrank();

        vm.prank(buyer);
        USDC.approve(address(call_), type(uint256).max);

        deal(address(USDC), address(taker), 500_000e6);
        deal(address(WETH), address(taker), 100 ether);
    }

    function _sellTheCall() internal {
        vm.prank(buyer);
        call_.buy(cs);
    }

    function test_ammFreeWhenCallUnsold() public {
        assertEq(guard.totalReserved(maker, address(WETH)), 0);
        taker.swapOut(xyc, xs, false, 9 ether, type(uint256).max);
        assertEq(WETH.balanceOf(maker), 1 ether, "no obligation means no constraint");
    }

    function test_headroomAfterSaleIsBalanceMinusNotional() public {
        _sellTheCall();
        assertEq(guard.headroom(maker, address(WETH)), 4 ether, "10 real - 6 reserved");
    }

    function test_ammAllowedUpToExactHeadroom() public {
        _sellTheCall();
        taker.swapOut(xyc, xs, false, 4 ether, type(uint256).max);

        assertEq(WETH.balanceOf(maker), 6 ether);
        assertEq(guard.headroom(maker, address(WETH)), 0, "boundary reached exactly");
    }

    function test_ammRevertsWhenPullBreaksReservation() public {
        _sellTheCall();
        taker.swapOut(xyc, xs, false, 4 ether, type(uint256).max);

        vm.expectRevert(
            abi.encodeWithSelector(
                ISolvencyGuard.InsufficientHeadroom.selector, maker, address(WETH), 5 ether, 6 ether
            )
        );
        taker.swapOut(xyc, xs, false, 1 ether, type(uint256).max);
    }

    function test_ammAllowedWhenPushGrowsHeadroom() public {
        _sellTheCall();
        taker.swapOut(xyc, xs, false, 4 ether, type(uint256).max);
        assertEq(guard.headroom(maker, address(WETH)), 0);

        // Selling WETH to the maker raises their balance and restores headroom.
        taker.swapIn(xyc, xs, true, 2 ether, 0);

        assertEq(WETH.balanceOf(maker), 8 ether);
        assertEq(guard.headroom(maker, address(WETH)), 2 ether, "the leg earns its way back");

        taker.swapOut(xyc, xs, false, 2 ether, type(uint256).max);
        assertEq(WETH.balanceOf(maker), 6 ether);
    }

    /// @notice The whole point: the option is honored even with the AMM leg
    ///         drawn all the way down to the reservation boundary.
    function test_exerciseSucceedsAfterAmmDrainedToReservation() public {
        _sellTheCall();
        taker.swapOut(xyc, xs, false, 4 ether, type(uint256).max);
        assertEq(WETH.balanceOf(maker), 6 ether, "exactly the reservation remains");

        uint256 buyerWethBefore = WETH.balanceOf(buyer);

        vm.prank(buyer);
        uint256 paid = call_.exercise(cs, 6 ether);

        assertEq(paid, 26_400e6);
        assertEq(WETH.balanceOf(buyer), buyerWethBefore + 6 ether, "option honored in full");
        assertEq(WETH.balanceOf(maker), 0);
        assertEq(guard.totalReserved(maker, address(WETH)), 0);
    }

    function test_expireRestoresFullAmmHeadroom() public {
        _sellTheCall();
        assertEq(guard.headroom(maker, address(WETH)), 4 ether);

        vm.warp(expiry);
        call_.expire(cs);

        assertEq(guard.headroom(maker, address(WETH)), 10 ether);
        taker.swapOut(xyc, xs, false, 9 ether, type(uint256).max);
        assertEq(WETH.balanceOf(maker), 1 ether);
    }

    /// @notice Both income streams on the same 10 WETH.
    function test_makerEarnsPremiumAndSpreadOnSameCollateral() public {
        uint256 usdcBefore = USDC.balanceOf(maker);

        _sellTheCall();
        assertEq(USDC.balanceOf(maker), usdcBefore + 300e6, "premium");

        // Round trip through the AMM leg leaves the fee behind.
        uint256 wethBefore = WETH.balanceOf(maker);
        taker.swapOut(xyc, xs, false, 2 ether, type(uint256).max);
        taker.swapIn(xyc, xs, true, 2 ether, 0);

        assertEq(WETH.balanceOf(maker), wethBefore, "WETH round-tripped");
        assertGt(USDC.balanceOf(maker), usdcBefore + 300e6, "premium AND spread");
    }
}
```

- [ ] **Step 2: Run**

```bash
source .env && forge test --match-contract SolvencyTest -vvv
```

Expected: all 8 PASS.

If `test_ammRevertsWhenPullBreaksReservation` fails with a different balance than `5 ether` in the revert data, the AMM `swapExactOut` fee rounding changed the maker's WETH by a wei. Read the actual value from the failure output and correct the expectation — do **not** loosen the assertion to a bare `vm.expectRevert()`, the exact numbers are the evidence.

- [ ] **Step 3: Commit**

```bash
git add test/Solvency.t.sol
git commit -m "test: cross-leg solvency - guard binds, leg recovers, option honored"
```

---

### Task 8: Aqua semantics regression tests

Locks in the four protocol behaviors discovered during design, so a future change to our ship/dock helpers can't silently violate them.

**Files:**
- Test: `test/AquaSemantics.t.sol`

**Interfaces:**
- Consumes: `ForkBase`, `IAqua`
- Produces: nothing

- [ ] **Step 1: Write the tests**

Create `test/AquaSemantics.t.sol`:

```solidity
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
```

- [ ] **Step 2: Run**

```bash
source .env && forge test --match-contract AquaSemanticsTest -vv
```

Expected: all 5 PASS.

- [ ] **Step 3: Commit**

```bash
git add test/AquaSemantics.t.sol
git commit -m "test: pin Aqua ship/dock/immutability semantics"
```

---

### Task 9: Solvency invariant fuzz

**Files:**
- Create: `test/invariant/SolvencyHandler.sol`, `test/invariant/SolvencyInvariant.t.sol`

**Interfaces:**
- Consumes: everything from Tasks 4–6
- Produces: nothing

- [ ] **Step 1: Write the handler**

Create `test/invariant/SolvencyHandler.sol`:

```solidity
// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Test} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {TakerHarness} from "../harness/TakerHarness.sol";
import {CoveredCallApp} from "../../src/CoveredCallApp.sol";
import {GuardedXYCApp} from "../../src/GuardedXYCApp.sol";

/// @dev Drives both legs with bounded random actions. Every call is wrapped in
///      try/catch: reverts are legitimate outcomes (that IS the guard working),
///      the invariant is what must never break.
contract SolvencyHandler is Test {
    CoveredCallApp public call_;
    GuardedXYCApp public xyc;
    TakerHarness public taker;
    address public buyer;

    CoveredCallApp.Strategy internal cs;
    GuardedXYCApp.Strategy internal xs;

    uint256 public ghostReverts;

    constructor(
        CoveredCallApp c,
        GuardedXYCApp x,
        TakerHarness t,
        address b,
        CoveredCallApp.Strategy memory cs_,
        GuardedXYCApp.Strategy memory xs_
    ) {
        call_ = c;
        xyc = x;
        taker = t;
        buyer = b;
        cs = cs_;
        xs = xs_;
    }

    function ammPullWeth(uint256 amountOut) external {
        amountOut = bound(amountOut, 1, 9 ether);
        try taker.swapOut(xyc, xs, false, amountOut, type(uint256).max) {} catch { ghostReverts++; }
    }

    function ammPushWeth(uint256 amountIn) external {
        amountIn = bound(amountIn, 1, 5 ether);
        try taker.swapIn(xyc, xs, true, amountIn, 0) {} catch { ghostReverts++; }
    }

    function buyCall() external {
        vm.prank(buyer);
        try call_.buy(cs) {} catch { ghostReverts++; }
    }

    function exerciseCall(uint256 collateralOut) external {
        collateralOut = bound(collateralOut, 1, 6 ether);
        vm.prank(buyer);
        try call_.exercise(cs, collateralOut) {} catch { ghostReverts++; }
    }

    function warpForward(uint256 dt) external {
        vm.warp(block.timestamp + bound(dt, 1, 3 days));
    }

    function expireCall() external {
        try call_.expire(cs) {} catch { ghostReverts++; }
    }
}
```

- [ ] **Step 2: Write the invariant test**

Create `test/invariant/SolvencyInvariant.t.sol`:

```solidity
// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {console2} from "forge-std/Test.sol";
import {ForkBase} from "../ForkBase.sol";
import {TakerHarness} from "../harness/TakerHarness.sol";
import {SolvencyGuard} from "../../src/SolvencyGuard.sol";
import {CoveredCallApp} from "../../src/CoveredCallApp.sol";
import {GuardedXYCApp} from "../../src/GuardedXYCApp.sol";
import {SolvencyHandler} from "./SolvencyHandler.sol";

contract SolvencyInvariantTest is ForkBase {
    SolvencyGuard guard;
    CoveredCallApp call_;
    GuardedXYCApp xyc;
    TakerHarness taker;
    SolvencyHandler handler;

    function setUp() public {
        _forkAndFund();
        guard = new SolvencyGuard(AQUA);
        call_ = new CoveredCallApp(AQUA, guard);
        xyc = new GuardedXYCApp(AQUA, guard);
        taker = new TakerHarness(AQUA);

        CoveredCallApp.Strategy memory cs = CoveredCallApp.Strategy({
            maker: maker,
            collateral: address(WETH),
            strikeAsset: address(USDC),
            notional: 6 ether,
            strike: 4_400e6,
            premium: 300e6,
            expiry: uint40(block.timestamp + 7 days),
            salt: bytes32(uint256(1))
        });

        GuardedXYCApp.Strategy memory xs = GuardedXYCApp.Strategy({
            maker: maker,
            token0: address(WETH),
            token1: address(USDC),
            feeBps: 30,
            salt: bytes32(uint256(1))
        });

        vm.startPrank(maker);
        AQUA.ship(address(call_), abi.encode(cs), _tokens(address(WETH), address(USDC)), _amounts(6 ether, 0));
        AQUA.ship(address(xyc), abi.encode(xs), _tokens(address(WETH), address(USDC)), _amounts(10 ether, 40_000e6));
        vm.stopPrank();

        vm.prank(buyer);
        USDC.approve(address(call_), type(uint256).max);
        deal(address(USDC), buyer, 1_000_000e6);
        deal(address(USDC), address(taker), 5_000_000e6);
        deal(address(WETH), address(taker), 1_000 ether);

        handler = new SolvencyHandler(call_, xyc, taker, buyer, cs, xs);
        targetContract(address(handler));
    }

    /// @notice The single claim this project makes.
    function invariant_walletCoversReservations() public view {
        assertGe(
            WETH.balanceOf(maker),
            guard.totalReserved(maker, address(WETH)),
            "maker's wallet must always cover every WETH reservation"
        );
    }

    function invariant_callLoggerSanity() public view {
        console2.log("handled reverts", handler.ghostReverts());
    }
}
```

- [ ] **Step 3: Configure and run**

Add to `foundry.toml`:

```toml
[invariant]
runs = 64
depth = 32
fail_on_revert = false
```

Then:

```bash
source .env && forge test --match-contract SolvencyInvariantTest -vv
```

Expected: PASS. Fork-based invariant runs are slow — if this exceeds a few minutes, lower `runs` to 24. Do not lower it to the point where fewer than ~500 total calls execute; the invariant is only meaningful if the handler actually reaches the boundary.

- [ ] **Step 4: Commit**

```bash
git add test/invariant foundry.toml
git commit -m "test: actor-based fuzz for the wallet-covers-reservations invariant"
```

---

### Task 10: Demo script

**Files:**
- Create: `script/Demo.s.sol`

**Interfaces:**
- Consumes: everything
- Produces: nothing

- [ ] **Step 1: Write the script**

Create `script/Demo.s.sol`:

```solidity
// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Script, console2} from "forge-std/Script.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IAqua} from "../src/vendor/IAqua.sol";
import {SolvencyGuard} from "../src/SolvencyGuard.sol";
import {CoveredCallApp} from "../src/CoveredCallApp.sol";
import {GuardedXYCApp} from "../src/GuardedXYCApp.sol";
import {TakerHarness} from "../test/harness/TakerHarness.sol";

/// @notice Narrated end-to-end demo. Run against a fork:
///   source .env && forge script script/Demo.s.sol --fork-url $ETH_RPC_URL -vv
contract Demo is Script {
    // TODO-TASK1: same address resolved in Task 1
    IAqua constant AQUA = IAqua(0x1111113CcF1426a8e30E2bfF5E005D929bF6a90a);
    IERC20 constant WETH = IERC20(0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2);
    IERC20 constant USDC = IERC20(0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48);

    address maker = makeAddr("maker");
    address buyer = makeAddr("buyer");

    function _log(string memory label) internal view {
        console2.log(
            string.concat(
                label,
                "  WETH=", vm.toString(WETH.balanceOf(maker) / 1e14),
                "e-4  USDC=", vm.toString(USDC.balanceOf(maker) / 1e6)
            )
        );
    }

    function run() external {
        SolvencyGuard guard = new SolvencyGuard(AQUA);
        CoveredCallApp call_ = new CoveredCallApp(AQUA, guard);
        GuardedXYCApp xyc = new GuardedXYCApp(AQUA, guard);
        TakerHarness taker = new TakerHarness(AQUA);

        deal(address(WETH), maker, 10 ether);
        deal(address(USDC), maker, 50_000e6);
        deal(address(USDC), buyer, 100_000e6);
        deal(address(USDC), address(taker), 500_000e6);
        deal(address(WETH), address(taker), 100 ether);

        vm.startPrank(maker);
        WETH.approve(address(AQUA), type(uint256).max);
        USDC.approve(address(AQUA), type(uint256).max);
        vm.stopPrank();

        CoveredCallApp.Strategy memory cs = CoveredCallApp.Strategy({
            maker: maker, collateral: address(WETH), strikeAsset: address(USDC),
            notional: 6 ether, strike: 4_400e6, premium: 300e6,
            expiry: uint40(block.timestamp + 7 days), salt: bytes32(uint256(1))
        });
        GuardedXYCApp.Strategy memory xs = GuardedXYCApp.Strategy({
            maker: maker, token0: address(WETH), token1: address(USDC),
            feeBps: 30, salt: bytes32(uint256(1))
        });

        address[] memory tokens = new address[](2);
        tokens[0] = address(WETH);
        tokens[1] = address(USDC);
        uint256[] memory callAmts = new uint256[](2);
        callAmts[0] = 6 ether;
        uint256[] memory xycAmts = new uint256[](2);
        xycAmts[0] = 10 ether;
        xycAmts[1] = 40_000e6;

        console2.log("=== 1. maker ships BOTH legs from ONE wallet balance ===");
        _log("before ship");
        vm.startPrank(maker);
        AQUA.ship(address(call_), abi.encode(cs), tokens, callAmts);
        AQUA.ship(address(xyc), abi.encode(xs), tokens, xycAmts);
        vm.stopPrank();
        _log("after  ship");
        console2.log("16 virtual WETH allocated against 10 real WETH. Tokens never moved.");
        console2.log("reserved:", guard.totalReserved(maker, address(WETH)) / 1e14, "e-4 -- unsold call constrains nothing");

        console2.log("");
        console2.log("=== 2. buyer purchases the 4400 call for 300 USDC ===");
        vm.startPrank(buyer);
        USDC.approve(address(call_), type(uint256).max);
        call_.buy(cs);
        vm.stopPrank();
        _log("after  buy ");
        console2.log("reserved:", guard.totalReserved(maker, address(WETH)) / 1e14, "e-4");
        console2.log("headroom:", guard.headroom(maker, address(WETH)) / 1e14, "e-4 -- AMM leg still live");

        console2.log("");
        console2.log("=== 3. AMM leg trades inside its headroom ===");
        taker.swapOut(xyc, xs, false, 4 ether, type(uint256).max);
        _log("after  AMM ");
        console2.log("headroom:", guard.headroom(maker, address(WETH)) / 1e14, "e-4 -- at the boundary");

        console2.log("");
        console2.log("=== 4. one more WETH would break the option. Guard refuses. ===");
        try taker.swapOut(xyc, xs, false, 1 ether, type(uint256).max) {
            console2.log("!!! UNEXPECTED: the guard did not bite");
        } catch {
            console2.log("REVERTED as designed -- collateral is protected");
        }

        console2.log("");
        console2.log("=== 5. buyer exercises. Honored in full. ===");
        vm.prank(buyer);
        uint256 paid = call_.exercise(cs, 6 ether);
        _log("after  exer");
        console2.log("buyer paid USDC:", paid / 1e6);
        console2.log("");
        console2.log("Maker earned the 300 USDC premium AND the AMM spread,");
        console2.log("both on the same 10 WETH, with the sold call never at risk.");
    }
}
```

- [ ] **Step 2: Run it**

```bash
source .env && forge script script/Demo.s.sol --fork-url $ETH_RPC_URL -vv
```

Expected: the five sections print in order, section 4 prints `REVERTED as designed`, and section 5 shows the buyer receiving 6 WETH.

- [ ] **Step 3: Commit**

```bash
git add script/Demo.s.sol
git commit -m "feat: narrated end-to-end demo script"
```

---

### Task 11: README and full-suite verification

**Files:**
- Create: `README.md`
- Test: whole suite

**Interfaces:**
- Consumes: everything
- Produces: nothing

- [ ] **Step 1: Run the complete suite**

```bash
source .env && forge test -vv
```

Expected: every test passes. Record the exact counts — they go in the README. If anything fails, fix it before writing the README; do not document a suite that does not pass.

- [ ] **Step 2: Write the README**

Create `README.md`. Replace the bracketed counts with the real numbers from Step 1, and the address with the one resolved in Task 1.

````markdown
# Shared-Collateral Covered Call on Aqua

One wallet balance backing two positions at once: a constant-product AMM leg and
a sold covered call — with a guard that keeps the option honorable no matter how
the AMM trades.

## The idea

`Aqua.pull()` is one line:

```solidity
IERC20(token).safeTransferFrom(maker, to, amount);
```

Aqua never checks the maker can cover it. So allocating 16 virtual WETH against
10 real WETH is already permitted — and already fails, as an opaque ERC20 revert
decided by whichever taker arrives first.

`SolvencyGuard` turns that race into an explicit reservation with defined
precedence. The maker sells a call against collateral that keeps earning AMM
fees, and the option is honored regardless.

## How it works

```
maker wallet: 10 WETH          (one approval, tokens never leave)

  ship → CoveredCallApp    6 WETH   strike 4400, premium 300 USDC, +7d
  ship → GuardedXYCApp    10 WETH + 40k USDC   (implied 4000)
         16 virtual WETH against 10 real

  buy()  → 300 USDC premium, reserve 6 WETH → headroom 4 WETH
  AMM sells 4 WETH                          → headroom 0
  AMM sells 1 more                          → REVERT
  AMM buys  2 WETH                          → headroom 2, leg alive again
  exercise(6 WETH)                          → HONORED
```

The reservation blocks one direction and leaves the other open, so the AMM leg
can earn its way back into headroom. That asymmetry is the product.

## Contracts

| Contract | Role |
|---|---|
| `SolvencyGuard` | reservations keyed by `(maker, token, app, strategyHash)` |
| `CoveredCallApp` | sell / exercise / expire; reserves on `buy()` |
| `GuardedXYCApp` | constant-product AMM with a solvency post-condition |

The guard has **no owner, no allowlist, no upgrade key**. `ship()` is the
authorization: an app may only reserve what the maker shipped to that app, for
that strategy, verified against Aqua on every call.

## Trust assumptions

Stated plainly rather than buried:

1. **The guarantee only covers guard-aware apps.** A maker who also ships to an
   unguarded third-party app can still be drained below the reservation. The
   guard binds code that opts in; it cannot bind code that ignores it.
2. **An app the maker ships to could reserve and never release**, griefing their
   other strategies. Bounded by what was shipped to that app.

## Running

```bash
cp .env.example .env      # add any mainnet RPC
forge test -vv            # full suite, pinned mainnet fork
forge script script/Demo.s.sol --fork-url $ETH_RPC_URL -vv
```

Tests run against the **real deployed Aqua** at `<ADDRESS>`, not a mock.

## Notes on Aqua

Four behaviors found by reading the source, each pinned by a test in
`test/AquaSemantics.t.sol`:

- Swaps are **flash-callback**: output is pulled first, then the taker's callback
  must `push`. Since `push` transfers from `msg.sender`, **an EOA taker cannot
  swap** — takers must be contracts.
- `push` requires the strategy be active *for that token*, so the call leg must
  ship `[WETH, USDC]` with `[notional, 0]` even though it never holds USDC.
- `dock()` is **terminal** for a `strategyHash` — it sets `tokensCount` to `0xff`,
  not `0`, and `ship` requires `0`. Re-parameterizing needs a new `salt`.
- `dock` must close **every** token in one call.

`CoveredCallApp` avoids the callback entirely by collecting payment before
delivering collateral, so it needs neither a reentrancy lock nor a taker contract.

## Test coverage

- `SolvencyGuard.t.sol` — [N] tests, reservation accounting and authorization
- `CoveredCall.t.sol` — [N] tests, option mechanics
- `Solvency.t.sol` — [N] tests, the cross-leg claims
- `AquaSemantics.t.sol` — [N] tests, protocol behavior regressions
- `SolvencyInvariant.t.sol` — actor-based fuzz on the core invariant

## License

Original code is MIT. Files derived from `1inch/aqua` retain
`LicenseRef-Degensoft-Aqua-Source-1.1` and the Degensoft copyright notice —
Aqua is source-available, not open source, and this repo does not relicense it.
````

- [ ] **Step 3: Verify the README claims**

```bash
source .env && forge test --summary
```

Confirm each per-file count in the README matches. Fix any that drifted.

- [ ] **Step 4: Commit**

```bash
git add README.md
git commit -m "docs: README with architecture, trust assumptions, and Aqua findings"
```

---

## Deferred: Phases 2 and 3

Not planned in detail — they are stretch goals and Phase 1 does not depend on
them. Re-enter brainstorming before starting either.

**Phase 2 (SwapVM opcodes)** carries a known high risk: a reservation makes the
effective swap curve state-dependent in a way that may violate SwapVM's
additivity invariant (`swap(A) + swap(B) < swap(A+B)`), because splitting a trade
around the reservation boundary is not equivalent to one combined trade. This
phase may correctly end in a written finding rather than green tests.

**Phase 3 (UI)** — two legs, live headroom, exercise button.

---

## Self-Review

**Spec coverage.** Every spec section maps to a task: guard architecture and
authorization → Task 4; call mechanics → Task 6; AMM leg → Task 5; the invariant
→ Tasks 4, 7, 9; the six lifecycle stages → Task 7 and Task 10; all twelve
error-handling rows → Tasks 4, 6, 7, 8; the four Aqua findings → Task 8; Phase 0
→ Tasks 1–2; demo → Task 10; trust assumptions and licensing → Task 11.

**Two spec items deliberately dropped as YAGNI**, both noted here so the omission
is a decision rather than a gap:

- The spec listed `test_ammFree_whenCallUnsold` under Solvency *and* implied a
  separate "no reservation before sale" check under option mechanics. These are
  the same assertion; it appears once in each file
  (`test_noReservationBeforeSale`, `test_ammFreeWhenCallUnsold`) because they
  assert different consequences of it.
- The spec's `reservationOf` was specified but had no consumer. It is retained —
  tests use it to prove per-app isolation in `test_onlyCreatingAppCanRelease`.

**Type consistency.** `strategyHash` is `bytes32` throughout. `rawBalances`
returns `(uint248, uint8)` and is destructured as `uint248` in `SolvencyGuard`
and `CoveredCallApp`, and widened to `uint256` in `AquaAppBase._safeCheckAquaPush`
— matching Aqua's own `AquaApp.sol:66`. Guard method names are identical across
interface, implementation, and all call sites: `reserve`, `decrease`, `release`,
`assertSolvent`, `totalReserved`, `reservationOf`, `headroom`. The callback is
`guardedXYCSwapCallback` in the interface, the harness, and `GuardedXYCApp._settle`.
`TakerHarness.swapIn`/`swapOut` are named consistently in Tasks 5, 7, 9, and 10.

**Known placeholders requiring Task 1 output.** `AQUA_ADDRESS` and `FORK_BLOCK`
in `test/ForkBase.sol`, and the address in `script/Demo.s.sol`, are marked
`TODO-TASK1`. These are not plan failures — they are values only the Phase 0
probe can produce, and Task 1 Step 6 explicitly directs the implementer to record
and substitute them. **`FORK_BLOCK = 0` must not survive into the final commit**;
a non-deterministic fork block makes every numeric assertion in Task 7 unstable.
