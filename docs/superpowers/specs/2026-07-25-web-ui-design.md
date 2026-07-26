# Web UI — Dual-Network Aqua Shared-Collateral Studio (Sub-project D)

**Date:** 2026-07-25
**Status:** Approved for planning
**Branch:** `feat/web-ui` (created at implementation time)

## Summary

A Next.js dapp where a user connects their wallet and drives the full
shared-collateral position visually — ship collateral, sell a covered call, trade
the AMM and watch the guard block an over-pull, exercise, tokenize and resell the
option on SwapVM. It runs in **two clearly-labeled modes**: **Sepolia** (public,
verifiable on Etherscan) for the base / SwapVM-opcode / tokenized-option features,
and **Mainnet-Fork** (local Anvil, real Aave) for yield-bearing collateral with a
time-warp that shows real yield accruing. A network switcher flips modes and moves
the wallet with it. 0G integration is deferred (sub-project E).

## Motivation

Everything so far is proven in tests and on Sepolia, but a judge can't *feel* it.
A visual, wallet-driven UI turns "the guard blocks an over-pull" into a headroom
bar shrinking to zero and a "🛡 blocked, as designed" moment they trigger
themselves. The dual-mode design is honest about a hard constraint: real Aave
yield only exists on mainnet, so that one feature runs on a fork while everything
public stays on Sepolia — and the UI makes *which is which* unmistakable.

## Networks & the feature/network mapping (load-bearing clarity requirement)

Every feature shows a **badge** stating its network and trust level. A header
**network switcher** repoints the app config AND calls
`wallet_switchEthereumChain` (adding the chain if missing).

| Feature | Network | Badge |
|---|---|---|
| Covered call · AMM · guard | Sepolia | 🟢 PUBLIC — verifiable on Etherscan |
| SwapVM custom opcode | Sepolia | 🟢 PUBLIC — modified router `0x3aDdeB15B29d958c58013f1Fd5CB7aF9BE804E61` |
| Tokenized options + SwapVM resale | Sepolia | 🟢 PUBLIC — verifiable on Etherscan |
| Yield-bearing collateral (real Aave) | Mainnet-Fork | 🟡 LOCAL FORK — real Aave, disposable, not permanent |

Rules:
- Fork-only controls (**Faucet**, **⏩ +30 days**) render **only** in Mainnet-Fork
  mode, under a persistent banner: "Local mainnet fork — real Aave state, resets
  on restart, not a public chain."
- Sepolia mode shows an **Etherscan link on every confirmed tx**; Fork mode shows
  the local tx hash and a "local fork" note (no Etherscan).
- A feature's action buttons are **disabled with an explicit reason** when the
  wallet is on the wrong chain ("Switch to Sepolia to sell a call").
- The same position machinery (ship/sell/trade/exercise/tokenize) is shared code;
  only the **collateral token, faucet mechanism, yield controls, addresses, and
  explorer** differ per network, all from one config.

## Architecture

```
web/                                  Next.js (app router) + TypeScript
  config/networks.ts                  per-network: chainId, rpc, explorer,
                                      collateral token, feature flags, addresses
  lib/abis.ts                         minimal ABIs for the functions the UI calls
  lib/wagmi.ts                        wagmi config: Sepolia + custom "Anvil Fork" chain
  app/page.tsx                        the position studio (dashboard + panels)
  components/…                        dashboard, panels, switcher, tx-status, faucet
  app/api/faucet/route.ts             FORK-only: fund WETH/USDC/aWETH via Anvil admin
  app/api/time-warp/route.ts          FORK-only: evm_increaseTime + evm_mine

anvil (dev process)                   anvil --fork-url $MAINNET_RPC --chain-id 31337
scripts/DeployStudio.s.sol            deploys our contracts (fork startup + Sepolia)
```

- **Frontend:** wagmi + viem + RainbowKit. Live reads via `useReadContract`
  watching; writes via `useWriteContract` → wallet signature.
- **Backend routes** hold the Anvil admin RPC (server-side only) for operations a
  wallet cannot do: funding real WETH/USDC (impersonate a whale / `anvil_setStorageAt`)
  and advancing time. These exist ONLY for fork mode; on Sepolia the "faucet" is a
  normal on-chain `MockERC20.mint(...)` tx the frontend sends directly.
- **Wallet:** real connect (RainbowKit). A one-click **"Add fork network + fund me"**
  helper does `wallet_addEthereumChain` (chainId 31337, `http://localhost:8545`)
  and calls `/api/faucet` — killing the setup friction. No built-in custodial wallet.

## The screen

One position-centric page, live from chain:

