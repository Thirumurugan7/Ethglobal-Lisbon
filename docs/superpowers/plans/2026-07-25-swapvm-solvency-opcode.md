# SwapVM Solvency-Guard Opcode Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add a custom SwapVM instruction `SolvencyGuard` in a self-deployed modified `GuardedAquaSwapVMRouter`, so a SwapVM AMM cannot drain collateral our `CoveredCallApp` has reserved — sharing one Aqua balance.

**Architecture:** A self-contained `swapvm/` Foundry sub-project vendors swap-vm's source and its deps (which build cleanly with `via_ir`), and remaps `../src` so it reuses our existing `SolvencyGuard`/`CoveredCallApp` without duplication. We rename one reserved opcode slot to `SolvencyGuard`, add a read-only terminal instruction that reverts when `ctx.swap.amountOut > guard.headroom(maker, tokenOut)`, and a router subclass that dispatches it. Tests run against a fork with real Aqua; the router is redeployed to Sepolia for on-chain proof.

**Tech Stack:** Solidity 0.8.30, Foundry with `via_ir=true`, swap-vm (`1inch/swap-vm@main`), OpenZeppelin 5.4.0, `@1inch/solidity-utils` 6.9.10, `@1inch/aqua`, real Aqua at `0x1111113CCf1426A8E30e2bfF5E005d929bF6a90a`.

## Global Constraints

