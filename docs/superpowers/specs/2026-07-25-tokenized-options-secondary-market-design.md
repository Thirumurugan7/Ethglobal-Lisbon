# Tokenized Options + SwapVM Secondary Market (Sub-project C)

**Date:** 2026-07-25
**Status:** Approved for planning
**Branch:** `feat/tokenized-options` (created at implementation time)

## Summary

Make the covered-call position a **fungible ERC20** so it can be **resold on a
real SwapVM AMM**. A new `TokenizedCoveredCallApp` issues one `OptionToken` per
call series (minted to the buyer, burned on exercise); the option then trades on
a SwapVM Aqua-mode constant-product pool (`optionToken/USDC`), and any holder can
exercise. This adds the market layer — a secondary market for the written
options — on top of the collateral-sharing engine, and deepens SwapVM usage.

The certified base (`CoveredCallApp`, `SolvencyGuard`, `GuardedXYCApp`, the swapvm
sub-project) is **not modified** — C is additive.

## Motivation

The base project's covered call is single-holder and non-transferable
(`CoveredCallApp` stores one `holder` per series; `AlreadySold` blocks resale).
An option you cannot resell has no secondary market. Tokenizing the position as
an ERC20 makes it transferable and — crucially — tradeable on an AMM, since AMMs
trade ERC20s. Routing that trade through SwapVM turns SwapVM into the **options
exchange**, which is both a genuine product feature and the bounty's SwapVM
score multiplier.

## Components

```
src/OptionToken.sol
    minimal ERC20, 18 decimals; mint/burn callable ONLY by its issuer app.
    One instance per call series (deployed by the app on first buy).

src/TokenizedCoveredCallApp.sol   is AquaAppBase
    Strategy struct identical to CoveredCallApp:
      {maker, collateral, strikeAsset, notional, strike, premium, uint40 expiry, bytes32 salt}
    buy(Strategy):    deploy the series' OptionToken (first buy only), reserve
                      collateral in SolvencyGuard, take premium → maker,
                      MINT `notional` option tokens to the buyer.
    exercise(Strategy, amount):  permissionless — msg.sender must hold `amount`
                      option tokens. Burn them, decrement the guard reservation
                      by `amount`, collect strike, pull `amount` collateral to
                      msg.sender. Before expiry.
    expire(Strategy): after expiry, release the reservation. Unexercised tokens
                      become non-exercisable.
    optionTokenOf(strategyHash) → address   (view; the series' ERC20)

secondary market (no new contract)
    reuse the swapvm sub-project's GuardedAquaSwapVMRouter as a plain Aqua-mode
    XYC AMM for optionToken/USDC. The program is [XYCSwap] with NO SolvencyGuard
    opcode — option tokens are not reserved collateral, so no guard is needed on
    this pool. The seller ships optionToken+USDC to the router; a second buyer
    swaps USDC→optionToken via the MockTaker path (exactly the Task 4-6 flow).
```

### The one semantic change from `CoveredCallApp`

`exercise` becomes **permissionless**: there is no `holder` field; the right to
exercise is holding the `OptionToken`. Anyone (including a secondary buyer who
bought the option on SwapVM) can burn `amount` tokens to exercise `amount` of the
option. This transferability is the whole point — it is what makes the option a
tradeable market instrument.

### Guard integration (unchanged in spirit)

