# Shared-Collateral Covered Call on Aqua

**Date:** 2026-07-24
**Status:** Approved for planning

## Summary

A pair of Aqua apps that let a single wallet balance simultaneously back two
positions — a constant-product AMM leg and a sold covered call — with a shared
`SolvencyGuard` that guarantees the sold option is honored no matter how the AMM
leg trades.

This is a position that cannot exist without Aqua. Because Aqua tracks *virtual*
balances while tokens stay in the maker's wallet, the same 10 WETH can be
allocated to several strategies at once. That capability is also Aqua's sharpest
edge, and the guard is what makes it safe to use.

## Motivation

`Aqua.pull()` is:

```solidity
IERC20(token).safeTransferFrom(maker, to, amount);
```

Aqua never checks that the maker can cover the transfer. So over-allocation —
20 virtual WETH against 10 real WETH — is already permitted today, and already
fails today. It fails as an **opaque ERC20 revert, decided by whichever taker
arrives first**.

The guard does not invent this problem. It converts an unprioritized race into an
explicit reservation with defined precedence, so a maker can sell an option
against collateral that is also earning AMM fees, and know the option will be
honored.

## Scope

**In scope**

- `SolvencyGuard` — permissionless, self-authorizing collateral reservations
- `CoveredCallApp` — sell a call, collect premium, American exercise
- `GuardedXYCApp` — constant-product AMM that respects reservations
- Foundry test suite against deployed Aqua on a mainnet fork
- A demo script narrating the P&L

**Out of scope (stretch, tracked separately)**

- SwapVM custom opcodes (Phase 2)
- UI (Phase 3)

**Explicitly not attempted**

- Option pricing. The premium is a parameter chosen by the maker, not derived
  from a volatility model.
- Liquidation, margin, or partial collateralization. The call is fully covered
  by construction.

## Architecture

```
SolvencyGuard.sol                       singleton, no admin, no upgrade key
  reservations[maker][token][app][strategyHash] → uint256
  totalReserved[maker][token]                   → uint256

CoveredCallApp.sol   is AquaApp         the obligation leg
  calls[strategyHash] → { holder, outstanding, settled }

GuardedXYCApp.sol    is AquaApp         the yield leg
  mirrors examples/apps/XYCSwap.sol, plus a solvency post-condition
```

### Authorization model

The guard has no owner and no allowlist. `ship()` *is* the authorization:

```solidity
function reserve(address maker, bytes32 strategyHash, address token, uint256 amount) external {
    (uint256 shipped,) = AQUA.rawBalances(maker, msg.sender, strategyHash, token);
    require(amount <= shipped, ExceedsShippedBalance(maker, token, amount, shipped));
    ...
}
```

An app can only reserve collateral a maker voluntarily shipped **to that app, for
that strategy**. `decrease()` and `release()` are keyed on `msg.sender`, so only
the creating app can modify its own reservation.

### The invariant

Asserted as a post-condition at the end of every guard-aware swap:

```
∀ maker, token:   IERC20(token).balanceOf(maker)  ≥  totalReserved[maker][token]
```

A post-condition rather than pre-flight arithmetic: no subtraction to get wrong,
and it captures the net effect of both `pull` and `push` in one check.

### Stated trust assumptions

These are real limits, documented rather than hidden.

1. **The guarantee is scoped to guard-aware apps.** A maker who also ships to an
   unguarded third-party app can still be drained below the reservation. The
   guard constrains code that opts in; it cannot constrain code that ignores it.
2. **A buggy or malicious app the maker ships to can reserve and never release**,
   griefing the maker's other strategies. Bounded by what was shipped to that
   app, and the maker chose to ship there.

## Findings from the Aqua source

Read from `1inch/aqua@main`. Each of these changed the design.

### Swaps are flash-callback; the taker must be a contract

`examples/apps/XYCSwap.sol:106-108`:

```solidity
AQUA.pull(strategy.maker, strategyHash, tokenOut, amountOut, to);
IXYCSwapCallback(msg.sender).xycSwapCallback(...);
_safeCheckAquaPush(strategy.maker, strategyHash, tokenIn, balanceIn + amountIn);
```

Output leaves first; the taker's callback must call `AQUA.push(...)`. Since
`push` does `safeTransferFrom(msg.sender, maker, amount)`, an EOA taker cannot
participate. Tests require a taker harness contract.

### The call leg does not need the callback

