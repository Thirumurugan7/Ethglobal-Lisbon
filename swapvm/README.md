# SwapVM Solvency-Guard Opcode

A custom SwapVM instruction, `Opcode.SolvencyGuard` (0x21), that makes a
maker's SwapVM AMM refuse to drain collateral another Aqua app — our
`CoveredCallApp` — has reserved. It ships in a modified, self-deployed
`GuardedAquaSwapVMRouter`, so a SwapVM constant-product AMM and a sold covered
call can share **one Aqua balance** safely, the same guarantee the parent
project's `GuardedXYCApp` already gives, now native to SwapVM bytecode.

This sub-project targets the bounty's invitation to *"modify SwapVM opcodes
and define your own instructions"* and its allowance for *"redeployments of a
modified SwapVM contract."* It uses the **official Aqua** deployment
(`0x1111113CCf1426A8E30e2bfF5E005d929bF6a90a`) and **our own modified SwapVM
redeploy** — both bounty-permitted.

## How the opcode works

```solidity
error InsufficientHeadroom();

function _solvencyGuard(Context memory ctx, bytes calldata args) internal view {
    address guard = address(bytes20(args));
    uint256 free = ISolvencyGuard(guard).headroom(ctx.query.maker, ctx.query.tokenOut);
    require(ctx.swap.amountOut <= free, InsufficientHeadroom());
}
```

(`src/SolvencyGuardInstruction.sol`)

It is a read-only, terminal check: it reads `ctx.swap.amountOut` — the amount
the swap is about to pull from the maker — and reverts `InsufficientHeadroom()`
if that exceeds the maker's free headroom, as reported by their own
`SolvencyGuard.headroom(maker, tokenOut)`. It never assigns to `ctx.swap.*`,
so it cannot affect pricing, amounts, or any of SwapVM's core invariants — it
can only ever say no to a swap that was already fully computed.

The 20-byte guard address is read from the maker's own program args, so a
maker opts into *their own* `SolvencyGuard` — the same one their
`CoveredCallApp` position reserves against. There's no allowlist or
governance step; `ship()` to the router is the authorization, exactly as in
the base project.

The check also runs in quote (static) mode, since `headroom()` is a view:
quoting a swap that would breach headroom reverts too, which is correct — a
quote should reflect that the swap would fail.

### Why 0x21, and why it's "renamed from a reserved slot"

SwapVM's `Opcode` enum (`vendor/src/libs/OpcodeList.sol`) reserves the
0x20–0x3f band for "conditions & access guards" — the same family as
`Deadline` and the whitelist opcodes. Slot `0x21` was an unused placeholder
(`_21`) in that band; we renamed it to `SolvencyGuard` in the vendored enum,
which is the natural, additive home for a guard check and collides with
nothing else in the band. All other vendored source is untouched.

## Architecture

```
vendored (source-available, SPDX headers + Degensoft copyright kept):
  vendor/src/                  swap-vm core (SwapVM.sol, opcodes/, libs/, routers/, ...)
  vendor/swap-vm-testutils/    swap-vm's own test harnesses (CoreInvariants, ProgramBuilder, ...)

new (MIT, ours):
  src/GuardedAquaSwapVMRouter.sol    is SwapVM + AquaOpcodes, overrides _dispatch
  src/SolvencyGuardInstruction.sol   the _solvencyGuard handler

unchanged, reused via the ryukendo/ remap:
  ../src/SolvencyGuard.sol
  ../src/CoveredCallApp.sol
  ../src/interfaces/ISolvencyGuard.sol
  ../src/vendor/IAqua.sol
```

`GuardedAquaSwapVMRouter` subclasses `SwapVM` + `AquaOpcodes` and overrides
`_dispatch`:

```solidity
function _dispatch(Context memory ctx, uint256 opcode, bytes calldata args) internal override {
    if (opcode == uint256(Opcode.SolvencyGuard)) {
        _solvencyGuard(ctx, args);
    } else {
        _runOpcode(ctx, opcode, args);
    }
}
```

Every other opcode still delegates to `AquaOpcodes._runOpcode`, so nothing
about stock SwapVM behavior changes except the one new instruction. This
sub-project reuses the parent repo's `SolvencyGuard` and `CoveredCallApp`
**unchanged** — no fork, no edit — via a `ryukendo/=../src/` Foundry remapping
(`foundry.toml`), so the same collateral-reservation ledger backs both the
base project's `GuardedXYCApp` and this SwapVM router.