```
┌ HEADER  Aqua Shared-Collateral Studio        [Network: Sepolia ▾]  [Connect]┐
├ YOUR POSITION (live) ───────────────────────────────────────────────────────┤
│  Wallet 10 WETH · 50k USDC       Collateral: WETH  (fork: aEthWETH)          │
│  Shipped → CoveredCall 6 · AMM 10   (16 virtual / 10 real)                   │
│  Reserved 6 WETH   Headroom 4 WETH   ▓▓▓▓░░                                  │
│  Option tokens outstanding: 6                                                 │
├ [Faucet]  [⏩ +30 days]   ← Mainnet-Fork mode only ─────────────────────────┤
│  ① Ship collateral   ② Sell covered call   ③ Trade the AMM                   │
│  ④ Exercise          ⑤ Tokenize & list on SwapVM   ⑥ Buy option on SwapVM   │
└──────────────────────────────────────────────────────────────────────────────┘
```

- Headline visual: the **headroom bar** reacting live as the AMM trades and (fork)
  as yield accrues; the **over-pull renders as "🛡 Guard blocked it — as designed,"**
  a success state, not a red error.
- Each panel: shows the relevant live numbers, the button (one tx), a tx-status
  row (pending → confirmed) with the network-appropriate link.

## Deployment prerequisites

- **Sepolia:** the current Sepolia deployments live *inside* orchestrator drivers;
  the UI needs the apps callable directly. Deploy **standalone**
  `SolvencyGuard`, `CoveredCallApp`, `GuardedXYCApp`, `TokenizedCoveredCallApp`.
  The router `0x3aDdeB…` is already standalone. Record all addresses in
  `config/networks.ts` (Sepolia).
- **Mock tokens are deployed ONCE and reused — never per-run.** Deploy mock WETH
  and mock USDC a single time on Sepolia, each with a **public `mint()`**, and pin
  those two addresses in `config/networks.ts` as the project's canonical test
  tokens. Every standalone app and the UI reference those same addresses; the
  "Faucet" button on Sepolia is just a `mint()` call, so tokens are self-served
  and the mocks are **never redeployed**. (Earlier one-shot drivers deployed their
  own mocks; the UI supersedes that with one canonical set.)
- **Fork:** NO mocks — the fork has real WETH/USDC/Aave at their real addresses;
  collateral there is real aEthWETH.
- **Fork:** `scripts/DeployStudio.s.sol` deploys the same apps against the running
  Anvil fork (using **real** WETH/USDC/Aave addresses; collateral = real
  aEthWETH), writing addresses to a fork config the app reads (JSON emitted by the
  script, or a documented copy step).

## Data flow

1. User connects wallet → app reads the selected network's config.
2. Dashboard reads live position: token balances, `AQUA.rawBalances`,
   `guard.totalReserved`/`headroom`, `optionToken.totalSupply`.
3. User acts (ship/sell/trade/exercise/tokenize) → wallet signs → tx to the
   network → dashboard re-reads and updates (the headroom bar animates).
4. Fork extras: Faucet (`/api/faucet`) funds tokens; ⏩ (`/api/time-warp`) advances
   time → next read shows grown aWETH balance + headroom.

## Error handling

| Condition | UI behavior |
|---|---|
| Wallet on wrong chain for a feature | button disabled, "Switch to <network>" |
| Over-pull on the AMM | caught; rendered "🛡 Guard blocked it — as designed" (not an error) |
| Tx rejected in wallet | toast "Transaction rejected", no state change |
| Insufficient test tokens | prompt to use the Faucet (fork) / Mint (Sepolia) |
| Fork RPC unreachable | Fork mode shows "Fork not running — start Anvil"; Sepolia unaffected |
| Reverting tx (e.g. expire before expiry) | decode the revert to a friendly message |

## Testing

- **Contract logic** is already covered by the Foundry suites — the UI does not
  re-test it.
- **Wiring smoke test** (`scripts/StudioSmoke.s.sol` or a fork test): deploy via
  `DeployStudio`, run the happy path (ship → sell → trade → guard-block → exercise;
  and on the fork, supply aWETH → warp → headroom grows) to prove the addresses/ABIs
  the UI consumes are correct end-to-end.
- **Build gate:** `next build` passes with no type errors; the app renders and
  connects on both networks.
- **Manual UI verification** for the visual flows (documented checklist), since a
  full Playwright e2e is out of scope for the hackathon timebox.

## Scope / YAGNI

- No auth, no database, no multi-user accounts — one position per connected wallet.
- No 0G (sub-project E, deferred; the UI will later gain an AI panel).
- No custodial/built-in wallet — real connect + the add-network helper.
- No mobile-specific design beyond responsive basics.
- Fork remote-access (ngrok tunnel) is documented for judges-on-their-own-machines
  but the primary demo path is local / screen-share.

## Deliverables

`web/` Next.js app (dashboard, panels, switcher, faucet/time-warp, tx-status),
`web/config/networks.ts`, backend faucet/time-warp routes, `scripts/DeployStudio.s.sol`
(+ Sepolia standalone deploy of the apps and mock tokens with addresses recorded),
a wiring smoke test, and a `web/README.md` with run instructions (Anvil command,
deploy, `next dev`, add-fork-network, and the Sepolia addresses).

## Relationship to E (0G)

D ships a working dapp with no AI. E (0G compute — advisory/analysis/risk-manager)
plugs into D later as an AI panel + backend inference route. D is designed with a
slot for it (a right-hand panel area) but does not depend on it.
