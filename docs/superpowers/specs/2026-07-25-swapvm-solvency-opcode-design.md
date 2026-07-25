# SwapVM Solvency-Guard Opcode (Sub-project A)

**Date:** 2026-07-25
**Status:** Approved for planning
**Branch:** `feat/swapvm-integration`

## Summary

Add a custom SwapVM instruction, `_solvencyGuard`, and ship it in a **modified,
self-deployed `GuardedAquaSwapVMRouter`**, so a maker can run a SwapVM
constant-product AMM and our covered call against **one shared Aqua balance** —
with the AMM unable to drain collateral the covered call has reserved. The
guarantee our `SolvencyGuard` already provides for `GuardedXYCApp` becomes native
to SwapVM bytecode.

This is the headline "utilize SwapVM" deliverable. It directly matches the
bounty's invitation to *"modify SwapVM opcodes and define your own instructions"*
and its allowance for *"redeployments of a modified SwapVM contract."*

## Motivation

The existing project proves one wallet balance can back a covered call and our
own AMM (`GuardedXYCApp`) safely. SwapVM is 1inch's programmable-swap layer that
*also* sources liquidity from Aqua. Left alone, a SwapVM AMM sharing the maker's
balance would reintroduce exactly the bug our fuzzer found: it would pull
collateral the option needs, because stock SwapVM knows nothing about our
reservation. The custom opcode closes that — inside SwapVM itself.

## What the spike established (feasibility, all green)

Verified against `1inch/swap-vm@main`, cloned and built:

- **Builds cleanly.** `npm install` of its deps (`@1inch/solidity-utils@6.9.10`,
  `@1inch/aqua#v1.0.0`, `@openzeppelin/contracts@5.4.0`, `forge-std@v1.11.0`)
  then `forge build` (solc 0.8.30, `via_ir=true`, optimizer 700) succeeds and
  produces the `AquaSwapVMRouter` artifact.
- **Opcodes are extended by overriding `_dispatch`.** `SwapVM._dispatch(Context,
  uint256 opcode, bytes)` is `virtual` (`src/SwapVM.sol:348`). `AquaSwapVMRouter`
  routes it to `AquaOpcodes._runOpcode`, whose `else` branch reverts
  `UnknownOpcode`. So a subclass can handle a new opcode index and delegate the
  rest to `_runOpcode` — **no edit to swap-vm's core or its `Opcode` enum.**
- **The `Opcode` enum has free slots** (`_21`, `_27`, … in the 0x20–0x3f
  "conditions & access guards" band) — a natural semantic home for a guard check.
- **Shared-balance model matches ours.** In Aqua mode the maker
  `aqua.ship(address(router), program, tokens, amounts)` with
  `useAquaInsteadOfSignature: true`; during a swap the VM does
  `AQUA.pull(maker, orderHash, token, amount, to)` (`src/SwapVM.sol:341`) and
  `AQUA.push(maker, address(this), orderHash, tokenIn, amountIn)` (line 262) —
  the same pull/push that drains the maker's real wallet, which is what
  `SolvencyGuard` watches.
- **Hook fallback confirmed.** `postTransferOut` fires after collateral leaves the
  maker (`src/SwapVM.sol:323`); if the opcode path fails invariant testing we
  drop to a `postTransferOut → assertSolvent` adapter using the official router.
  (Sub-project D, not built unless needed.)
- **SwapVM is deployed** on mainnet and Sepolia (`0x8fdd04…`, 22640 bytes) — but
  because we *modify* the router we deploy our **own** router; it still uses the
  **official Aqua** (`0x1111113CCf1426A8E30e2bfF5E005d929bF6a90a`).

## Architecture

```
vendored (source-available, headers kept):
  swap-vm src/ + its deps

new:
  src/swapvm/GuardedAquaSwapVMRouter.sol
      is SwapVM + AquaOpcodes (swap-vm)
      overrides _dispatch:
          if (opcode == OP_SOLVENCY_GUARD) _solvencyGuard(ctx, args);
          else                             _runOpcode(ctx, opcode, args);

  src/swapvm/SolvencyGuardInstruction.sol   (the _solvencyGuard handler)

unchanged:
  src/SolvencyGuard.sol
  src/CoveredCallApp.sol
```

`OP_SOLVENCY_GUARD` is a `uint256 constant` set to a currently-unused enum index
(default `0x21`). We do **not** edit swap-vm's `Opcode` enum — keeping the
vendored source pristine and our addition cleanly separable.

## The instruction

```solidity
error InsufficientHeadroom();

/// @dev Terminal check appended to a maker's Aqua AMM program. `ctx.swap.amountOut`
///      is the amount the swap will pull FROM the maker; it must fit within the
///      free headroom the maker's SolvencyGuard reports. Read-only: never mutates
///      swap amounts, so it cannot affect pricing or SwapVM's core invariants.
/// @param args  20-byte SolvencyGuard address chosen by the maker in their program
function _solvencyGuard(Context memory ctx, bytes calldata args) internal view {
    address guard = address(bytes20(args));
    uint256 free = ISolvencyGuard(guard).headroom(ctx.query.maker, ctx.query.tokenOut);
    require(ctx.swap.amountOut <= free, InsufficientHeadroom());
}
```

### Why a predictive check (not post-transfer)

Opcodes run during program execution, **before** the settlement `AQUA.pull`. So
the opcode cannot observe the post-pull balance directly. It doesn't need to:
`ctx.swap.amountOut` is exactly what will be pulled, and
`headroom = balanceOf(maker) − totalReserved` is the current free balance.
`amountOut <= headroom` is equivalent to
`balanceOf(maker) − amountOut >= totalReserved` — the post-condition our
`GuardedXYCApp` enforces after its pull. Same guarantee, evaluated one step
earlier.