Because `push` transfers from `msg.sender`, the app can hold tokens briefly and
push them itself — collecting payment *before* delivering collateral:

```solidity
IERC20(strikeAsset).safeTransferFrom(holder, address(this), amountIn);
IERC20(strikeAsset).forceApprove(address(AQUA), amountIn);
AQUA.push(maker, address(this), strategyHash, strikeAsset, amountIn);
AQUA.pull(maker, strategyHash, collateral, collateralOut, holder);
```

Payment precedes delivery, so `CoveredCallApp` needs neither
`nonReentrantStrategy` nor a callback interface. Strictly safer than the AMM leg.

### The call leg must ship BOTH tokens

`Aqua.push()` requires the strategy to be active for the pushed token
(`Aqua.sol:75`):

```solidity
require(tokensCount > 0 && tokensCount != _DOCKED, PushToNonActiveStrategyPrevented(...));
```

Shipping only `[WETH]` leaves `tokensCount == 0` for USDC and exercise would
revert. The maker must ship `[collateral, strikeAsset]` with
`[notional, 0]`, and must later dock both.

### `dock()` is terminal for a strategyHash

`ship` requires `balance.tokensCount == 0` (`Aqua.sol:48`); `dock` sets it to
`_DOCKED = 0xff`, not back to 0. A docked strategy can never be re-shipped —
**re-parameterization requires a new salt**. `dock` also requires
`tokensCount == tokens.length`, so every token must be docked in one call.

### `swapExactIn` is not virtual

`_quoteExactIn` / `_quoteExactOut` are `virtual`, but the external swap entry
points are not. `GuardedXYCApp` therefore mirrors `XYCSwap`'s ~60-line structure
rather than inheriting it.

### The deployed contract is `AquaRouter`

`AquaRouter is Aqua, Simulator, Multicall, Rescuable`. Reachable through the
plain `IAqua` interface.

### Licensing

Aqua is `LicenseRef-Degensoft-Aqua-Source-1.1` — source-available, not open
source. Files derived from Aqua examples retain the original license header and
copyright notice. This repo does not relicense them.

## Interfaces

### SolvencyGuard

```solidity
interface ISolvencyGuard {
    error ExceedsShippedBalance(address maker, address token, uint256 requested, uint256 available);
    error InsufficientHeadroom(address maker, address token, uint256 balance, uint256 reserved);
    error ReservationExists();
    error NoReservation();

    function totalReserved(address maker, address token) external view returns (uint256);
    function reservationOf(address maker, address token, address app, bytes32 strategyHash)
        external view returns (uint256);
    function headroom(address maker, address token) external view returns (uint256);

    function reserve(address maker, bytes32 strategyHash, address token, uint256 amount) external;
    function decrease(address maker, bytes32 strategyHash, address token, uint256 amount) external;
    function release(address maker, bytes32 strategyHash, address token) external;
    function assertSolvent(address maker, address token) external view;
}
```

`headroom` returns `0` rather than underflowing when the balance is already below
the reservation.

### CoveredCallApp

```solidity
struct Strategy {
    address maker;
    address collateral;    // WETH
    address strikeAsset;   // USDC
    uint256 notional;      // collateral units offered
    uint256 strike;        // strikeAsset per 1e18 collateral, e.g. 4000e6
    uint256 premium;       // strikeAsset, total, for the full notional
    uint40  expiry;
    bytes32 salt;
}

struct CallState {
    address holder;
    uint256 outstanding;   // collateral units still deliverable
    bool    settled;
}

error AlreadySold();
error NotHolder();
error Expired();
error NotYetExpired();
error ExceedsOutstanding(uint256 requested, uint256 outstanding);
error InsufficientShippedCollateral(uint256 shipped, uint256 notional);
```

`strategyHash = keccak256(abi.encode(strategy))`, matching the exact bytes passed
to `ship()`.

**`buy(Strategy)`** — requires `block.timestamp < expiry`, no existing holder, and
`rawBalances(maker, this, hash, collateral) >= notional`. Transfers `premium` from
buyer to maker, records the holder, and calls `guard.reserve(...)`.

**`exercise(Strategy, uint256 collateralOut)`** — holder only, before expiry,
`collateralOut <= outstanding`. Computes
`amountIn = ceilDiv(collateralOut * strike, 1e18)`.

Ordering is load-bearing:

