# Aqua Shared-Collateral Studio — Web UI

A wallet-driven dapp for the Aqua shared-collateral position: one pool of collateral
that stays in your wallet backs a covered call, an AMM leg, and a tokenized option at
the same time — with a `SolvencyGuard` that makes over-commitment impossible. The
headroom bar shows the guard's accounting live.

## Two networks (this is deliberate — the UI badges which is which)

| Network | What runs here | Trust level |
|---|---|---|
| **Sepolia** | Covered call, guarded AMM leg, the custom-opcode SwapVM router, and the tokenized-option secondary market | Public testnet — real tx hashes, Etherscan links, no local process |
| **Mainnet Fork** | The **yield-bearing collateral** feature: real Aave `aEthWETH` as collateral that keeps earning while it backs the position | Local Anvil fork — needs the steps below, not permanent |

Yield needs mainnet's live Aave, so that one feature runs on a local fork; everything
else is on public Sepolia. The **Network switcher** in the header moves your wallet
between them, and fork-only controls (**💧 Faucet**, **⏩ +30 days**) appear only in fork mode.

The Sepolia mock tokens (`sWETH` / `sUSDC`) are deployed **once** with a public `mint()`
and reused — they are never redeployed. On Sepolia the "faucet" is just calling that
`mint()`; on the fork the Faucet button funds you real USDC/WETH/aEthWETH via Anvil.

## Run it

### Sepolia (no local process needed)

```bash
cd web
npm install
npm run dev          # http://localhost:3000
```

Connect a wallet on Sepolia, then use the panels. Get test tokens with the Ship panel's
`mint`. Tx confirmations link to Sepolia Etherscan. The deployed addresses are pinned in
`web/config/networks.ts` (see the table below).

### Mainnet fork (for the yield feature)

```bash
# 1. Start an Anvil fork of mainnet (needs a mainnet RPC in .env as ETH_RPC_URL)
anvil --fork-url $ETH_RPC_URL --chain-id 31337

# 2. Deploy the studio apps onto the fork (writes web/config/fork-addresses.json)
forge script script/studio/DeployFork.s.sol \
  --rpc-url http://localhost:8545 \
  --private-key 0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80 \
  --broadcast

# 3. Run the app
cd web && npm install && npm run dev
```

In the app: switch the network to **Mainnet Fork** (this switches the wallet to the
localhost:8545 network, chain id 31337), press **💧 Faucet** to get funded, ship + sell,
then **⏩ +30 days** and watch the aEthWETH balance and the headroom bar grow.

## Deployed Sepolia addresses

| Contract | Address |
|---|---|
| Aqua (canonical) | `0x1111113CCf1426A8E30e2bfF5E005d929bF6a90a` |
| SwapVM router (custom opcode) | `0x3aDdeB15B29d958c58013f1Fd5CB7aF9BE804E61` |
| sWETH (mock, public mint, 18dp) | `0x9d398648BeCF671Dd84840408c8Ee5d8334F9caE` |
| sUSDC (mock, public mint, 6dp) | `0x77D087230ffbf4e3ca87DE31e244Cc4fff5Cfc5b` |
| SolvencyGuard | `0x3444F269399601a4BAda8544583079f2703600d8` |
| CoveredCallApp | `0xa8f82120C602E6B1105e87F89FFD53F9e2fE0F7d` |
| GuardedXYCApp | `0x5b5A407885CA3B6AbF96f364AEafcD78B67158E7` |
| TokenizedCoveredCallApp | `0x5175b09ef2AB212a29B2a84306056911E40d4135` |
| UITaker (demo taker) | `0x4E846E317f1c4bA2AFe981fC3A73751B475B37a7` |

## Wiring smoke test

The exact contract calls and reads the UI performs are covered end-to-end by a fork test:

```bash
source .env      # ETH_RPC_URL = a mainnet RPC
forge test --match-contract "StudioSmoke|StudioYieldSmoke" -vv
```

It runs the panel sequence (ship → sell → over-pull-blocked → exercise → tokenize) and the
fork yield path (supply → warp → headroom grows), asserting every value the dashboard renders.

## Stack

Next.js (app router, TypeScript), wagmi v2, viem v2, RainbowKit. The Solidity contracts are
unchanged; the UI only consumes them. Deploy scripts live in `script/studio/`.
