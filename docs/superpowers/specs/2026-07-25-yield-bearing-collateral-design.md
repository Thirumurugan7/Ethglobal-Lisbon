# Yield-Bearing Collateral (Sub-project B)

**Date:** 2026-07-25
**Status:** Approved for planning
**Branch:** `feat/yield-collateral` (created at implementation time)

## Summary

Demonstrate the Aqua superpower that no vault-based protocol has: **collateral
that keeps earning its native yield while simultaneously backing a sold covered
call and a live AMM.** Because Aqua never custodies tokens — they stay in the
maker's wallet with an approval — a yield-bearing collateral accrues the whole
time it backs both positions. The accrued yield automatically becomes extra
trading headroom, with zero change to our contracts.

## Motivation

Every vault protocol makes you deposit collateral, at which point it stops doing
its own job. Aqua doesn't. Our `SolvencyGuard` reads the maker's **live**
`balanceOf(collateral)`, so if the collateral is a rebasing yield token, its
balance grows over time and `headroom = balanceOf − totalReserved` grows with it.
The same capital earns yield **and** premium **and** AMM fees at once. This is the
project's strongest differentiator, made concrete with a real yield asset.

## Token choice: Aave v3 aToken (rebasing)

The demo needs the collateral's **balance** (not just its value) to grow, so the
guard's unit-based headroom visibly expands. That requires a rebasing token, and
among real assets the Aave v3 aToken is uniquely fork-friendly:

| Token | Rebases balance? | Accrues on a fork via `vm.warp` alone? | Verdict |
|---|---|---|---|
| **aEthWETH (Aave v3)** | yes | **yes** — `balanceOf` extrapolates the liquidity index from elapsed time, no oracle/action needed | ✅ primary |
| stETH (Lido) | yes | no — needs a Lido oracle report; plus 1–2 wei transfer quirk | ✗ fiddly |
| sDAI (Spark) | no (ERC-4626) | value only (needs `pot.drip()`); units fixed → headroom wouldn't grow | fallback |

So the collateral is real **aEthWETH**; its balance grows from genuine Aave
interest when we warp the fork.

## Contracts change: essentially nothing

Our `SolvencyGuard`, `CoveredCallApp`, and `GuardedXYCApp` are token-agnostic
(no hardcoded token addresses — already verified in the base project). aEthWETH
is a standard ERC20 whose `balanceOf` happens to grow. It "just works" as the
collateral token. The deliverable is therefore a **fork test + narrated demo +
a small Aave-supply helper**, not new protocol contracts.

## Lifecycle

```
mainnet fork
T0  fund maker: deal WETH → Aave Pool.supply(WETH, 10e18, maker) → maker holds ~10 aEthWETH
    maker approves Aqua for aEthWETH + USDC
T1  ship aEthWETH+USDC → GuardedXYCApp (AMM leg)
T2  ship aEthWETH      → CoveredCallApp (call leg, strike/premium as base project)
    (over-allocation as before: virtual > real)
T3  buyer.buy(call) → guard reserves N aEthWETH; headroom = balance − N
T4  vm.warp(Δt) → aEthWETH.balanceOf(maker) grows from REAL Aave interest
                → guard.headroom(maker, aEthWETH) grows by the accrued amount
    ASSERT headroom_after > headroom_before  (yield became trading room)
T5  AMM leg can now pull MORE aEthWETH than before the warp (the yield)
T6  holder exercises N → honored; maker delivered N aEthWETH units (grown)
    Maker kept: Aave yield + premium + AMM fees, all on one aEthWETH balance.
```

## Phase-0 spike (first task, de-risks the "fiddly" part)

Before building the demo, prove on a fork:
1. `deal(WETH, maker, 10e18)`, `Pool.supply(WETH, 10e18, maker, 0)` mints aEthWETH
   to the maker (verify `aEthWETH.balanceOf(maker) ≈ 10e18`).
2. After `vm.warp(block.timestamp + 30 days)`, `aEthWETH.balanceOf(maker)` has
   **grown** (real accrued interest), with no other action.
3. `aEthWETH.transferFrom` moves an exact unit amount (Aqua's pull works).

If Aave's fork behavior resists (e.g. a paused reserve or zero liquidity rate at
the pinned block), the documented fallback is **sDAI** (value-accrual demo,
narrated via the exchange rate instead of a growing balance). Report which was
used. Verify all addresses in the spike — they are cited from memory below.

## Addresses (verify in the spike)

- Aave v3 Pool: `0x87870Bca3F3fD6335C3F4ce8392D69350B4fA4E2`
- aEthWETH: `0x4d5F47FA6A74757f35C14fD3a6Ef8E3C9BC514E8`
- WETH: `0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2`
- USDC: `0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48`
- Aqua: `0x1111113CCf1426A8E30e2bfF5E005d929bF6a90a`

## Error handling / scope

| Condition | Behavior |
|---|---|
| Yield accrues (balance grows) | headroom grows; AMM gains capacity; all safe |
| AMM pull would exceed (grown) headroom | reverts `InsufficientHeadroom` (unchanged guard) |
| Exercise after yield accrual | delivers exactly `collateralOut` units (grown value); honored |

**Out of scope:** aTokens only grow, so there is no rebase-down/slashing edge
here. A slashable collateral (stETH under a slashing event) could push
`balanceOf` below the reservation, under-collateralizing the option through no
AMM action — a real concern for such assets, but not for aTokens, and not part
of B. Noted honestly rather than silently assumed away.

## Testing

- **Phase-0 spike test**: the three checks above, against real Aave on a fork.
- **Yield-into-headroom fork test** (`test/YieldCollateral.t.sol`): the full
  lifecycle; the load-bearing assertion is `headroom_after_warp >
  headroom_before_warp` by the accrued amount, and that the AMM can pull the
  extra while the option is still exercised in full. Reuses the base project's
  `SolvencyGuard`/`CoveredCallApp`/`GuardedXYCApp` unchanged.
- **Demo** (`script/YieldDemo.s.sol` or a narrated fork test): prints the three
  income streams (Aave yield, premium, AMM fee) accruing on one balance.

## Deliverables

`test/YieldCollateral.t.sol`, a small Aave-supply test helper, and a narrated
demo. No changes to `src/` protocol contracts. Mainnet-fork only (aTokens absent
on Sepolia); this sub-project does not add a Sepolia broadcast — the base project
and SwapVM sub-project already carry the on-chain proofs.

## Relationship to C

B establishes yield-bearing collateral. Sub-project C (tokenized options + SwapVM
secondary market) is independent and can use either plain or yield collateral;
the final combined demo may feature yield collateral under a tokenized, tradeable
option. B does not depend on C.
