# Yield-Bearing Collateral Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Prove that real Aave v3 aToken collateral, backing a covered call and an AMM on one Aqua balance, keeps earning yield that automatically expands the guard's trading headroom — with our contracts unchanged.

**Architecture:** Mainnet-fork tests. Fund the maker with real `aEthWETH` by supplying WETH to the Aave v3 Pool, ship it to both legs (`CoveredCallApp` + `GuardedXYCApp`), sell the call, `vm.warp` to accrue genuine Aave interest, and assert `SolvencyGuard.headroom` grew by the accrued amount and that the AMM can then pull the extra while the option is still exercised in full.

**Tech Stack:** Solidity 0.8.30, Foundry mainnet fork, real Aave v3 (Pool + aEthWETH), the existing (unchanged) `SolvencyGuard`/`CoveredCallApp`/`GuardedXYCApp`/`TakerHarness`.

## Global Constraints

- Solidity exactly `0.8.30`; `evm_version = "cancun"`.
- **No changes to `src/` protocol contracts.** They are token-agnostic; aEthWETH is used as a drop-in ERC20 collateral. This sub-project is tests + demo only.
- Mainnet fork only (aTokens don't exist on Sepolia). No Sepolia broadcast in B.
- Rounding/behavior of the guard, call, and AMM are unchanged — B does not touch them.
- Collateral = real Aave v3 **aEthWETH** (rebasing, 18 decimals). Strike asset = USDC (6 decimals). Strike is denominated in USDC per `1e18` collateral units, matching the base project.
- All addresses are **verified in Task 1** before use downstream.
- The load-bearing assertion of the whole sub-project: `headroom_after_warp > headroom_before_warp` by the real accrued interest.

---

## File Structure

| File | Responsibility |
|---|---|
| `test/yield/AaveSpike.t.sol` | Phase-0 gate: real Aave supply + warp-accrual + exact-transfer on a fork |
| `test/yield/YieldForkBase.sol` | Fork setup: fund maker with aEthWETH via Aave supply, approvals |
| `test/yield/YieldCollateral.t.sol` | The lifecycle proof: yield → headroom → AMM capacity → exercise |
| `script/YieldDemo.s.sol` | Narrated demo: three income streams on one balance |
| `docs/` / `README.md` | A short "yield-bearing collateral" section |

---

### Task 1: Aave fork spike (GATE)

Prove the three mechanics the whole sub-project rests on, before building anything on them.

**Files:**
- Create: `test/yield/AaveSpike.t.sol`
- Create: `test/yield/IAavePool.sol` (minimal interface)

**Interfaces:**
- Consumes: existing `test/ForkBase.sol` env/RPC convention (mainnet fork via `ETH_RPC_URL`)
- Produces: `IAavePool` with `function supply(address asset, uint256 amount, address onBehalfOf, uint16 referralCode) external;`; confirmed constants `AAVE_POOL`, `AWETH`, `WETH` for downstream tasks

- [ ] **Step 1: Minimal Aave Pool interface**

Create `test/yield/IAavePool.sol`:

```solidity
// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

interface IAavePool {
    function supply(address asset, uint256 amount, address onBehalfOf, uint16 referralCode) external;
}
```

- [ ] **Step 2: Write the spike test**

Create `test/yield/AaveSpike.t.sol`. Addresses are cited from memory — this test is what verifies them.

```solidity
// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Test, console2} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IAavePool} from "./IAavePool.sol";

contract AaveSpikeTest is Test {
    IAavePool constant POOL = IAavePool(0x87870Bca3F3fD6335C3F4ce8392D69350B4fA4E2);
    IERC20 constant WETH = IERC20(0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2);
    IERC20 constant AWETH = IERC20(0x4d5F47FA6A74757f35C14fD3a6Ef8E3C9BC514E8);

    address maker = makeAddr("maker");

    function setUp() public {
        vm.createSelectFork(vm.rpcUrl("mainnet"));
    }

    function test_supplyMintsAToken_andWarpAccrues() public {
        // 1. supply WETH to Aave as the maker -> receive ~10 aEthWETH
        deal(address(WETH), maker, 10 ether);
        vm.startPrank(maker);
        WETH.approve(address(POOL), 10 ether);
        POOL.supply(address(WETH), 10 ether, maker, 0);
        vm.stopPrank();

        uint256 a0 = AWETH.balanceOf(maker);
        assertApproxEqAbs(a0, 10 ether, 1e12, "supply should mint ~10 aWETH");

        // 2. warp forward -> aToken balance grows from real interest, no action
        vm.warp(block.timestamp + 30 days);
        uint256 a1 = AWETH.balanceOf(maker);
        console2.log("aWETH before/after warp:", a0, a1);
        assertGt(a1, a0, "aWETH balance must grow from accrued Aave interest");

        // 3. exact-amount transferFrom works (Aqua's pull relies on this)
        vm.prank(maker);
        AWETH.approve(address(this), type(uint256).max);
        AWETH.transferFrom(maker, address(0xBEEF), 1 ether);
        assertApproxEqAbs(AWETH.balanceOf(address(0xBEEF)), 1 ether, 2, "exact transfer within a couple wei");
    }
}
```

- [ ] **Step 3: Run the spike**

```bash
source .env && forge test --match-contract AaveSpikeTest -vv
```

Expected: PASS, console showing aWETH grew after the warp. **Record** that the three addresses are correct.

If `supply` reverts (wrong Pool address, paused reserve) or the balance does **not** grow after warp (zero liquidity rate at the fork block), STOP and report. The documented fallback is **sDAI**: deposit DAI into sDAI (`0x83F20F44975D03b1b09e64809B757c47f942BEeA`) via its ERC-4626 `deposit`, warp + call `pot.drip()`, and demonstrate value accrual via `convertToAssets` (a non-rebasing variant of Tasks 2–3). Do not proceed to Task 2 on the aToken path until this passes.

- [ ] **Step 4: Commit**

```bash
git add test/yield/IAavePool.sol test/yield/AaveSpike.t.sol
git commit -m "test: Aave v3 fork spike - supply mints aWETH and warp accrues yield"
```

---

### Task 2: Yield → headroom → capacity → exercise (the proof)

**Files:**
- Create: `test/yield/YieldForkBase.sol`
- Create: `test/yield/YieldCollateral.t.sol`

**Interfaces:**
- Consumes: `IAavePool` (Task 1); `AAVE_POOL`/`AWETH`/`WETH` constants; the deployed Aqua at `0x1111113CCf1426A8E30e2bfF5E005d929bF6a90a`; `SolvencyGuard(IAqua)`, `CoveredCallApp(IAqua,ISolvencyGuard)`, `GuardedXYCApp(IAqua,ISolvencyGuard)`, `TakerHarness(IAqua)` from the base project (via `../../src` and `../harness`)
- Produces: nothing downstream

- [ ] **Step 1: Fork base that funds the maker with aWETH**

Create `test/yield/YieldForkBase.sol`. Mirrors the base `ForkBase` but the maker's collateral is aEthWETH obtained by supplying to Aave (not `deal`ed, because aToken balances are computed not stored).

```solidity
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
```

- [ ] **Step 2: Write the failing lifecycle test**

Create `test/yield/YieldCollateral.t.sol`. Scenario: maker supplies 10 WETH → ~10 aWETH; ships all as the AMM's collateral leg and 6 aWETH-notional to the call; sells the call (reserve 6); warps 90 days; asserts headroom grew; the AMM pulls into the freshly-accrued headroom; the option still exercises in full.

```solidity
// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {YieldForkBase} from "./YieldForkBase.sol";
import {IAqua} from "../../src/vendor/IAqua.sol";
import {ISolvencyGuard} from "../../src/interfaces/ISolvencyGuard.sol";
import {SolvencyGuard} from "../../src/SolvencyGuard.sol";
import {CoveredCallApp} from "../../src/CoveredCallApp.sol";
import {GuardedXYCApp} from "../../src/GuardedXYCApp.sol";
import {TakerHarness} from "../harness/TakerHarness.sol";

contract YieldCollateralTest is YieldForkBase {
    SolvencyGuard guard;
    CoveredCallApp call_;
    GuardedXYCApp xyc;
    TakerHarness taker;

    CoveredCallApp.Strategy cs;
    GuardedXYCApp.Strategy xs;

    function setUp() public {
        _forkAndFundYield(10 ether, 50_000e6);
        guard = new SolvencyGuard(AQUA);
        call_ = new CoveredCallApp(AQUA, ISolvencyGuard(address(guard)));
        xyc = new GuardedXYCApp(AQUA, ISolvencyGuard(address(guard)));
        taker = new TakerHarness(AQUA);

        cs = CoveredCallApp.Strategy({
            maker: maker, collateral: address(AWETH), strikeAsset: address(USDC),
            notional: 6 ether, strike: 4_400e6, premium: 300e6,
            expiry: uint40(block.timestamp + 365 days), salt: bytes32(uint256(1))
        });
        xs = GuardedXYCApp.Strategy({
            maker: maker, token0: address(AWETH), token1: address(USDC),
            feeBps: 30, salt: bytes32(uint256(1))
        });

        vm.startPrank(maker);
        AQUA.ship(address(call_), abi.encode(cs), _tokens(address(AWETH), address(USDC)), _amounts(6 ether, 0));
        AQUA.ship(address(xyc), abi.encode(xs), _tokens(address(AWETH), address(USDC)), _amounts(10 ether, 40_000e6));
        vm.stopPrank();

        vm.prank(buyer);
        USDC.approve(address(call_), type(uint256).max);

        deal(address(USDC), address(taker), 500_000e6);
    }

    function test_yieldAccruesIntoHeadroom_optionStillHonored() public {
        // sell the call -> reserve 6 aWETH
        vm.prank(buyer);
        call_.buy(cs);
        uint256 headroomBefore = guard.headroom(maker, address(AWETH));
        assertGe(headroomBefore, 4 ether - 1, "roughly 10 - 6 reserved");

        // accrue real Aave yield
        vm.warp(block.timestamp + 90 days);

        uint256 headroomAfter = guard.headroom(maker, address(AWETH));
        assertGt(headroomAfter, headroomBefore, "yield expanded the trading headroom");

        // the AMM can now pull collateral that only exists because of the yield:
        // pull an amount strictly greater than the pre-warp headroom.
        uint256 extra = headroomBefore + ((headroomAfter - headroomBefore) / 2);
        taker.swapOut(xyc, xs, false, extra, type(uint256).max);
        assertGe(guard.headroom(maker, address(AWETH)), 0);

        // the option is still honored in full despite the AMM having traded
        vm.prank(buyer);
        uint256 paid = call_.exercise(cs, 6 ether);
        assertEq(paid, 26_400e6, "6 aWETH * 4400 strike");
        assertGe(AWETH.balanceOf(buyer), 6 ether - 2, "holder received ~6 aWETH");
    }
}
```

- [ ] **Step 3: Run — expect failure first, then pass**

```bash
source .env && forge test --match-contract YieldCollateralTest -vvv
```

The test should pass once the files compile. If `swapOut` reverts on the taker's USDC balance rather than the guard, raise the `deal` to the taker. If the exact `extra` pull rounds against a wei on the aToken, adjust the assertion tolerance (±2 wei) — do **not** loosen the headroom-grew assertion, which is the point. If the accrued yield over 90 days is too small to pull a meaningful `extra`, increase the warp to 180–365 days and report the accrued delta.

- [ ] **Step 4: Commit**

```bash
git add test/yield/YieldForkBase.sol test/yield/YieldCollateral.t.sol
git commit -m "test: real Aave yield accrues into guard headroom, option still honored"
```

---

### Task 3: Narrated demo + README section

**Files:**
- Create: `script/YieldDemo.s.sol`
- Modify: `README.md` (add a "Yield-bearing collateral" section)

**Interfaces:**
- Consumes: everything from Tasks 1–2
- Produces: nothing

- [ ] **Step 1: Write the demo as a narrated fork test**

A `forge script` cannot easily `vm.warp`+read across a fork the way a test can, so implement the demo as a narrated test `test/yield/YieldDemo.t.sol` that `console2.log`s the story (or a `script/YieldDemo.s.sol` run with `--fork-url`; pick whichever cleanly prints). It must print, in order: (1) maker supplies 10 WETH → ~10 aWETH; (2) ships both legs from that one balance; (3) sells the call → 300 USDC premium in, 6 aWETH reserved, headroom ~4; (4) after a 90-day warp, aWETH balance and headroom both grew by the accrued yield (print both deltas); (5) the AMM trades into the new headroom (fee earned); (6) exercise honored. End with a line: the maker earned Aave yield + option premium + AMM fees on the same aWETH.

Each printed number must be read from live state (`AWETH.balanceOf`, `guard.headroom`, `guard.totalReserved`, `USDC.balanceOf`), not hardcoded.

- [ ] **Step 2: Run it**

```bash
source .env && forge test --match-contract YieldDemo -vv
```

Expected: the six stages print with real, growing numbers.

- [ ] **Step 3: README section**

Add a short section to `README.md` titled "Yield-bearing collateral (Aave)": the one-paragraph thesis (collateral keeps earning while backing both positions; yield becomes headroom automatically because the guard reads live `balanceOf`), that it runs on a mainnet fork against real Aave v3, and the exact command to run the demo. State plainly that our protocol contracts are unchanged — it's the token-agnostic design paying off.

- [ ] **Step 4: Verify and commit**

```bash
source .env && forge test --match-path 'test/yield/*' -vv   # all yield tests green
git add script/YieldDemo.s.sol test/yield/YieldDemo.t.sol README.md
git commit -m "feat: narrated yield-collateral demo and README section"
```

---

## Self-Review

**Spec coverage.** aToken choice + reasoning → Task 1 (spike verifies real accrual); "yield becomes headroom, contracts unchanged" → Task 2 (the `headroom_after > headroom_before` assertion is the spec's load-bearing claim); three-income-streams narrative → Task 3; sDAI fallback → Task 1 Step 3 (explicit, non-faking); "no `src/` changes" → honored (only `test/` and `script/` and README); mainnet-fork-only, no Sepolia → honored; addresses-verified-in-spike → Task 1.

**Placeholder scan.** Task 3 Step 1 deliberately lets the implementer choose test-vs-script for the demo and pick a warp length that yields a visible delta — these are runtime-measured values, not placeholders; the required printed stages and the "read from live state" rule are explicit.

**Type consistency.** `IAavePool.supply(address,uint256,address,uint16)` is identical in Tasks 1 and 2. Constants `AAVE_POOL`/`POOL` (`0x8787…`), `AWETH` (`0x4d5F…`), `WETH`, `USDC`, `AQUA` are the same across the spike and `YieldForkBase`. Strategy structs match the base project's exact field lists (`CoveredCallApp.Strategy` with `collateral`/`strikeAsset`/`notional`/`strike`/`premium`/`expiry`/`salt`; `GuardedXYCApp.Strategy` with `token0`/`token1`/`feeBps`/`salt`). `guard.headroom(maker, token)`, `taker.swapOut(app, strat, zeroForOne, amountOut, amountInMax)`, `call_.buy`/`exercise` all match the base project's signatures.

**Known risk carried from the spec.** Task 1 is the gate; if real Aave accrual can't be shown on the fork, the plan pivots to the documented sDAI fallback rather than faking a growing balance.