Build note: swap-vm uses `node_modules`-style dependencies
(`@1inch/solidity-utils`, `@1inch/aqua`, OpenZeppelin) rather than the parent
repo's git submodules, and its contracts require `via_ir = true` (see
`foundry.toml`). This sub-project has its own `package.json`, its own
`foundry.toml`, and its own `remappings`, kept separate from the parent
project's build for that reason.

## Invariants

`test/CoreInvariants.t.sol` runs swap-vm's own upstream invariant harness
(`swap-vm-testutils/invariants/CoreInvariants.t.sol`, vendored unmodified) —
`assertAllInvariantsWithConfig` — against `GuardedAquaSwapVMRouter` executing
an Aqua XYC AMM program with `Opcode.SolvencyGuard` appended at the end. It
passes, meaning exact-in/out symmetry, quote/swap consistency, monotonicity,
additivity, rounding-favors-maker, and balance sufficiency all hold with the
opcode present.

This directly answers an early concern: could appending a guard check break
additivity or one of the other invariants swap-vm depends on? It does not —
because the opcode is read-only and terminal, it is observationally a no-op
on every amount the AMM computes; it can only reject a swap outright, never
change its size or price. The test wires the guard with an enormous,
unreserved maker balance so `headroom() >= amountOut` for every amount the
harness probes — the guard is dispatched on every swap and quote in the run,
it just never has cause to revert, which is exactly the "does not perturb
pricing" case the invariant suite is meant to catch.

## Tests

Verified with a full `forge test --summary` run in this directory: **11
tests across 7 suites, 0 failures** (the Sepolia fork test included — it ran
against the public fallback RPC since no `SEPOLIA_RPC_URL` was set locally).

- `BuildProbe.t.sol` — 1 test, confirms the vendored swap-vm build and our
  router both compile and deploy under `via_ir`
- `SolvencyGuardInstruction.t.sol` — 3 tests, the opcode in isolation: passes
  within headroom, reverts `InsufficientHeadroom` over headroom, parses the
  guard address correctly out of its args
- `GuardedRouterDispatch.t.sol` — 2 tests, the router deploys and
  `Opcode.SolvencyGuard` is confirmed at index `0x21`
- `SwapVMSolvency.t.sol` — 2 tests, integration: a maker ships to the guarded
  router and `CoveredCallApp` off one balance; a SwapVM AMM swap is allowed
  exactly at the headroom boundary and blocked one wei past it (ablation:
  same setup, only the requested amount differs)
- `CoreInvariants.t.sol` — 1 test (`test_guardOpcodePreservesInvariants`),
  swap-vm's own invariant harness run with the opcode present, described above
- `SwapVMDemoFork.t.sol` — 1 test, a narrated end-to-end demo of the shared
  balance under the guard opcode (see the file's own header for why it runs
  against a locally-deployed, unmodified Aqua rather than switching forks
  mid-test — a local `Aqua()` deploy is the genuine, unmodified Aqua bytecode)
- `SwapVMOnchainDemoFork.t.sol` — 1 test, forks Sepolia and replays the full
  sell → AMM-swap-in-headroom → over-pull-blocked → exercise sequence against
  the already-deployed `GuardedAquaSwapVMRouter` and the real Sepolia Aqua,
  as a dry run before broadcasting the real transactions below

## Build / run

```bash
cd swapvm
npm install          # @1inch/solidity-utils, @1inch/aqua, OpenZeppelin, forge-std
forge test            # via_ir; the Sepolia fork test needs SEPOLIA_RPC_URL,
                       # or falls back to a public Sepolia RPC if unset
```

`node_modules/` is gitignored (see `.gitignore`), along with `out/`,
`cache/`, `broadcast/`, and `.env`.

## On-chain (Sepolia)

`GuardedAquaSwapVMRouter` was redeployed to Sepolia against the **real Aqua**
deployment, `0x1111113CCf1426A8E30e2bfF5E005d929bF6a90a` (same address as
mainnet). WETH/USDC are mock ERC20s because the real tokens aren't deployed on
Sepolia; the guard and router logic are token-agnostic (no token address is
hardcoded in `src/`).

