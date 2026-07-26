# Superpose

**One pool of collateral, every position at once, with a brain you can verify.**

Superpose is two trust-minimized layers working as one system.

- **Settlement (1inch Aqua + SwapVM).** A single wallet balance simultaneously backs a covered call, a guarded AMM, and a tokenized option. The tokens never leave your wallet. A `SolvencyGuard` enforces one shared headroom on-chain and makes over-commitment impossible.
- **Intelligence (0G).** A verifiable AI reads your live position and advises on risk, and a self-improving autonomous agent runs the position itself, thinking on 0G Compute, acting on Sepolia, and remembering on 0G Storage.

Settlement is trustless, thanks to Aqua and the guard. The intelligence is trustless and self-improving, thanks to 0G.

---

## The one idea

`Aqua.pull()` moves a maker's tokens without checking they can cover it, so allocating 16 virtual WETH against 10 real WETH is already permitted, and already fails as an opaque race decided by whichever taker arrives first. `SolvencyGuard` turns that race into an explicit reservation:

```
headroom(maker, token) = walletBalance(token) - totalReserved(token)
```

`totalReserved` is shared across all three strategies. Selling a call or minting an option raises it; exercising or expiring lowers it. Any withdrawal, including an AMM pull, that would push headroom below zero is rejected at the contract level. Capital efficiency without ever breaking a promise.

## Architecture

```mermaid
flowchart LR
  W["Your wallet<br/>sWETH + sUSDC<br/>(tokens never leave)"] -->|ship / pull / push| A["1inch Aqua<br/>virtual balances"]
  A --> CC["CoveredCallApp"]
  A --> AMM["GuardedXYCApp"]
  A --> TOK["TokenizedCoveredCallApp<br/>+ OptionToken"]
  SV["GuardedAquaSwapVMRouter<br/>(custom SwapVM opcode)"] --> TOK
  CC --> G[("SolvencyGuard<br/>one shared headroom<br/>reserve / release / block")]
  AMM --> G
  TOK --> G
  subgraph ZG ["Intelligence on 0G"]
    RA["AI Risk Manager<br/>0G Compute (advisory)"]
    AG["Self-improving Agent<br/>0G Compute + Storage + Chain"]
  end
  G -. "reads live state" .-> RA
  G -. "reads + scores against" .-> AG
```

Your wallet holds the tokens the entire time. Aqua allocates them to strategy apps as virtual balances. Every app reserves through one guard, which compares your reserved total against your real balance and blocks anything unsafe. The 0G layer reads that same state to advise and to learn.

## The three strategies

| Strategy | What it does |
|---|---|
| **Covered call** | Write an option against collateral that stays in your wallet. Collect the premium; the buyer exercises before expiry. |
| **Guarded AMM** | Run a constant-product swap pool on the same coins and earn the spread. The guard permits a pull only up to your free headroom. |
| **Tokenized option** | Mint the option as a fungible ERC-20 that anyone can hold, resell on a SwapVM market, or redeem. Settlement runs through Aqua. |

All three back one balance at once. The invariant that makes it safe: `SolvencyGuard.totalReserved` for a series always equals the option's outstanding supply.

## Deployed contracts (Ethereum Sepolia)

The full studio is live on Sepolia. WETH/USDC are public-mint mock ERC-20s (the real tokens are not on Sepolia); the contracts are token-agnostic and never hardcode a token address.