1. `guard.decrease(maker, hash, collateral, collateralOut)`
2. `safeTransferFrom(holder → this)`, `forceApprove`, `AQUA.push(...)`
3. `AQUA.pull(maker, hash, collateral, collateralOut, holder)`
4. `outstanding -= collateralOut`

The reservation is decremented **before** the pull, so wallet balance and
`totalReserved` fall together and the invariant holds throughout. This app does
not call `assertSolvent` — it is drawing down its own reservation, not consuming
someone else's headroom.

**`expire(Strategy)`** — callable by anyone at or after expiry. Zeroes
`outstanding`, sets `settled`, releases the reservation.

Reservation is created at `buy()`, **not** at `ship()`: an unsold call is not an
obligation and must not constrain the AMM leg.

**Premium is a plain `safeTransferFrom(buyer → maker)`, not an `AQUA.push`.**
`push` transfers to the maker's wallet regardless, so the only thing pushing
would add is a virtual-balance credit — and nothing reads the call strategy's
`strikeAsset` balance (unlike the AMM leg, where balances drive the curve), while
`dock` zeroes virtual balances without transferring. The credit would cost an
extra approve and an app custody hop to change a number no code consults. Demo
P&L reads wallet-balance deltas.

### GuardedXYCApp

`XYCSwap`'s `Strategy` and constant-product math unchanged. Both swap entry
points gain a final line:

```solidity
GUARD.assertSolvent(strategy.maker, tokenOut);
```

Only `tokenOut` is asserted — `push` can only increase `tokenIn`, so it cannot
break the invariant.

### Rounding

All rounding favors the maker, matching SwapVM's convention:

- exercise `amountIn` = `ceilDiv(collateralOut * strike, 1e18)` — rounds **up**
- AMM `amountOut` — rounds **down** (inherited from `XYCSwap`)

## Lifecycle

Demo parameters are chosen so that **both legs are genuinely live at the same
time**. An earlier draft used notional 10 WETH against a 10 WETH wallet, which
drops headroom to zero the instant the call sells — the guard is visible, but the
AMM leg freezes completely and the "one balance earns twice" claim dies at
exactly the moment it should be demonstrated. Notional is 6 of 10 so there is
real residual headroom, and the guard binds at a *boundary* rather than at t=0.

The strike sits above the AMM leg's own implied price, so the narrative is
coherent: the maker quotes a market at 4000 and has sold a 4400 call on the same
coins. Note the strike need not track real mainnet spot — the AMM leg is the
maker's own quoted curve, determined by the balances they ship, so the mechanics
are self-consistent at any pinned block. Spot affects only plausibility.

```
T0  maker wallet: 10 WETH + 50k USDC; approves both to Aqua       once, forever

T1  ship(CoveredCallApp, abi.encode(callStrategy),
         [WETH, USDC], [6e18, 0])          strike 4400e6, premium 300e6, +7d
T2  ship(GuardedXYCApp,  abi.encode(xycStrategy),
         [WETH, USDC], [10e18, 40_000e6])  implied 4000 USDC/WETH

    16 virtual WETH against 10 real WETH. Legal — and today, a race.
    reserved = 0, so the AMM leg is unconstrained while the call is unsold.

T3  buyer.buy(callStrategy)     → 300 USDC premium to maker's wallet
                                → guard.reserve(maker, WETH, 6e18)
    headroom = 10 − 6 = 4 WETH        ← both legs live simultaneously

T4a AMM sells 4 WETH            → headroom 0, still solvent ✓
T4b AMM sells 1 more WETH       → pull ✓ callback ✓ push ✓
                                → assertSolvent ✗ REVERT      boundary, not cliff
T4c AMM buys WETH instead       → maker WETH 6→8 → headroom 2 → OK

    The reservation blocks one direction and leaves the other open, so the
    AMM leg can earn its way back into headroom. That asymmetry is the product.

T5  holder.exercise(6e18)       → push 26_400e6 USDC, pull 6 WETH
                                → SUCCEEDS even with the AMM drawn to the line
                                → outstanding 6→0, reservation released

T6  (unexercised variant) expire() after +7d → release → full headroom restored

T7  dock both strategies (all tokens each). Re-shipping needs a NEW salt.
```

Maker's outcome: 300 USDC premium **plus** AMM spread on 4 WETH of flow, both
earned on the same 10 WETH, with the sold call honored throughout.

## Error handling