- Solidity version exactly `0.8.30`; the `swapvm/` sub-project uses `via_ir = true`, `optimizer_runs = 700` (matching swap-vm).
- swap-vm and its test utilities are `LicenseRef-Degensoft-SwapVM-1.1`; vendored/edited files keep their SPDX header and `© 2025 Degensoft Ltd` notice. Our new files are `MIT`.
- The custom opcode is a **read-only terminal check**: it MUST NOT modify `ctx.swap.*` amounts (that is what keeps SwapVM's core invariants intact).
- The guard address is read from the maker's program args (maker opts into their own guard); never hardcoded in the router.
- The instruction reverts `InsufficientHeadroom()` when `ctx.swap.amountOut > ISolvencyGuard(guard).headroom(ctx.query.maker, ctx.query.tokenOut)`.
- Reuse the existing `src/SolvencyGuard.sol` and `src/CoveredCallApp.sol` unchanged — the sub-project remaps to them, it does not copy them.
- Official Aqua + our modified-SwapVM redeploy only (both bounty-permitted). Do not fork Aqua.
- Demo scenario numbers match the base project: call leg 6 WETH notional, strike `4400e6`, premium `300e6`; AMM leg 10 WETH + `40_000e6` USDC.

---

## File Structure

All new work lives in a self-contained `swapvm/` Foundry project so its heavy
`via_ir` + npm-dependency build never destabilizes the main project (which keeps
its `lib/` submodule build). The sub-project remaps `../src` and `../lib` so it
reuses our contracts and OZ without copies.

| Path | Responsibility |
|---|---|
| `swapvm/foundry.toml` | via_ir profile, remappings to vendored swap-vm, npm deps, and `../src` |
| `swapvm/package.json` | swap-vm's leaf deps (`@1inch/solidity-utils`, `@1inch/aqua`, OZ 5.4, forge-std) |
| `swapvm/vendor/swap-vm/` | vendored swap-vm `src/` + `test/utils` (ProgramBuilder etc.) |
| `swapvm/src/GuardedAquaSwapVMRouter.sol` | router subclass: dispatch `SolvencyGuard`, delegate rest |
| `swapvm/src/SolvencyGuardInstruction.sol` | the `_solvencyGuard` instruction mixin |
| `swapvm/test/SolvencyGuardInstruction.t.sol` | unit: revert-when-over-headroom |
| `swapvm/test/SwapVMSolvency.t.sol` | fork integration: block/allow/exercise across both legs |
| `swapvm/test/CoreInvariants.t.sol` | swap-vm invariant harness over a program with our opcode |
| `swapvm/script/DeployGuardedRouter.s.sol` | Sepolia redeploy + on-chain scenario |
| `swapvm/README.md` | how the opcode + router work, tx links |

---

### Task 1: Scaffold the `swapvm/` sub-project and get vendored swap-vm building (GATE)

This is the crux, Phase-0 style. If swap-vm's source will not build inside our
sub-project, everything else is blocked — so prove it first with the smallest
possible check.

**Files:**
- Create: `swapvm/foundry.toml`, `swapvm/package.json`, `swapvm/.gitignore`
- Create: `swapvm/vendor/swap-vm/` (copied from the cloned repo)
- Create: `swapvm/test/BuildProbe.t.sol`

**Interfaces:**
- Consumes: nothing
- Produces: a building sub-project; the import path `swap-vm/src/...` resolving to vendored swap-vm; confirmation that `AquaSwapVMRouter` compiles here

- [ ] **Step 1: Create the sub-project and vendor swap-vm source**

```bash
cd /Users/thirumurugansivalingam/Desktop/ethglobal/aqua-ryukendo
mkdir -p swapvm/vendor
# clone pinned swap-vm and copy the source we compile against
git clone --depth 1 https://github.com/1inch/swap-vm.git /tmp/swapvm-src
cp -R /tmp/swapvm-src/src   swapvm/vendor/swap-vm-src
mkdir -p swapvm/vendor/swap-vm-testutils
cp -R /tmp/swapvm-src/test/utils swapvm/vendor/swap-vm-testutils/utils
cp -R /tmp/swapvm-src/test/base  swapvm/vendor/swap-vm-testutils/base 2>/dev/null || true
```

- [ ] **Step 2: Write `swapvm/package.json`** (swap-vm's leaf deps)

```json
{
  "name": "aqua-ryukendo-swapvm",
  "private": true,
  "dependencies": {
    "@1inch/aqua": "github:1inch/aqua#v1.0.0",
    "@1inch/solidity-utils": "6.9.10",
    "@openzeppelin/contracts": "5.4.0",
    "forge-std": "github:foundry-rs/forge-std#v1.11.0"
  }
}
```

```bash
cd swapvm && npm install --no-audit --no-fund && cd ..
```

- [ ] **Step 3: Write `swapvm/foundry.toml`**

Remap `swap-vm/` to the vendored source, the npm deps to `node_modules`, and
`../src` + `../src/vendor` so our own `SolvencyGuard`/`CoveredCallApp`/`IAqua`
resolve without copying.

```toml
[profile.default]
src = "src"
test = "test"
out = "out"
solc = "0.8.30"
evm_version = "cancun"
optimizer = true
optimizer_runs = 700
via_ir = true
fs_permissions = [{ access = "read", path = "./" }]

remappings = [
    "swap-vm/=vendor/swap-vm-src/",
    "swap-vm-testutils/=vendor/swap-vm-testutils/",
    "@1inch/solidity-utils/=node_modules/@1inch/solidity-utils/",
    "@1inch/aqua/=node_modules/@1inch/aqua/",
    "@openzeppelin/contracts/=node_modules/@openzeppelin/contracts/",
    "forge-std/=node_modules/forge-std/src/",
    "ryukendo/=../src/"
]

[rpc_endpoints]
mainnet = "${ETH_RPC_URL}"
sepolia = "${SEPOLIA_RPC_URL}"
```

`swapvm/.gitignore`:

```
out/
cache/
node_modules/
broadcast/
.env
```

- [ ] **Step 4: Write the build probe test**

`swapvm/test/BuildProbe.t.sol` — proves vendored swap-vm AND our own contracts
compile together in this project.

```solidity
// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Test} from "forge-std/Test.sol";
import {AquaSwapVMRouter} from "swap-vm/routers/AquaSwapVMRouter.sol";
import {SolvencyGuard} from "ryukendo/SolvencyGuard.sol";
import {IAqua} from "ryukendo/vendor/IAqua.sol";

contract BuildProbeTest is Test {
    function test_bothCompileAndDeploy() public {
        SolvencyGuard guard = new SolvencyGuard(IAqua(address(0xAqua)));
        AquaSwapVMRouter router =
            new AquaSwapVMRouter(address(0xAqua), address(0), address(this), "SwapVM", "1.0.0");
        assertTrue(address(guard) != address(0));
        assertTrue(address(router) != address(0));
    }
}
```

Replace `0xAqua` with a valid dummy like `address(1)` if the literal is rejected.

- [ ] **Step 5: Build and run the probe**

```bash
cd swapvm && forge build && forge test --match-contract BuildProbeTest -vv
```

Expected: compiles (slow, `via_ir`), probe PASSES. If OZ symbols conflict, the
version bump to 5.4 is already in `package.json`; ensure the main-project OZ
isn't shadowing via the `ryukendo/` remap (it maps only `../src`, not `../lib`,
so node_modules OZ 5.4 wins here). **If swap-vm needs OZ APIs our `SolvencyGuard`
also uses, confirm they're identical across 5.3/5.4 — `TransientSlot`,
`SafeERC20`, `Math` are unchanged.**

If the build cannot be made to pass after genuine effort, STOP and report — this
is the signal to fall back to the hook approach (sub-project D).

- [ ] **Step 6: Commit**

```bash
git add swapvm/foundry.toml swapvm/package.json swapvm/.gitignore swapvm/vendor swapvm/test/BuildProbe.t.sol
git commit -m "build: swapvm sub-project vendoring swap-vm, building with our contracts"
```

(Do not commit `swapvm/node_modules` — it is gitignored. Note in the sub-project
README that `npm install` is required, like swap-vm itself.)

---

### Task 2: Name the opcode and write the `_solvencyGuard` instruction

**Files:**
- Modify: `swapvm/vendor/swap-vm-src/libs/OpcodeList.sol` (rename reserved `_21` → `SolvencyGuard`)
- Create: `swapvm/src/SolvencyGuardInstruction.sol`
- Test: `swapvm/test/SolvencyGuardInstruction.t.sol`

**Interfaces:**
- Consumes: `Context` from `swap-vm/libs/VM.sol` (`ctx.query.maker`, `ctx.query.tokenOut`, `ctx.swap.amountOut`); `ISolvencyGuard.headroom(address,address)` from `ryukendo/interfaces/ISolvencyGuard.sol`
- Produces: `contract SolvencyGuardInstruction` with `error InsufficientHeadroom()` and `function _solvencyGuard(Context memory ctx, bytes calldata args) internal view`; `Opcode.SolvencyGuard` enum member

- [ ] **Step 1: Rename the reserved opcode slot**

In `swapvm/vendor/swap-vm-src/libs/OpcodeList.sol`, change the line
`/* 21 */ _21,` to `/* 21 */ SolvencyGuard,`. This is our sanctioned
modification to swap-vm ("define your own instruction"); keep the file's SPDX
header. Verify no other code references `Opcode._21`:

```bash
cd swapvm && grep -rn "Opcode._21\b" vendor/ src/ test/ || echo "no references, safe"
```

- [ ] **Step 2: Write the failing unit test**

`swapvm/test/SolvencyGuardInstruction.t.sol`. A tiny harness exposes the internal
instruction and lets us set `ctx` fields directly.

```solidity
// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Test} from "forge-std/Test.sol";
import {Context} from "swap-vm/libs/VM.sol";
import {SolvencyGuardInstruction} from "../src/SolvencyGuardInstruction.sol";

contract MockGuard {
    uint256 public h;
    function setHeadroom(uint256 v) external { h = v; }
    function headroom(address, address) external view returns (uint256) { return h; }
}

contract Harness is SolvencyGuardInstruction {
    function run(Context memory ctx, bytes calldata args) external view { _solvencyGuard(ctx, args); }
}

contract SolvencyGuardInstructionTest is Test {
    Harness harness;
    MockGuard guard;

    function setUp() public {
        harness = new Harness();
        guard = new MockGuard();
    }

    function _ctx(address maker, address tokenOut, uint256 amountOut) internal pure returns (Context memory ctx) {
        ctx.query.maker = maker;
        ctx.query.tokenOut = tokenOut;
        ctx.swap.amountOut = amountOut;
    }

    function test_passesWhenAmountOutWithinHeadroom() public {
        guard.setHeadroom(4 ether);
        harness.run(_ctx(address(1), address(2), 4 ether), abi.encodePacked(address(guard)));
    }

    function test_revertsWhenAmountOutExceedsHeadroom() public {
        guard.setHeadroom(4 ether);
        vm.expectRevert(SolvencyGuardInstruction.InsufficientHeadroom.selector);
        harness.run(_ctx(address(1), address(2), 4 ether + 1), abi.encodePacked(address(guard)));
    }

    function test_readsGuardAddressFromArgs() public {
        MockGuard other = new MockGuard();
        other.setHeadroom(0);
        vm.expectRevert(SolvencyGuardInstruction.InsufficientHeadroom.selector);
        harness.run(_ctx(address(1), address(2), 1), abi.encodePacked(address(other)));
    }
}
```

- [ ] **Step 3: Run it — expect failure (no instruction yet)**

```bash
cd swapvm && forge test --match-contract SolvencyGuardInstructionTest
```
Expected: FAIL — `SolvencyGuardInstruction.sol` does not exist.

- [ ] **Step 4: Implement the instruction**

`swapvm/src/SolvencyGuardInstruction.sol`:

```solidity
// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Context} from "swap-vm/libs/VM.sol";
import {ISolvencyGuard} from "ryukendo/interfaces/ISolvencyGuard.sol";

/// @title SolvencyGuardInstruction
/// @notice Custom SwapVM instruction: a read-only terminal check that reverts if
///         the swap's outgoing amount would breach the maker's reserved collateral.
/// @dev MUST NOT modify ctx.swap.* — keeps SwapVM core invariants intact.
abstract contract SolvencyGuardInstruction {
    error InsufficientHeadroom();

    /// @param args 20-byte SolvencyGuard address chosen by the maker in their program
    function _solvencyGuard(Context memory ctx, bytes calldata args) internal view {
        address guard = address(bytes20(args));
        uint256 free = ISolvencyGuard(guard).headroom(ctx.query.maker, ctx.query.tokenOut);
        require(ctx.swap.amountOut <= free, InsufficientHeadroom());
    }
}
```

- [ ] **Step 5: Run — expect pass**

```bash
cd swapvm && forge test --match-contract SolvencyGuardInstructionTest -vv
```
Expected: 3 PASS.

- [ ] **Step 6: Commit**

```bash
git add swapvm/vendor/swap-vm-src/libs/OpcodeList.sol swapvm/src/SolvencyGuardInstruction.sol swapvm/test/SolvencyGuardInstruction.t.sol
git commit -m "feat: SolvencyGuard SwapVM instruction (read-only headroom check)"
```

---

### Task 3: `GuardedAquaSwapVMRouter` — dispatch the new opcode

**Files:**
- Create: `swapvm/src/GuardedAquaSwapVMRouter.sol`
- Test: `swapvm/test/GuardedRouterDispatch.t.sol`

**Interfaces:**
- Consumes: `SwapVM`, `AquaOpcodes` (via `swap-vm/opcodes/AquaOpcodes.sol`), `Simulator`, `Context`, `Opcode`; `SolvencyGuardInstruction`
- Produces: `contract GuardedAquaSwapVMRouter` with constructor `(address aqua, address weth, address owner, string name, string version)`, overriding `_dispatch` to route `Opcode.SolvencyGuard` to `_solvencyGuard` and all else to `_runOpcode`

- [ ] **Step 1: Read the reference router**

Read `swapvm/vendor/swap-vm-src/routers/AquaSwapVMRouter.sol` (29 lines). Our
router mirrors it, adding one `if` for `Opcode.SolvencyGuard` and inheriting the
instruction mixin. Confirm the exact base list `Simulator, SwapVM, AquaOpcodes`
and the constructor signature `SwapVM(aqua, weth, owner, name, version)
AquaOpcodes(aqua)`.

- [ ] **Step 2: Write the failing dispatch test**

`swapvm/test/GuardedRouterDispatch.t.sol` — proves the router routes our opcode
to the guard check (revert path) and unknown-to-base opcodes still revert.

```solidity
// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Test} from "forge-std/Test.sol";
import {Program, ProgramBuilder} from "swap-vm-testutils/utils/ProgramBuilder.sol";
import {Opcode} from "swap-vm/libs/OpcodeList.sol";
import {GuardedAquaSwapVMRouter} from "../src/GuardedAquaSwapVMRouter.sol";

contract GuardedRouterDispatchTest is Test {
    using ProgramBuilder for Program;

    function test_solvencyGuardEnumIsIndex0x21() public pure {
        assertEq(uint256(Opcode.SolvencyGuard), 0x21);
    }

    function test_routerDeploys() public {
        GuardedAquaSwapVMRouter r =
            new GuardedAquaSwapVMRouter(address(1), address(0), address(this), "SwapVM", "1.0.0");
        assertTrue(address(r) != address(0));
    }
}
```

If reading the reference shows the router cannot be constructed with
`address(1)` as Aqua (e.g. constructor calls into Aqua), use `vm.etch` or a
minimal Aqua stub; keep the assertion that it deploys.

- [ ] **Step 3: Run — expect failure**

```bash
cd swapvm && forge test --match-contract GuardedRouterDispatchTest
```
Expected: FAIL — router does not exist.

- [ ] **Step 4: Implement the router**

`swapvm/src/GuardedAquaSwapVMRouter.sol`:

```solidity
// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Context} from "swap-vm/libs/VM.sol";
import {Opcode} from "swap-vm/libs/OpcodeList.sol";
import {Simulator} from "@1inch/solidity-utils/contracts/mixins/Simulator.sol";
import {SwapVM} from "swap-vm/SwapVM.sol";
import {AquaOpcodes} from "swap-vm/opcodes/AquaOpcodes.sol";
import {SolvencyGuardInstruction} from "./SolvencyGuardInstruction.sol";

/// @title GuardedAquaSwapVMRouter
/// @notice AquaSwapVMRouter extended with the SolvencyGuard instruction, so a
///         maker's AMM program cannot drain collateral reserved by another
///         Aqua app (our CoveredCallApp). A modified-SwapVM redeploy.
contract GuardedAquaSwapVMRouter is Simulator, SwapVM, AquaOpcodes, SolvencyGuardInstruction {
    constructor(address aqua, address weth, address owner, string memory name, string memory version)
        SwapVM(aqua, weth, owner, name, version)
        AquaOpcodes(aqua)
    {}

    function _dispatch(Context memory ctx, uint256 opcode, bytes calldata args) internal override {
        if (opcode == uint256(Opcode.SolvencyGuard)) {
            _solvencyGuard(ctx, args);
        } else {
            _runOpcode(ctx, opcode, args);
        }
    }
}
```

Match the exact base-contract order from the reference router if the compiler
complains about linearization (Step 1 confirmed it).

- [ ] **Step 5: Run — expect pass**

```bash
cd swapvm && forge test --match-contract GuardedRouterDispatchTest -vv
```
Expected: PASS, including `Opcode.SolvencyGuard == 0x21`.

- [ ] **Step 6: Commit**

```bash
git add swapvm/src/GuardedAquaSwapVMRouter.sol swapvm/test/GuardedRouterDispatch.t.sol
git commit -m "feat: GuardedAquaSwapVMRouter dispatching the SolvencyGuard opcode"
```

---

### Task 4: Fork integration — both legs, one balance, guard bites

**Files:**
- Create: `swapvm/test/SwapVMSolvency.t.sol`

**Interfaces:**
- Consumes: everything above; `ryukendo/CoveredCallApp.sol`, `ryukendo/SolvencyGuard.sol`; swap-vm's Aqua-mode test helpers in `swap-vm-testutils/base`
- Produces: nothing downstream

- [ ] **Step 1: Read the Aqua-mode reference test**

Read `swapvm/vendor/swap-vm-testutils/base/AquaSwapVMTest.sol` and
`/tmp/swapvm-src/test/SwapVMAqua.t.sol`. Extract the exact way a maker (a) ships
liquidity to the router via `aqua.ship(address(router), program, tokens, amounts)`
with `useAquaInsteadOfSignature`, and (b) how a taker calls `swap(...)`. Note the
helper names (`createStrategy`, `swap`) and the `MakerTraits`/`TakerTraits`
builders. Our test reuses that machinery but points the router at
`GuardedAquaSwapVMRouter` and appends `Opcode.SolvencyGuard` to the program.

- [ ] **Step 2: Write the integration test**

`swapvm/test/SwapVMSolvency.t.sol`. Fork a chain with real Aqua; deploy our
router + `SolvencyGuard` + `CoveredCallApp`; a maker ships the AMM program (with
the guard opcode) to the router and 6 WETH to the call app; sell the call; assert
a SwapVM swap pulling 5 WETH reverts while 4 WETH succeeds; exercise honored.

The program is built as:

```solidity
bytes memory program = bytes.concat(
    /* existing Aqua XYC AMM opcodes, per the reference test */,
    ProgramBuilder.build(program0, Opcode.SolvencyGuard, abi.encodePacked(address(guard)))
);
```

Because the exact AMM-program prefix and order-construction come from the
reference test read in Step 1, assemble this test by adapting that file's helper
calls — do not fabricate the prefix. The assertions to include:

```solidity
// after sell: reserved 6, headroom 4
assertEq(guard.totalReserved(maker, WETH), 6 ether);
// a SwapVM swap pulling 4 WETH out of the maker succeeds
// a SwapVM swap pulling 5 WETH out reverts InsufficientHeadroom
vm.expectRevert(SolvencyGuardInstruction.InsufficientHeadroom.selector);
// ... execute the 5-WETH swap via the taker path ...
// exercise 6 WETH still honored; reservation released
assertEq(guard.totalReserved(maker, WETH), 0);
```

- [ ] **Step 3: Run against a fork**

```bash
cd swapvm && source .env && forge test --match-contract SwapVMSolvency -vvv
```
Expected: PASS. If the boundary revert's expected args differ, read the actual
revert and correct — do not weaken to a bare `expectRevert()`. Fund the taker
generously so swaps fail on the guard, not on token balance (lesson from the base
project).

- [ ] **Step 4: Commit**

```bash
git add swapvm/test/SwapVMSolvency.t.sol
git commit -m "test: SwapVM AMM blocked at the covered call's reservation boundary"
```

---

### Task 5: CoreInvariants — prove the opcode is safe to add

**Files:**
- Create: `swapvm/test/CoreInvariants.t.sol`

**Interfaces:**
- Consumes: swap-vm's invariant harness (locate it), our router + opcode
- Produces: nothing downstream

- [ ] **Step 1: Locate swap-vm's invariant utilities**

```bash
cd swapvm && grep -rlniE "CoreInvariants|assertAllInvariants|InvariantConfig|exactIn.*exactOut|additivit" vendor/ /tmp/swapvm-src/test | head
```

Read the harness (the base project README referenced a `CoreInvariants` base
contract and `assertAllInvariantsWithConfig`). If present in swap-vm's test tree,
copy the needed base into `swapvm/vendor/swap-vm-testutils/` and remap.

- [ ] **Step 2: Write the invariant test over a program containing our opcode**

Compose an order whose program is an Aqua XYC AMM **plus** the `SolvencyGuard`
opcode (with a guard that has ample headroom so the check never trips), and run
swap-vm's invariant assertions on it. The point: adding a read-only terminal
opcode preserves exact-in/out symmetry, additivity, and monotonicity.

Adapt the harness's example (from Step 1's read) — the config wiring
(`exactInTakerData`, `exactOutTakerData`) is harness-specific.

