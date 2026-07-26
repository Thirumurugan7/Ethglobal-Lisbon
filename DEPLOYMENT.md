# Deployment

## Repository

| | |
|---|---|
| Repo | `github.com/Thirumurugan7/Ethglobal-Lisbon` |
| Production branch | `main` |
| Working branch | `feat/web-ui` |
| App to deploy | the `web/` directory — **not** the repo root |

The repo root is a Foundry project (contracts, tests, `foundry.toml`). The Next.js
app lives in `web/`. A Vercel project pointed at the repo root will not build.

```bash
git clone https://github.com/Thirumurugan7/Ethglobal-Lisbon.git
cd Ethglobal-Lisbon
git checkout main
```

## What can and cannot be deployed

Read this before configuring anything — one part of the app **cannot run on
Vercel** and deploying it anyway produces a page that looks fine and fails on
first use.

| Route | Deploys to Vercel? | Why |
|---|---|---|
| `/` (landing) | **Yes** | static |
| `/studio` | **Yes** | client-side + user's own wallet; all signing happens in the browser |
| `/preview/*` | Yes | static mockups |
| `/api/advisor` | **Yes** | stateless call to 0G Compute |
| `/api/faucet`, `/api/time-warp` | Local fork only | they talk to `localhost:8545` (Anvil) |
| `/agent` + `/api/agent/*` | **No — see below** | needs a writable disk, long-running functions, and auth |

### Why the agent does not run on Vercel

1. **It writes to the filesystem.** `web/lib/agent/state.ts` stores the agent's
   private key and full episode history under `process.cwd()/.agent`. Vercel
   serverless functions have a read-only filesystem except `/tmp`, which is
   per-invocation and not shared. Creating an agent throws `EROFS`; even if it
   didn't, the key would be lost before the next request.
2. **Episodes exceed the function timeout.** Measured episode durations are
   **81–97 s**. `maxDuration = 300` only applies on Vercel **Pro**; **Hobby
   hard-caps at 60 s**. A timeout mid-episode leaves an *orphaned on-chain
   reservation* that the next episode cannot release, because the interrupted
   episode was never recorded.
3. **`/api/agent/run` has no authentication.** It is a public POST that spends
   real Sepolia gas and 0G inference quota. Do not expose it with a funded key.

**Recommended for the demo:** deploy the landing page and `/studio` to Vercel,
and run `/agent` locally. An autonomous agent holding a hot private key does not
belong on a public URL.

**If the agent must be hosted:** use a stateful host (Railway, Render, Fly.io)
where the filesystem persists and functions are not time-boxed, *or* replace the
four functions in `state.ts` (`listAgentIds`, `getAgentKey`, `loadState`,
`saveState`) with a KV store, split the episode across several sub-60 s calls,
and put a shared-secret header on the run route.

## Vercel configuration

In the Vercel project settings:

| Setting | Value |
|---|---|
| Framework Preset | Next.js |
| **Root Directory** | **`web`** ← the single most common cause of a 404 |
| Build Command | `next build` (default) |
| Install Command | `npm install` (default) |
| Output Directory | leave empty (Next.js default) |
| Production Branch | `main` |

There is no `vercel.json`; the defaults are correct once Root Directory is set.

### Environment variables

Set these in **Project → Settings → Environment Variables**. `.env.local` is
gitignored and is never uploaded, so nothing carries over from local dev.

| Variable | Needed by | Required | Notes |
|---|---|---|---|
| `ZG_ROUTER_API_KEY` | `/api/advisor`, agent | Yes | 0G Compute key from `pc.testnet.0g.ai` |
| `ZG_ROUTER_BASE_URL` | `/api/advisor`, agent | No | defaults to the testnet router |
| `ZG_MODEL` | `/api/advisor` | No | defaults to `qwen2.5-omni` |
| `ZG_ROUTER_MODEL` | agent brain | No | defaults to `qwen2.5-omni` |
| `ZG_PRIVATE_KEY` | agent + 0G Storage writes | Agent only | **do not set on a public deployment** — see auth caveat above |
| `ZG_EVM_RPC` | 0G Storage | No | defaults to `https://evmrpc-testnet.0g.ai` |
| `ZG_INDEXER` | 0G Storage | No | defaults to the turbo indexer |
| `NEXT_PUBLIC_SEPOLIA_RPC` | browser | No | defaults to a public RPC; set a private one to avoid rate limits |
| `NEXT_PUBLIC_FORK_RPC` | browser | No | fork mode only |