| Contract | Address (Sepolia) |
|---|---|
| 1inch Aqua (canonical) | [`0x1111113CCf1426A8E30e2bfF5E005d929bF6a90a`](https://sepolia.etherscan.io/address/0x1111113CCf1426A8E30e2bfF5E005d929bF6a90a) |
| SolvencyGuard | [`0x3444F269399601a4BAda8544583079f2703600d8`](https://sepolia.etherscan.io/address/0x3444F269399601a4BAda8544583079f2703600d8) |
| CoveredCallApp | [`0xa8f82120C602E6B1105e87F89FFD53F9e2fE0F7d`](https://sepolia.etherscan.io/address/0xa8f82120C602E6B1105e87F89FFD53F9e2fE0F7d) |
| GuardedXYCApp (AMM) | [`0x5b5A407885CA3B6AbF96f364AEafcD78B67158E7`](https://sepolia.etherscan.io/address/0x5b5A407885CA3B6AbF96f364AEafcD78B67158E7) |
| TokenizedCoveredCallApp | [`0x5175b09ef2AB212a29B2a84306056911E40d4135`](https://sepolia.etherscan.io/address/0x5175b09ef2AB212a29B2a84306056911E40d4135) |
| GuardedAquaSwapVMRouter (custom opcode) | [`0x3aDdeB15B29d958c58013f1Fd5CB7aF9BE804E61`](https://sepolia.etherscan.io/address/0x3aDdeB15B29d958c58013f1Fd5CB7aF9BE804E61) |
| UITaker (demo taker) | [`0x4E846E317f1c4bA2AFe981fC3A73751B475B37a7`](https://sepolia.etherscan.io/address/0x4E846E317f1c4bA2AFe981fC3A73751B475B37a7) |
| sWETH (mock, public mint, 18dp) | [`0x9d398648BeCF671Dd84840408c8Ee5d8334F9caE`](https://sepolia.etherscan.io/address/0x9d398648BeCF671Dd84840408c8Ee5d8334F9caE) |
| sUSDC (mock, public mint, 6dp) | [`0x77D087230ffbf4e3ca87DE31e244Cc4fff5Cfc5b`](https://sepolia.etherscan.io/address/0x77D087230ffbf4e3ca87DE31e244Cc4fff5Cfc5b) |

## On-chain proof (Sepolia)

Every step is a real transaction, including the one that fails on purpose. Orchestrator: [`0x3971231d10bBe6f06EE90f4395625Fd2E165bf9A`](https://sepolia.etherscan.io/address/0x3971231d10bBe6f06EE90f4395625Fd2E165bf9A).

| Step | Result | Transaction |
|---|---|---|
| Deploy stack + ship both legs | success | [`0x34f80e9a…`](https://sepolia.etherscan.io/tx/0x34f80e9ad85b367c23c59db57e8dac8f294775a6394d77e5aa47faff7aa1af7c) |
| Sell the call (300 USDC premium, 6 WETH reserved) | success | [`0x8bb88f70…`](https://sepolia.etherscan.io/tx/0x8bb88f7091b81e3c3387d6343b505273d58e16ab84e4fc064b2d837aa749326c) |
| AMM trades to the boundary (pulls 4 WETH) | success | [`0xf860f431…`](https://sepolia.etherscan.io/tx/0xf860f4317291bb9e626780541d683f020007d3493da8bb8bad6bcab41a091e74) |
| **Over-pull blocked by the guard** | **failed, by design** | [`0x28dd5201…`](https://sepolia.etherscan.io/tx/0x28dd520151016755720ba73360df1ff0bd7297758c22e062bd55f4e63e2bde4c) |
| Exercise (6 WETH delivered to buyer) | success | [`0x70925e63…`](https://sepolia.etherscan.io/tx/0x70925e63589e167d16a7f2c587cc92cc77672407f0c1304a5e2b97cdd986d3d4) |

The failed transaction is the guarantee working: the AMM tried to pull one WETH more than the sold option could spare, and the guard reverted it with `InsufficientHeadroom` on a live public chain.

## Intelligence on 0G

Both features are live against the real 0G network.

### AI Risk Manager, 0G Compute (`/studio`, `/api/advisor`)

A panel reads your live position from the guard (`headroom`, `totalReserved`, `pctCommitted`, `daysToExpiry`), sends the snapshot to **0G Compute** (the TEE-attested `qwen2.5-omni` model), and renders a structured, provenance-stamped risk read: `riskLevel`, `headline`, `summary`, `findings`, `actions`. It advises only and never moves funds. AI proposes, the guard disposes.

### Self-improving agent, 0G Compute + 0G Storage + 0G Chain (`/agent`)

A self-improving agent modelled on [karpathy/autoresearch](https://github.com/karpathy/autoresearch): the artifact is a **policy**, the run is an **episode on Sepolia**, and the objective score is **read from the SolvencyGuard**. Each episode, 0G Compute proposes a policy from history, the agent executes real Sepolia transactions with its own key, a scorer grades the on-chain outcome (guard reverts are penalized, so it learns to respect the guard), and every episode plus its reasoning is uploaded to **0G Storage**. Each upload is a transaction on **0G Chain (Galileo)**, so the root hashes form a replayable, content-addressed learning lineage.

**Measured results (snapshot at 32 episodes on one agent):**

| | |
|---|---|
| Agent wallet | `0x954Bd97286D0c95fF799364EA9C9e6D30a3aF676` |
| Episodes run | 32, with 30 archived to 0G Storage |
| Best score | `-20.00` improved to **`142.46`** |
| Capital efficiency | 86.7% improved to **90.9%** |
| Sepolia gas used | 19,082,483 |
| 0G Compute spend | 0.0578 0G across 32 calls (~0.0018 each) |
| 0G Compute provider | `0xa48f01287233509FD694a22Bf840225062E67836` (`qwen2.5-omni`, TeeTLS/TDX) |

Fetch an episode back from 0G Storage by root hash (not from local disk):

```bash
curl "localhost:3000/api/agent/lineage?rootHash=0x70c52af7bcf7537e71c8e22ff727b36963ffea0dcd7df9ad2594e123878e8aff"
```

Explorers: [chainscan-galileo.0g.ai](https://chainscan-galileo.0g.ai) · [storagescan-galileo.0g.ai](https://storagescan-galileo.0g.ai)

## Where the partner tech is used

- **1inch Aqua**, ship / pull / push inside an app: [`src/CoveredCallApp.sol#L128-L131`](src/CoveredCallApp.sol#L128-L131)
- **Custom SwapVM opcode** dispatch: [`swapvm/src/GuardedAquaSwapVMRouter.sol#L21-L25`](swapvm/src/GuardedAquaSwapVMRouter.sol#L21-L25) and the instruction [`swapvm/src/SolvencyGuardInstruction.sol`](swapvm/src/SolvencyGuardInstruction.sol)
- **0G Compute**, risk manager: [`web/app/api/advisor/route.ts#L48`](web/app/api/advisor/route.ts#L48)
- **0G Compute**, agent brain: [`web/lib/agent/brain.ts#L126`](web/lib/agent/brain.ts#L126)
- **0G Storage**, agent lineage: [`web/lib/agent/lineage.ts#L75`](web/lib/agent/lineage.ts#L75)

## Tech stack

- **Contracts:** Solidity 0.8.30, Foundry. `SolvencyGuard`, `CoveredCallApp`, `GuardedXYCApp`, `TokenizedCoveredCallApp`, `OptionToken`, all on Aqua's `AquaAppBase` / `IAqua`. Custom SwapVM instruction via `GuardedAquaSwapVMRouter`.
- **Frontend:** Next.js (app router), wagmi v2, viem, RainbowKit.
- **AI:** 0G Compute (OpenAI-compatible router), 0G Storage SDK, 0G Chain (Galileo).

## Repo layout

| Path | What |
|---|---|
| `src/` | the Aqua apps and the SolvencyGuard |
| `swapvm/` | the custom-opcode SwapVM router and its tests |
| `test/` | Foundry suites (mainnet-fork against the real Aqua and Aave) |
| `script/` | deploy and demo scripts |
| `web/` | the Next.js app: `/` landing, `/studio` manual trading + 0G risk advisor, `/agent` autonomous agent |
| `web/lib/agent/` | the self-improving agent (brain, executor, scorer, lineage) |

## Run it

The whole app is one command.

```bash
cd web
npm install
npm run dev        # http://localhost:3000  (landing, studio, agent, all API routes)
```

Environment (`web/.env.local`, gitignored):

```
ZG_ROUTER_API_KEY=sk-...      # 0G Compute, used by the studio advisor and the agent
ZG_PRIVATE_KEY=...            # pays for 0G Storage writes (agent only, testnet)
ZG_MODEL=qwen2.5-omni
ZG_ROUTER_MODEL=qwen2.5-omni
```

The Sepolia studio and the 0G risk advisor need nothing else. The agent additionally needs 0G Galileo gas on the `ZG_PRIVATE_KEY` wallet (for Storage writes) and Sepolia ETH on the agent's own wallet (about 0.0016 ETH per episode).

Contracts and fork tests:

```bash
git submodule update --init --recursive
cp .env.example .env          # needs a mainnet RPC in ETH_RPC_URL
source .env && forge test -vv # 54 tests across 8 suites, run against the real deployed Aqua
```

## Honest limits

- The advisor does not validate the model's numeric output against its own inputs, so read its prose as commentary. The agent does not share this flaw; its outputs are checked against bounds derived from the guard.
- The agent converges and then flatlines at its optimum for this scoring surface; it is not still improving after episode 9.
- Sepolia cannot time-warp, so the agent never reaches expiry. It is scored on how well a position is constructed, not on final P&L. The reference price is fixed, not oracle-fed.
- This is a fork-tested and testnet prototype, not an audited system.

## Bounties

- **1inch, Build an Aqua App.** A full shared-collateral suite on Aqua's ship/pull/push with a SolvencyGuard, plus a custom SwapVM opcode gating the tokenized-option secondary market. Deployed and proven on Sepolia, including a real guard-block transaction.
- **0G.** 0G Compute powers an advisory risk manager and a self-improving agent; 0G Storage holds the agent's content-addressed memory; 0G Chain anchors it as a replayable lineage.

## License

Original code is MIT. Files derived from `1inch/aqua` retain `LicenseRef-Degensoft-Aqua-Source-1.1` and the Degensoft copyright notice. Aqua is source-available, not open source, and this repo does not relicense it.