**Router redeploy** — [`0x3aDdeB15B29d958c58013f1Fd5CB7aF9BE804E61`](https://sepolia.etherscan.io/address/0x3aDdeB15B29d958c58013f1Fd5CB7aF9BE804E61)
deploy tx: [`0x9e0cefa998e6b56d6e826dac506899e1dcb7f5ddbed25ca8e3ce5a3a4b18aecd`](https://sepolia.etherscan.io/tx/0x9e0cefa998e6b56d6e826dac506899e1dcb7f5ddbed25ca8e3ce5a3a4b18aecd)

**Full guarded-swap flow**, driven by `SwapVMOnchainDemo` at
[`0x9224D4a50b2b9947877c6D50fC46AbB0Dd845dd6`](https://sepolia.etherscan.io/address/0x9224D4a50b2b9947877c6D50fC46AbB0Dd845dd6):

| Step | Result | Transaction |
|---|---|---|
| Deploy stack + ship both legs | success | [`0x5a84db5227bf680811abcfc86571770227adb9a6dd002e2bfb4cdbeff551b0c9`](https://sepolia.etherscan.io/tx/0x5a84db5227bf680811abcfc86571770227adb9a6dd002e2bfb4cdbeff551b0c9) |
| `sellCall()` — 300 USDC premium, 6 WETH reserved | success | [`0xf6587a08c78526fbf912897dd0dd5646080df443015e626ed31dd05347d15088`](https://sepolia.etherscan.io/tx/0xf6587a08c78526fbf912897dd0dd5646080df443015e626ed31dd05347d15088) |
| `ammSwapInHeadroom()` — SwapVM AMM swap pulls exactly to the boundary | success | [`0x0cdf3c2e667b49b42c6f062cfc6dae077fade9d3e1eb0e3c76ae53040bb77356`](https://sepolia.etherscan.io/tx/0x0cdf3c2e667b49b42c6f062cfc6dae077fade9d3e1eb0e3c76ae53040bb77356) |
| **`tryOverPull()` — over-pull blocked by our opcode** | **failed (status 0), by design** | [`0xb9a3277ca107d22132addb624a558f4e542e2979e172bc950512e80487ed37d4`](https://sepolia.etherscan.io/tx/0xb9a3277ca107d22132addb624a558f4e542e2979e172bc950512e80487ed37d4) |
| `exercise()` — 6 WETH delivered to buyer | success | [`0x1d7399b9695687babfd6ce16fc00ef7c67978b33938af2109d526ce2888249c1`](https://sepolia.etherscan.io/tx/0x1d7399b9695687babfd6ce16fc00ef7c67978b33938af2109d526ce2888249c1) |

The **failed** `tryOverPull` transaction is the headline result: a publicly
verifiable Sepolia transaction where our custom SwapVM opcode blocked a swap
that would have pulled more WETH than the sold covered call could spare —
`InsufficientHeadroom` reverting inside `GuardedAquaSwapVMRouter`, on a live
chain, in the same block-explorer trail as the rest of the flow. Final
on-chain state: the maker delivered all 6 WETH to the option buyer via
`exercise()`, and the reservation was released.

## Bounty alignment

- Official Aqua used (`0x1111113CCf1426A8E30e2bfF5E005d929bF6a90a`, both in
  fork tests and on Sepolia).
- Modified SwapVM, redeployed by us (`GuardedAquaSwapVMRouter` at
  `0x3aDdeB15B29d958c58013f1Fd5CB7aF9BE804E61`) — an allowed redeployment of a
  modified SwapVM contract, not the stock router.
- A custom opcode / our own instruction (`Opcode.SolvencyGuard`, 0x21),
  proven not to break SwapVM's core invariants.
- On-chain token transfers demonstrated: real Sepolia transactions above, plus
  the local-fork and mainnet-fork test suites.

## Licensing

`vendor/` is `1inch/swap-vm` source, license `LicenseRef-Degensoft-SwapVM-1.1`
(source-available, not open source) — its files keep their original SPDX
headers and `© 2025 Degensoft Ltd` copyright notices, including
`OpcodeList.sol`, which we touched only to rename the one unused `_21`
placeholder to `SolvencyGuard`. This repo does not relicense vendored code.
All new files under `src/`, `test/`, and `script/` in this sub-project are
MIT, matching the parent repo, and are written to clearly extend specific
swap-vm symbols (`SwapVM`, `AquaOpcodes`, `Opcode`) rather than fork them.