| Condition | Behavior |
|---|---|
| AMM pull would break a reservation | revert `InsufficientHeadroom` |
| App reserves more than it was shipped | revert `ExceedsShippedBalance` |
| Second `buy` on a sold call | revert `AlreadySold` (app checks `holder` first) |
| Guard asked to double-reserve one key | revert `ReservationExists` (defence in depth) |
| `buy` / `exercise` at or after expiry | revert |
| `exercise` by a non-holder | revert |
| `exercise` above `outstanding` | revert |
| `expire` before expiry | revert |
| Swap against a docked strategy | revert `SafeBalancesForTokenNotInActiveStrategy` (Aqua) |
| Re-ship with the same salt | revert `StrategiesMustBeImmutable` (Aqua) |
| Taker fails to push in callback | revert `MissingTakerAquaPush` (AquaApp) |
| Maker's wallet drained externally | `headroom` returns 0; AMM pulls revert until restored |

The last row is deliberate: the guard cannot stop a maker from moving their own
tokens. It makes the consequence explicit and non-racing instead of surfacing as
an opaque ERC20 failure.

## Testing

Foundry, mainnet fork, pinned block for determinism.

### Phase 0 — de-risk before building

Resolve the two things the source cannot settle:

- **Which address is Aqua.** The protocol README says `0x499943e7…`; the SDK says
  `0x1111113ccf…`. Check `extcodesize` and call `rawBalances` on both; use
  whichever answers.
- **That the harness round-trips** — `deal()`, approvals, and one stock `XYCSwap`
  swap end to end.

If Phase 0 fails, everything downstream is built on sand.

### Option mechanics

- premium transfers and reservation is created on `buy`
- double sale reverts
- `buy` after expiry reverts
- exercise delivers exactly `ceilDiv(collateralOut * strike, 1e18)` in
- only the holder may exercise; non-holder reverts
- exercise after expiry reverts
- partial exercise decrements the reservation
- full exercise zeroes it
- `expire` releases; `expire` before expiry reverts

### Solvency — the core claim

| Test | Proves |
|---|---|
| `test_ammFree_whenCallUnsold` | no obligation ⇒ no constraint |
| `test_ammReverts_whenPullBreaksReservation` | the guard bites |
| `test_ammAllowed_whenPushGrowsHeadroom` | the leg earns its way back |
| `test_ammAllowed_upToExactHeadroom` | boundary is exact, not off-by-one |
| `test_exerciseSucceeds_afterAmmDrainedToReservation` | the option is actually honored |
| `invariant_walletCoversReservations` | actor-based fuzz across both legs |

`test_exerciseSucceeds_afterAmmDrainedToReservation` is the test that matters
most. It is the difference between "we added a check" and "we made a sold option
safe under shared collateral."

### Aqua semantics discovered during design

- same-salt re-ship reverts `StrategiesMustBeImmutable`
- new-salt re-ship succeeds
- partial-token `dock` reverts
- swap against a docked strategy reverts

### Demo

`script/Demo.s.sol` runs the full lifecycle and prints the narrative: premium
earned *and* AMM fees earned on the same 10 WETH, with the guard preventing the
overdraw at T4a.

## Phasing

| Phase | Content | Status |
|---|---|---|
| 0 | Scaffold, verify Aqua address, stock `XYCSwap` swap on fork | must pass first |
| 1 | Guard + both apps + full test suite + demo script | the deliverable |
| 2 | SwapVM `_coveredCall1D` + `_solvencyGuardXD` opcodes | stretch |
| 3 | Minimal UI — two legs, live headroom, exercise button | stretch |

## Risks

| Risk | Likelihood | Mitigation |
|---|---|---|
| Aqua address ambiguity | low | Phase 0 resolves in ~30 min |
| Callback harness wiring | low | working reference in `examples/test/XYCSwap.t.sol` |
| Fork RPC flakiness / rate limits | medium | pin block; cache; local fallback if needed |
| Phase 2 breaks SwapVM `CoreInvariants` | **high** | see below |

**On Phase 2:** a reservation makes the effective swap curve state-dependent in a
way that can violate SwapVM's additivity invariant — splitting a trade around a
reservation boundary may not equal one combined trade. Phase 2 may therefore end
in a documented finding ("this class of guard is incompatible with invariant #2
as stated") rather than green tests. That is a legitimate result and is better
identified now than at hour 20. Phase 1 does not depend on it.