```solidity
// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;
// imports per Step 1 discovery
contract CoreInvariantsWithGuardTest is /* swap-vm CoreInvariants base */ {
    function test_guardOpcodePreservesInvariants() public {
        // order = AMM program + SolvencyGuard(guardWithAmpleHeadroom)
        // assertAllInvariantsWithConfig(router, order, tokenIn, tokenOut, config);
    }
}
```

- [ ] **Step 3: Run**

```bash
cd swapvm && source .env && forge test --match-contract CoreInvariantsWithGuard -vvv
```
Expected: PASS. **If the harness proves intractable to wire in reasonable effort,
do not fake it:** replace this task's deliverable with a written
`swapvm/INVARIANTS.md` arguing analytically why a read-only terminal check cannot
affect amounts (and therefore cannot violate amount-based invariants), and note
the harness was not wired. Report this outcome explicitly.

- [ ] **Step 4: Commit**

```bash
git add swapvm/test/CoreInvariants.t.sol swapvm/vendor/swap-vm-testutils 2>/dev/null; git add -A swapvm
git commit -m "test: SolvencyGuard opcode preserves SwapVM core invariants"
```

---

### Task 6: Sepolia redeploy + on-chain demo

**Files:**
- Create: `swapvm/script/DeployGuardedRouter.s.sol`, `swapvm/script/sepolia/SwapVMDemo.sol`