> **Known inconsistency:** `/api/advisor` reads `ZG_MODEL` while the agent reads
> `ZG_ROUTER_MODEL`. Both default to `qwen2.5-omni`, so nothing breaks today.
> Set both, or unify the names, before changing models.

**Environment variables are read at build/boot.** After adding or changing one,
**redeploy** — an existing deployment keeps the old snapshot. (This is the same
trap that hit local dev: `next dev` had a stale env snapshot until it reloaded.)

## Commands

### Deploy

Vercel deploys automatically on push to `main`:

```bash
git checkout main
git merge feat/web-ui
git push origin main
```

Manual deploy from the CLI (run from the repo root; `--cwd` points at the app):

```bash
npm i -g vercel
vercel --cwd web              # preview deployment
vercel --cwd web --prod       # promote to production
```

### Verify a deployment

A successful build log lists every route. Confirm these appear:

```
○ /              ○ /agent        ○ /studio
ƒ /api/advisor   ƒ /api/agent/*  ƒ /api/faucet
```

If the build succeeds but the URL 404s, the build is not the problem — check:

1. Root Directory is `web`
2. the deployment was **promoted to production**, not left as a preview
3. you are visiting the production alias, not a stale `*-git-*` preview URL

```bash
vercel ls              # list deployments and their URLs
vercel inspect <url>   # see which commit and alias a deployment has
```

### Run locally

```bash
cd web
npm install
cp ../.env.example .env.local   # then fill in the 0G values
npm run dev                     # http://localhost:3000
```

The agent needs its own funded wallet. Open `/agent`, click **Create agent**,
and send Sepolia ETH to the address it shows — roughly **0.0016 ETH per
episode**, so 0.05 ETH covers about 30. It mints its own sWETH/sUSDC but cannot
mint gas.

### Mainnet fork (only needed for the yield-collateral feature)

```bash
# terminal 1 — needs a mainnet RPC in .env as ETH_RPC_URL
anvil --fork-url $ETH_RPC_URL --chain-id 31337

# terminal 2 — deploy the studio apps onto the fork
forge script script/studio/DeployFork.s.sol \
  --rpc-url http://localhost:8545 \
  --private-key 0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80 \
  --broadcast

# terminal 3
cd web && npm run dev
```

Then switch the network toggle to **Mainnet Fork**. `/api/faucet` and
`/api/time-warp` only work in this mode — they call `localhost:8545` directly and
will fail on any hosted deployment.

## Deployed contracts (Sepolia)

Pinned in `web/config/networks.ts`. All verified live:

| Contract | Address |
|---|---|
| Aqua | `0x1111113CCf1426A8E30e2bfF5E005d929bF6a90a` |
| SolvencyGuard | `0x3444F269399601a4BAda8544583079f2703600d8` |
| CoveredCallApp | `0xa8f82120C602E6B1105e87F89FFD53F9e2fE0F7d` |
| GuardedXYCApp | `0x5b5A407885CA3B6AbF96f364AEafcD78B67158E7` |
| TokenizedCoveredCallApp | `0x5175b09ef2AB212a29B2a84306056911E40d4135` |
| SwapVM router | `0x3aDdeB15B29d958c58013f1Fd5CB7aF9BE804E61` |
| UITaker (demo taker) | `0x4E846E317f1c4bA2AFe981fC3A73751B475B37a7` |
| sWETH (18dp, public mint) | `0x9d398648BeCF671Dd84840408c8Ee5d8334F9caE` |
| sUSDC (6dp, public mint) | `0x77D087230ffbf4e3ca87DE31e244Cc4fff5Cfc5b` |

Redeploying contracts is **not** part of a web deploy. If they ever change,
update `web/config/networks.ts` and redeploy the app.

## Security checklist before going public

- [ ] `ZG_PRIVATE_KEY` is **not** set on a public deployment, or `/api/agent/run`
      is behind auth
- [ ] `web/.agent/` and `web/.env.local` are gitignored — verify with
      `git check-ignore -v web/.agent/key.json web/.env.local`
- [ ] The keys in use are testnet-only and disposable; they have been shared in
      plaintext during development and must never hold mainnet value
- [ ] `NEXT_PUBLIC_*` variables contain nothing secret — they are compiled into
      the browser bundle
