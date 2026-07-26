# Aqua Shared-Collateral Studio — Web UI

A wallet-driven dapp for the Aqua shared-collateral position: one pool of collateral
that stays in your wallet backs a covered call, an AMM leg, and a tokenized option at
the same time — with a `SolvencyGuard` that makes over-commitment impossible. The
headroom bar shows the guard's accounting live.

## Pages

| Route | What it is |
|---|---|
| `/` | landing page |
| `/studio` | manual trading — covered call, guarded AMM, tokenized option, plus the **0G Risk Advisor** panel |
| `/agent` | **autonomous agent** — thinks on 0G Compute, acts on Sepolia, remembers on 0G Storage |

## 0G integration

Two separate 0G features, both live.

### 1. Risk Advisor — 0G Compute (`/studio`)

`components/studio/RiskAdvisor.tsx` reads your live position from the guard
(`headroom`, `totalReserved`, `pctCommitted`, `daysToExpiry`) and posts it to
`app/api/advisor/route.ts`, which calls **0G Compute** and returns structured
JSON: `riskLevel`, `headline`, `summary`, `findings`, `actions`.

Advisory only — it never moves funds. The guard stays the authority.

> It does **not** validate the model's output against its own inputs; in testing
> it misquoted `daysToExpiry: 1254` back as `1`. Read its prose as commentary,
> not as a reading of the numbers.

### 2. Autonomous agent — 0G Compute + 0G Storage (`/agent`)

Modelled on [karpathy/autoresearch](https://github.com/karpathy/autoresearch):
propose → execute → score → keep-or-discard, repeated.

| File | Role |
|---|---|
| `lib/agent/brain.ts` | proposes the next policy via 0G Compute |
| `lib/agent/executor.ts` | signs Sepolia transactions with the agent's own key |
| `lib/agent/scorer.ts` | objective score read from `SolvencyGuard` |
| `lib/agent/protocol.ts` | protocol rules enforced in code, not just prompted |
| `lib/agent/explore.ts` | explore/exploit schedule with plateau escape |
| `lib/agent/lineage.ts` | archives every episode to 0G Storage |
| `lib/agent/state.ts` | per-agent key + brain state (**writes to disk**) |

One episode = `MINT → MINT → SETTLE_PREVIOUS → SHIP_CALL → SELL_CALL → SHIP_AMM
→ AMM_PULL`, about **81–97 s** and ~7 Sepolia transactions.

Each episode is uploaded to 0G Storage and linked to the previous root hash, so
the lineage is a replayable, content-addressed history — and every write is
itself a transaction on 0G Galileo. Read one back:

```bash
curl "localhost:3000/api/agent/lineage?rootHash=0x70c52af7bcf7537e71c8e22ff727b36963ffea0dcd7df9ad2594e123878e8aff"
```

**Setup:** create an agent in the UI, then send Sepolia ETH to the address it
shows — roughly **0.0016 ETH per episode**. It mints its own sWETH/sUSDC but
cannot mint gas. Agents cannot share a wallet: `totalReserved` is global per
maker, so two agents on one address would consume each other's headroom.

**`/agent` does not run on Vercel** — it needs a writable filesystem and
sub-60 s functions are too short for an episode. See [`../DEPLOYMENT.md`](../DEPLOYMENT.md).

### Environment

`web/.env.local` (gitignored):

```
ZG_ROUTER_API_KEY=sk-...     # 0G Compute — required by both features
ZG_PRIVATE_KEY=...           # pays for 0G Storage writes (agent only, testnet)
ZG_MODEL=qwen2.5-omni        # read by /api/advisor
ZG_ROUTER_MODEL=qwen2.5-omni # read by the agent brain
```

Note the two different variable names for the same setting — `/api/advisor` reads
`ZG_MODEL`, the agent reads `ZG_ROUTER_MODEL`. Both default to `qwen2.5-omni`.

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