**Interfaces:**
- Consumes: everything
- Produces: real Sepolia tx hashes

- [ ] **Step 1: Build a single on-chain orchestrator (mirror the base project's `SepoliaDemo`)**

`swapvm/script/sepolia/SwapVMDemo.sol` — a driver contract whose constructor
deploys mock WETH/USDC (real ones absent on Sepolia), `SolvencyGuard`,
`CoveredCallApp`, and `GuardedAquaSwapVMRouter` against real Aqua
(`0x1111113CCf1426A8E30e2bfF5E005d929bF6a90a`), ships both legs (AMM program with
the guard opcode → router; 6 WETH → call app), and exposes step functions:
`sellCall()`, `ammTradeToBoundary()`, `tryOverPull()` (reverts), `exercise()`.
Model it directly on `script/sepolia/SepoliaDemo.sol` in the main repo (already
proven), swapping the AMM leg for the SwapVM router + program.

- [ ] **Step 2: Fork-test the orchestrator before spending gas**

Add a quick `swapvm/test/SwapVMDemoFork.t.sol` (mirroring the base project's
`SepoliaDemoFork.t.sol`) that forks Sepolia, deploys the driver, and walks the
four steps asserting the boundary revert and honored exercise. Run:

```bash
cd swapvm && source .env && forge test --match-contract SwapVMDemoFork -vv
```
Expected: PASS.

- [ ] **Step 3: Deploy + drive on Sepolia**

```bash
cd swapvm && source .env
forge create script/sepolia/SwapVMDemo.sol:SwapVMDemo \
  --rpc-url $SEPOLIA_RPC_URL --private-key $DEPLOYER_KEY --broadcast \
  --constructor-args 0x1111113CCf1426A8E30e2bfF5E005d929bF6a90a
# then, against the deployed address:
cast send <demo> "sellCall()"           --rpc-url $SEPOLIA_RPC_URL --private-key $DEPLOYER_KEY
cast send <demo> "ammTradeToBoundary()" --rpc-url $SEPOLIA_RPC_URL --private-key $DEPLOYER_KEY
cast send <demo> "tryOverPull()"        --rpc-url $SEPOLIA_RPC_URL --private-key $DEPLOYER_KEY --gas-limit 800000  # reverts
cast send <demo> "exercise()"           --rpc-url $SEPOLIA_RPC_URL --private-key $DEPLOYER_KEY
```

Record all tx hashes; verify `tryOverPull` mined as `status 0 (failed)`.

- [ ] **Step 4: Commit**

```bash
git add swapvm/script swapvm/test/SwapVMDemoFork.t.sol
git commit -m "feat: Sepolia redeploy of GuardedAquaSwapVMRouter with on-chain demo"
```

---

### Task 7: Sub-project README

**Files:**
- Create: `swapvm/README.md`

- [ ] **Step 1: Write it**

Cover: what the `SolvencyGuard` opcode does and why it's read-only/invariant-safe;
the `GuardedAquaSwapVMRouter` as a modified-SwapVM redeploy (bounty-permitted);
build/run instructions (`npm install`, `via_ir`); the fork integration; the
CoreInvariants result (or `INVARIANTS.md` pointer); and the Sepolia tx-hash table
(deploy, sell, AMM-to-boundary, over-pull-blocked-failed, exercise). State plainly
that it uses **official Aqua** + **our modified SwapVM redeploy**.

- [ ] **Step 2: Verify every claim, then commit**

```bash
cd swapvm && source .env && forge test   # confirm counts cited in README
git add swapvm/README.md && git commit -m "docs: swapvm sub-project README with on-chain tx links"
```

---

## Self-Review

**Spec coverage.** Instruction (Task 2) ← spec §"The instruction"; router/dispatch
(Task 3) ← §Architecture; predictive `amountOut <= headroom` (Tasks 2,4) ←
§"Why a predictive check"; maker-chosen guard from args (Task 2) ← §"Maker opts
into their own guard"; shared-balance lifecycle (Task 4) ← §Lifecycle; CoreInvariants
(Task 5) ← §Testing; build/vendor/remap chore (Task 1) ← §"Build integration";
Sepolia redeploy (Task 6) ← §Testing on-chain; licensing (Tasks 1,2,7) ← §Licensing;
scope boundary honored — no yield-collateral/tokenized-options/hook work here.

**Deliberate deferrals (not placeholders).** Tasks 4 and 5 instruct the
implementer to *read specific reference files* (`SwapVMAqua.t.sol`,
`AquaSwapVMTest.sol`, the CoreInvariants harness) and adapt their exact helper
calls, rather than fabricating the Aqua-mode program prefix and harness config.
This is correct: those APIs are swap-vm's and must be read from source, not
invented. Every file to read is named with its path.

**Type consistency.** `_solvencyGuard(Context memory, bytes calldata) internal
view` and `error InsufficientHeadroom()` are identical across Tasks 2, 3, 4, 6.
`ISolvencyGuard.headroom(address,address)` matches the base project's interface.
`GuardedAquaSwapVMRouter(address,address,address,string,string)` is consistent in
Tasks 3 and 6. `Opcode.SolvencyGuard` (index `0x21`) is consistent across Tasks
2, 3, 4. The `ryukendo/` remap resolves `SolvencyGuard.sol`, `CoveredCallApp.sol`,
`interfaces/ISolvencyGuard.sol`, `vendor/IAqua.sol` — all real paths in `src/`.

**Known risk carried from the spec.** Task 1 is the gate; if the vendored build
can't be made to pass, the plan says STOP and fall back to the hook (sub-project
D). Task 5 has an explicit non-faking fallback to an analytical `INVARIANTS.md`.
Both keep the plan honest rather than forcing green.
