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

## The guard enforces solvency at two points

`SolvencyGuard` checks live wallet balance twice, not once:

1. **`reserve()`**, called from `CoveredCallApp.buy()`, checks that the
   reserving app was shipped enough (`amount <= shipped`, via
   `AQUA.rawBalances`) *and*, since the fix below, that the maker's **live
   wallet balance** still covers the new running total
   (`balanceOf(maker) >= totalReserved`) before the reservation is admitted.
2. **`assertSolvent()`**, called at the end of `GuardedXYCApp._settle()` after
   the taker's callback has pushed tokens back, blocks any AMM pull that would
   leave the wallet unable to cover an existing reservation.

This two-point enforcement was hardened after Task 9's invariant fuzzer
(`test/invariant/SolvencyInvariant.t.sol`) found a real bug: `reserve()`
originally checked only the static "shipped" ledger for the reserving app, not
the maker's live cross-leg balance. A **drain-first ordering** — pull WETH out
via the AMM leg *before* the call is ever sold, then sell the call — passed
both individually-legitimate checks and left `totalReserved` (6 WETH) greater
than the wallet's actual balance (4 WETH), with no reentrancy or exploit
involved. The fix adds the live-balance check to `reserve()` itself
(`src/SolvencyGuard.sol`); `CoveredCallApp.buy()` now reverts
`InsufficientHeadroom` in that ordering, and the regression is pinned by
`test_buyRevertsWhenAmmAlreadyDrainedCollateral` in `test/Solvency.t.sol`, plus
the invariant itself, which now passes.

## Trust assumptions

Stated plainly rather than buried:

1. **The guarantee only covers guard-aware apps.** A maker who also ships to an
   unguarded third-party app can still be drained below the reservation. The
   guard binds code that opts in; it cannot bind code that ignores it.
2. **An app the maker ships to could reserve and never release**, griefing their
   other strategies. Bounded by what was shipped to that app — a buggy app can
   still hold a reservation open forever if it never calls `decrease`/`release`.
3. **The guard cannot stop a maker moving their own tokens out of their
   wallet.** It reasons about `balanceOf(maker)`, not about custody; a maker
   who transfers collateral away directly (outside any Aqua app) breaks their
   own reservation on purpose. Nothing in this design — or in Aqua — prevents
   a maker from doing that to themselves.

## What's built

Everything below runs today. Deployment specifics are in
[`DEPLOYMENT.md`](DEPLOYMENT.md).

### Contracts (Sepolia, live)

| Piece | What it does |
|---|---|
| `SolvencyGuard` | reservations keyed by `(maker, token, app, strategyHash)`; no owner, no allowlist, no upgrade key |
| `CoveredCallApp` | sell / exercise / expire; reserves on `buy()` |
| `GuardedXYCApp` | constant-product AMM with a solvency post-condition |
| `TokenizedCoveredCallApp` + `OptionToken` | one fungible ERC-20 per option series |
| SwapVM router | custom-opcode router for the tokenized-option secondary market |

### Web app (`web/`, Next.js)

| Route | What it is |
|---|---|
| `/` | landing page |
| `/studio` | manual trading: covered call, guarded AMM, and tokenized flows, with a live headroom gauge and an activity log |
| `/agent` | autonomous self-improving agent (below) |

### 0G Compute — Risk Advisor (`/api/advisor`)

A panel in `/studio` that reads your live position from the guard —
`headroom`, `totalReserved`, `pctCommitted`, `daysToExpiry` — sends that
snapshot to **0G Compute**, and returns a structured assessment:

```json
{ "riskLevel": "HIGH",
  "headline": "High risk due to near-expiry covered call.",
  "summary":  "...",
  "findings": ["pctCommitted = 87"],
  "actions":  ["..."] }
```

It advises only; it never moves funds. The guard remains the authority.

> **Known limitation:** the advisor does not validate the model's output against
> its own inputs. In testing it has misquoted a number it was given
> (`daysToExpiry: 1254` reported back as `1`). Treat its prose as commentary,
> not as a reading of the numbers. The agent below does not share this flaw — its
> outputs are checked against bounds derived from `SolvencyGuard`.

### 0G Compute + 0G Storage — the autonomous agent (`/agent`)