`TokenizedCoveredCallApp` uses the same `SolvencyGuard`. The invariant it
maintains: **the guard reservation equals the total outstanding OptionToken
supply for that series.** `buy` reserves `notional` and mints `notional`;
`exercise(amount)` burns `amount` and decrements the reservation by `amount`;
`expire` releases whatever remains. So the collateral backing always matches the
live option supply, and the collateral stays protected exactly as before (it can
still simultaneously back a collateral-side AMM under the guard — that is the
base project's shared-collateral property, orthogonal to C).

## Lifecycle

```
T0  maker approves collateral+strike to Aqua; ships collateral → TokenizedCoveredCallApp
T1  buyer1 buy()      → OptionToken(series) deployed; reserve N collateral;
                        premium (USDC) → maker; MINT N optionTok → buyer1
T2  buyer1 list       → approves Aqua for optionTok+USDC; aqua.ship(router,
                        [XYCSwap] program, [optionTok, USDC], [supply, quoteUSDC])
T3  buyer2 swap       → USDC → optionTok on the SwapVM AMM (buys the option)
T4  buyer2 exercise(M)→ burn M optionTok; pay M*strike/1e18 USDC; pull M collateral
T5  (unexercised)     → after expiry, maker expire() releases the reservation;
                        leftover optionTok can no longer be exercised
```

## Error handling

| Condition | Behavior |
|---|---|
| second `buy` of a series | revert `AlreadyIssued` (full notional minted on first buy) |
| `buy` at/after expiry | revert `Expired` |
| `exercise` by a non-holder / insufficient token balance | revert (ERC20 burn underflows / explicit check) |
| `exercise` above caller's token balance | revert |
| `exercise` at/after expiry | revert `Expired` |
| `expire` before expiry | revert `NotYetExpired` |
| `OptionToken.mint`/`burn` by anyone but the issuer app | revert `OnlyIssuer` |
| strike math | `amountIn = ceilDiv(amount * strike, 1e18)` — rounds up, maker-favoring (same as base) |

## Testing

- **Unit** (`test/tokenized/OptionToken.t.sol`): mint/burn restricted to the
  issuer; transfers behave as a normal ERC20; decimals = 18.
- **Unit** (`test/tokenized/TokenizedCoveredCall.t.sol`, mainnet fork): buy mints
  `notional` and reserves; a **non-buyer** who receives tokens can exercise
  (permissionless); partial exercise burns and decrements the reservation by
  exactly the amount; the guard reservation always equals outstanding supply;
  double-buy reverts; expire releases; post-expiry exercise reverts.
- **Integration** (`swapvm/test/OptionSecondaryMarket.t.sol`, fork): the full
  resale — buyer1 buys, lists optionTok/USDC on the SwapVM Aqua-mode AMM (our
  `GuardedAquaSwapVMRouter`, `[XYCSwap]` program), buyer2 swaps USDC→optionTok,
  buyer2 exercises. Reuses the swapvm sub-project's `AquaSwapVMTest`-style
  machinery; the `TokenizedCoveredCallApp`/`OptionToken` resolve via the
  `ryukendo/` remap.
- **Demo** (narrated fork test): prints the resale story — option minted, listed
  on SwapVM, bought by a second party, exercised by that second party.
- **Sepolia on-chain (stretch only):** a real resale broadcast, reusing the
  Task-6b driver pattern. The swapvm sub-project already carries the on-chain
  SwapVM proof, so this is optional; fork is sufficient for the bounty (forks are
  explicitly allowed) unless time permits.

## File structure

| File | Responsibility |
|---|---|
| `src/OptionToken.sol` | per-series ERC20, issuer-gated mint/burn |
| `src/interfaces/IOptionToken.sol` | `mint`/`burn`/`issuer` surface (optional; may inline) |
| `src/TokenizedCoveredCallApp.sol` | issue/exercise/expire tokenized covered calls |
| `test/tokenized/OptionToken.t.sol` | token unit tests |
| `test/tokenized/TokenizedCoveredCall.t.sol` | app lifecycle (fork) |
| `swapvm/test/OptionSecondaryMarket.t.sol` | resale via SwapVM AMM (fork) |
| `test/tokenized/TokenizedDemo.t.sol` or `script/` | narrated resale demo |
| `README.md` | a "Tradeable options on SwapVM" section |

## YAGNI cuts (deliberately out of scope)

- One `buy` per series mints the full notional — no tranche/partial issuance.
- No option-token order book beyond the AMM pool.
- No oracle/model pricing of the option — the SwapVM market prices it.
- No changes to `CoveredCallApp` or any certified contract.

## Licensing

`OptionToken` and `TokenizedCoveredCallApp` are original — MIT. They reuse
OpenZeppelin `ERC20` and the project's existing `AquaAppBase`/`SolvencyGuard`/
`IAqua`. The secondary-market test reuses vendored swap-vm (its existing
`LicenseRef-Degensoft-SwapVM-1.1` headers unchanged).

## Relationship to A and B

C is independent of B (works with plain or yield collateral) and reuses A's
SwapVM router as the option exchange. A final combined demo could feature
yield-bearing collateral (B) under a tokenized, SwapVM-traded option (C) sharing
one balance — but each sub-project stands alone.