### Maker opts into their own guard

The guard address is read from the maker's program bytes, so a maker enforces
*their own* `SolvencyGuard`. This mirrors the project's existing authorization
model: `ship()` is the authorization; the maker chooses what constrains their
collateral. No governance, no allowlist.

### Quote/swap duality

The opcode also runs in quote (`isStaticContext`) mode. `headroom` is a view, so
quoting an over-headroom swap reverts too — correct: `quote()` should reflect
that the swap would fail.

## Program composition

A maker's guarded Aqua AMM program becomes:

```
[ <existing Aqua AMM opcodes: xycSwap, fee, …>, _solvencyGuard(guardAddr) ]
```

built with swap-vm's `ProgramBuilder`. Program instruction encoding is
`[opcode_index:1][args_length:1][args:N]`; the plan pins the exact builder call
(`p.build(OP_SOLVENCY_GUARD, abi.encodePacked(guardAddr))` or equivalent) against
swap-vm's `ProgramBuilder` API.

## Lifecycle

```
T1  maker ships 10 WETH + 40k USDC  → GuardedAquaSwapVMRouter (AMM program w/ _solvencyGuard)
T2  maker ships  6 WETH             → CoveredCallApp   (strike 4400, premium 300)
    (16 virtual WETH vs 10 real — same over-allocation as the base project)

T3  buyer.buy(callStrategy)  → guard reserves 6 WETH; headroom = 4

T4a SwapVM swap pulls ≤ 4 WETH  → _solvencyGuard: amountOut ≤ 4 ✓  → executes
T4b SwapVM swap pulls  5 WETH   → _solvencyGuard: 5 ≤ 4 ✗  → REVERT InsufficientHeadroom
T4c SwapVM swap adds WETH back  → headroom grows, as before

T5  holder exercises 6 WETH → honored; reservation released
```

## Error handling

| Condition | Behavior |
|---|---|
| SwapVM swap would pull > headroom | revert `InsufficientHeadroom` (in-VM) |
| Guard address arg malformed / zero | revert (bad program; maker's error) |
| Opcode index collides with a base opcode | prevented — `OP_SOLVENCY_GUARD` is an unused index; override checks it before delegating |
| Quote of an over-headroom swap | reverts (correct, mirrors swap) |

## Testing

- **Unit** (`test/swapvm/SolvencyGuardInstruction.t.sol`): the opcode passes when
  `amountOut <= headroom`, reverts `InsufficientHeadroom` otherwise; guard address
  parsed from args correctly.
- **CoreInvariants**: run swap-vm's own invariant harness on a program that
  includes `_solvencyGuard`, proving exact-in/out symmetry, additivity, and
  monotonicity are preserved. This substantiates "safe to add." The plan locates
  swap-vm's invariant base/utilities and wires our program in.
- **Integration** (`test/swapvm/SwapVMSolvency.t.sol`, mainnet or Sepolia fork):
  maker ships to our router + `CoveredCallApp`; sell the call; a SwapVM AMM swap
  is blocked at the reservation boundary and allowed within it; exercise still
  honored. Mirrors the base project's `Solvency.t.sol`, AMM = SwapVM.
- **On-chain**: redeploy `GuardedAquaSwapVMRouter` to Sepolia; run
  block/allow/exercise for real tx hashes (bounty requires on-chain demo). Uses
  official Aqua + our modified router redeploy (both bounty-permitted).

## Build integration (the real chore)

Our project uses `lib/` git submodules; swap-vm uses `node_modules` remappings.
The plan reconciles this: vendor swap-vm `src/` under `lib/` or `src/vendor/swapvm/`,
add remappings for `@1inch/solidity-utils`, `@1inch/aqua`, and align OZ (ours
v5.3.0 vs swap-vm's v5.4.0 — verify compatibility or bump). Enable `via_ir` for
the swap-vm compilation units. This is mechanical but non-trivial; it is the
first plan task and gates the rest, exactly like Phase 0 did.

## Risks

| Risk | Likelihood | Mitigation |
|---|---|---|
| Vendoring + remapping/OZ-version reconciliation | Medium | First plan task; spike already proved swap-vm builds standalone |
| `via_ir` compile times slow iteration | Low-Med | Compile swap-vm units once; keep our contracts small |
| CoreInvariants harder to wire than expected | Medium | Opcode is read-only/terminal so invariants *should* hold; if the harness is intractable, the invariant argument is made analytically and noted |
| Opcode/hook parity edge case | Low | Hook fallback (D) enforces the identical post-condition |

## Scope boundary

**In:** vendored swap-vm, `GuardedAquaSwapVMRouter`, `_solvencyGuard`, unit +
invariant + integration tests, Sepolia redeploy demo.

**Out (own specs later):** yield-bearing collateral (B), tokenized options +
SwapVM secondary market (C), hook fallback (D — only if invariant testing fails),
unified cross-feature demo/README (E). Tertiary market: cut.

## Licensing

swap-vm is `LicenseRef-Degensoft-SwapVM-1.1` (source-available, not open source).
Vendored files keep their SPDX headers and `© 2025 Degensoft Ltd` notices. Our
new files (`GuardedAquaSwapVMRouter`, the instruction, tests) are MIT and clearly
mark which swap-vm symbols they extend. We do not relicense vendored code.

> **Implementation note (2026-07-25):** the plan and shipped code took the cleaner path of renaming the reserved enum slot `_21`→`SolvencyGuard` in the vendored `OpcodeList.sol` (a one-line, index-preserving edit) rather than leaving the enum untouched. This supersedes the "do not edit the enum" wording above; `swapvm/README.md` documents the real behavior.