A self-improving agent modelled on [karpathy/autoresearch](https://github.com/karpathy/autoresearch):
propose → execute → score → keep-or-discard, repeated.

- **Thinks** on 0G Compute: proposes a policy from the history of past episodes
  and their scores.
- **Acts** on Sepolia with its own funded wallet — mint, approve, ship, sell,
  seed the AMM, pull collateral, settle. No human in the loop once launched.
- **Scores** from chain state only: capital efficiency, headroom discipline,
  bounded premium and fee terms, minus a penalty per revert. Unfakeable, because
  `totalReserved` only rises if the guard actually admitted a reservation.
- **Remembers** on 0G Storage: every episode is uploaded and linked to the
  previous root hash, so the lineage is a replayable, content-addressed history.
  Each write is itself a transaction on 0G Galileo.
- **Explores**: an explore/exploit schedule with plateau detection, because a
  pure "beat your best" loop converges on the incumbent and stops learning.

Protocol rules are enforced in code, not just prompted (`web/lib/agent/protocol.ts`):
the position is derived from chain state rather than assumed, reservations are
pre-checked against headroom before gas is spent, and AMM pulls are capped at
headroom.

Multiple agents can run at once. They cannot share a wallet — `totalReserved` is
global per maker, so agents on one address would consume each other's headroom —
so each gets its own address and its own funding.

Measured: score climbed **137.80 → 142.46**, capital efficiency **86.7% → 90.9%**,
with every improvement arriving on an EXPLORE episode.

## Aqua address

Two addresses appear in upstream sources for the same protocol:

- `1inch/aqua` README: `0x499943E74FB0cE105688beeE8Ef2ABec5D936d31`
- `@1inch/aqua-sdk`: `0x1111113CCf1426A8E30e2bfF5E005d929bF6a90a`

Both are live, distinct deployments on mainnet (different bytecode size,
different codehash — not the same contract redeployed twice; see
`.superpowers/sdd/task-1-report.md` for the full comparison). This project uses
the SDK address, `0x1111113CCf1426A8E30e2bfF5E005d929bF6a90a`, verified
on-chain to implement all six `IAqua` selectors, and pinned in
`test/ForkBase.sol` and `script/Demo.s.sol`.

## Running

```bash
git clone <repo> && cd aqua-ryukendo
git submodule update --init --recursive   # dependencies are git submodules

cp .env.example .env      # working default: https://ethereum-rpc.publicnode.com
                           # FORK_BLOCK is optional and needs an archive RPC;
                           # leave it unset to fork at latest on any RPC

source .env && forge test -vv
source .env && forge script script/Demo.s.sol --fork-url $ETH_RPC_URL -vv
```

Tests run against the **real deployed Aqua**, not a mock.

## On-chain demo (Sepolia)

The full lifecycle was also deployed and run live on **Sepolia**, against the
real Aqua contract deployed there (`0x1111113CCf1426A8E30e2bfF5E005d929bF6a90a`,
same address as mainnet). WETH/USDC are mock ERC20s because the real tokens are
not deployed on Sepolia; the logic is token-agnostic (no token address is
hardcoded anywhere in `src/`), and behaviour against the *real* tokens is covered
by the mainnet-fork suite above.

Every economic value matched the fork run to the wei — including the AMM cost
`26,800.670017 USDC` for 4 WETH, which is pure arithmetic off the maker's own
shipped curve, not a market feed.

Orchestrator contract: [`0x3971231d10bBe6f06EE90f4395625Fd2E165bf9A`](https://sepolia.etherscan.io/address/0x3971231d10bBe6f06EE90f4395625Fd2E165bf9A)

| Step | Result | Transaction |
|---|---|---|
| Deploy stack + ship both legs | success | [`0x34f80e9a…`](https://sepolia.etherscan.io/tx/0x34f80e9ad85b367c23c59db57e8dac8f294775a6394d77e5aa47faff7aa1af7c) |
| Sell the call (300 USDC premium, 6 WETH reserved) | success | [`0x8bb88f70…`](https://sepolia.etherscan.io/tx/0x8bb88f7091b81e3c3387d6343b505273d58e16ab84e4fc064b2d837aa749326c) |
| AMM trades to the boundary (pulls 4 WETH) | success | [`0xf860f431…`](https://sepolia.etherscan.io/tx/0xf860f4317291bb9e626780541d683f020007d3493da8bb8bad6bcab41a091e74) |
| **Over-pull blocked by the guard** | **failed — by design** | [`0x28dd5201…`](https://sepolia.etherscan.io/tx/0x28dd520151016755720ba73360df1ff0bd7297758c22e062bd55f4e63e2bde4c) |
| Exercise (6 WETH delivered to buyer) | success | [`0x70925e63…`](https://sepolia.etherscan.io/tx/0x70925e63589e167d16a7f2c587cc92cc77672407f0c1304a5e2b97cdd986d3d4) |

The **failed** transaction is the guarantee working: the AMM tried to pull one
WETH more than the sold option could spare, and the `SolvencyGuard` reverted it
(`InsufficientHeadroom`) on a live public chain. Final on-chain state: maker
delivered all 6 WETH, buyer holds 6 WETH, reservation released.

To reproduce (needs a funded Sepolia key and its own RPC):

```bash
forge create script/sepolia/SepoliaDemo.sol:SepoliaDemo \
  --rpc-url <sepolia> --private-key <key> --broadcast \
  --constructor-args 0x1111113CCf1426A8E30e2bfF5E005d929bF6a90a
# then, against the deployed address:
cast send <demo> "sellCall()"           --rpc-url <sepolia> --private-key <key>
cast send <demo> "ammTradeToBoundary()" --rpc-url <sepolia> --private-key <key>
cast send <demo> "tryOverPull()"        --rpc-url <sepolia> --private-key <key> --gas-limit 500000  # reverts
cast send <demo> "exercise()"           --rpc-url <sepolia> --private-key <key>
```

## Yield-bearing collateral (Aave)

The two legs above — a sold covered call and an AMM leg — share one wallet
balance. Nothing in this repo requires that balance to be plain WETH. Ship
`aEthWETH` (Aave v3's interest-bearing WETH receipt token) instead, and the
same collateral keeps earning Aave supply yield the entire time it is backing
both positions. `SolvencyGuard.headroom()` is `balanceOf(maker) - reserved`,
read live on every call — so as the aToken's `balanceOf` rises with accrued
interest, the AMM's tradeable headroom rises with it, automatically, with no
code path that even knows Aave exists.

`test/yield/YieldDemo.t.sol` runs this end to end on a **mainnet fork against
the real, deployed Aave v3 pool and the real `aEthWETH` token** (not a mock):
the maker supplies 10 WETH to Aave, ships 6 aWETH to a sold call and 10 aWETH
+ 40k USDC to the AMM leg (16 virtual aWETH against ~10 real), sells the call
for 300 USDC, warps 90 days, and prints the real accrued yield — on one
observed run, `aEthWETH` balance and guard headroom both grew by
**~0.037 aWETH** — before the AMM trades into that new headroom and the buyer
still exercises for the full `26,400 USDC` (6 aWETH × 4400 strike). All three
income streams — Aave yield, option premium, AMM fees — land on the same
balance.

**No contract in `src/` changed for this.** `SolvencyGuard`, `CoveredCallApp`,
and `GuardedXYCApp` never hardcode a token address; they call `balanceOf` on
whatever ERC20 the maker shipped. Swapping WETH for `aEthWETH` is a test-side
change only — the token-agnostic design is what makes yield-bearing
collateral work for free.

```bash
source .env && forge test --match-contract YieldDemo -vv
```

## Tradeable options on SwapVM

The covered call above binds the option to whoever bought it — `buyer` in
`CoveredCallApp` is the only address that can `exercise()`. `TokenizedCoveredCallApp`
(`src/TokenizedCoveredCallApp.sol`, `src/OptionToken.sol`) is an **additive**
variant that mints the position as a fungible `OptionToken` (one ERC20 per
series) instead: `buy()` deploys the series token and mints `notional` of it
to the buyer, and `exercise()` is permissionless — any holder who burns
`amount` tokens gets `amount` collateral at the strike, whether or not they
ever dealt with the writer. The invariant carried through every mint, burn,
and transfer: `SolvencyGuard.totalReserved` for that series always equals the
`OptionToken`'s outstanding `totalSupply`.

Because the position is a plain ERC20, it resells on a real AMM. This repo
proves that concretely on **SwapVM**: `swapvm/src/GuardedAquaSwapVMRouter.sol`
routes SwapVM orders through the same `SolvencyGuard`, and
`swapvm/test/OptionSecondaryMarket.t.sol` runs the whole resale on a mainnet
fork against the real, deployed Aqua and SwapVM — a buyer ships
`optionToken`/USDC liquidity to a plain `[XYCSwap, Salt]` AMM order, a second,
unrelated party genuinely swaps USDC in for `optionToken` through that order,
and then exercises the option they bought on the open market, never having
transacted with the original writer.

**The certified base `CoveredCallApp` is unchanged.** Nothing in `src/CoveredCallApp.sol`,
`src/SolvencyGuard.sol`, or `src/GuardedXYCApp.sol` was touched — the tokenized
path is new contracts (`TokenizedCoveredCallApp`, `OptionToken`) sitting
alongside the existing ones, and the two are independent: shared collateral
covered calls stay non-transferable and permissioned; tokenized covered calls
opt into a fungible, tradeable position instead.

`test/tokenized/TokenizedDemo.t.sol` narrates the resale end to end on a
mainnet fork with a plain `optionToken.transfer` standing in for the SwapVM
trade (kept self-contained and fast; the genuine AMM resale is the SwapVM test
above): maker ships 6 WETH, buyer1 buys (6 `optionToken` minted, 300 USDC
premium, 6 WETH reserved), buyer1 transfers the option to a secondary holder,
that holder — who never bought from the writer — exercises (pays 26,400 USDC,
receives 6 WETH), and the reservation drops back to 0 alongside `totalSupply`.
Every number printed is read live off-chain state, nothing hardcoded.

No overstatement intended here: this is a fork-tested prototype, not an
audited system, same as the rest of this repo.

```bash
source .env && forge test --match-path 'test/tokenized/*' -vv
cd swapvm && source .env && forge test --match-contract OptionSecondaryMarket -vv
```

## Notes on Aqua

Four behaviors found by reading the source, each pinned by a test: three by
tests in `test/AquaSemantics.t.sol`, and the flash-callback/contract-taker
requirement by `test_swapExactInRevertsWhenTakerIsEOA` in
`test/GuardedXYC.t.sol`.

- Swaps are **flash-callback**: output is pulled first, then the taker's callback
  must `push`. Since `push` transfers from `msg.sender`, **an EOA taker cannot
  swap** — takers must be contracts.
- `push` requires the strategy be active *for that token*, so the call leg must
  ship `[collateral, strikeAsset]` with `[notional, 0]` even though it never
  holds the strike asset on Aqua's books.
- `dock()` is **terminal** for a `strategyHash` — it sets `tokensCount` to
  `0xff`, not `0`, and `ship` requires `0`. Re-parameterizing needs a new
  `salt`.
- `dock` must close **every** token in one call.

`CoveredCallApp` avoids the callback entirely by collecting payment before
delivering collateral, so it needs neither a reentrancy lock nor a taker
contract.

## Test coverage

All counts below are from a full `forge test --summary` run: **54 tests across
8 suites, 0 failures.**

- `AquaAppBase.t.sol` — 3 tests, the shared per-strategy reentrancy lock
- `Phase0Sanity.t.sol` — 1 test, resolves and probes the live Aqua deployment
- `GuardedXYC.t.sol` — 5 tests, AMM quoting and swap mechanics, including that
  a taker without a callback-implementing contract (e.g. a plain EOA) cannot
  swap
- `SolvencyGuard.t.sol` — 15 tests, reservation accounting and authorization
- `CoveredCall.t.sol` — 14 tests, option mechanics
- `AquaSemantics.t.sol` — 5 tests, protocol behavior regressions
- `Solvency.t.sol` — 9 tests, the cross-leg claims (including the drain-first
  regression above)
- `SolvencyInvariant.t.sol` — 2 invariant tests, actor-based fuzz on the core
  solvency invariant (`runs = 64`, `depth = 32`, 2048 calls per campaign)

## License

Original code is MIT. Files derived from `1inch/aqua` retain
`LicenseRef-Degensoft-Aqua-Source-1.1` and the Degensoft copyright notice —
Aqua is source-available, not open source, and this repo does not relicense it.
