# 0G Storage + Compute Integration Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build a standalone, independently testable `zerog/` package that reads live Aqua guard state from Sepolia, runs verifiable inference on 0G Compute, and archives the result to 0G Storage as a fetchable root hash.

**Architecture:** A single `zerog/` npm package with no Next.js dependency. All network I/O crosses one record/replay transport seam, so the default test run is offline and deterministic while `ZG_LIVE=1` re-records against the real network. Sepolia is read-only truth (viem); 0G Galileo is the sidecar (ethers, via the 0G SDKs). Two interchangeable compute transports — Router (API key) and Broker (direct, TEE-verified) — sit behind one interface.

**Tech Stack:** TypeScript (strict), Node 23.3.0, vitest, zod, viem 2.x (Sepolia reads), ethers **6.13.1 exactly** (0G SDK peer dep), `@0gfoundation/0g-storage-ts-sdk@1.2.10`, `@0gfoundation/0g-compute-ts-sdk@0.9.0`.

## Global Constraints

Every task's requirements implicitly include this section.

- **`ethers` MUST be pinned to exactly `6.13.1`.** The storage SDK declares `"peerDependencies": { "ethers": "6.13.1" }` — an exact pin, not a range. Using `^6` will install a version the SDK does not declare support for.
- **0G Galileo testnet chain ID is `16602`.** The compute SDK exports `TESTNET_CHAIN_ID = 16602n` (a **bigint**).
- **Router rate limit is 50 requests/day and 10/minute.** The default `npm test` MUST make zero router calls. Live runs are budgeted at ≤9 calls.
- **Secrets never reach disk.** `ZG_PRIVATE_KEY` and `ZG_ROUTER_API_KEY` must be redacted before any cassette is written. A committed cassette containing either is a build failure.
- **No test asserts on model prose.** Only schema conformance, enums, and numeric invariants.
- **The model is never in the signing path.** This package performs exactly one kind of write — a 0G Storage upload. It never signs a Sepolia transaction.
- **TDD is mandatory.** No implementation code before a failing test that fails for the right reason.
- All 0G SDK calls return Go-style `[result, error]` tuples, **not** thrown exceptions. Every call site must check the error element.
- **`compute/client.ts` and `compute/transports/*.ts` reference each other.** The transports import `ComputeTransport`, `ChatMessage`, and `ZgTrace` from `client.ts` using **`import type`** only, which is erased at compile time and therefore not a runtime cycle. If you convert any of those to a value import, you create a real circular dependency and the module will fail to load. Keep them type-only.
- **Live inference is exercised for `risk-manager` only.** All three tasks get full schema and invariant coverage, but only the pipeline task makes live calls — deliberately, to stay inside the 50/day budget. `strategy-advisor` and `revert-explainer` are wired and tested against stubs; pointing the pipeline at them is a one-line change once quota allows.

## Verified API surface (introspected 2026-07-25 — use these exact signatures)

```ts
// @0gfoundation/0g-storage-ts-sdk@1.2.10
new MemData(data: ArrayLike<number>, offset?, size?, paddedSize?)
file.merkleTree(): Promise<[MerkleTree | null, Error | null]>
new Indexer(url: string)
indexer.upload(file, blockchain_rpc: string, signer: ethers.Signer, uploadOpts?, retryOpts?, opts?)
  : Promise<[ {txHash: string, rootHash: string, txSeq: number}
            | {txHashes: string[], rootHashes: string[], txSeqs: number[]}, Error | null ]>
indexer.downloadToBlob(rootHash: string, opts?): Promise<[Blob, Error | null]>
indexer.download(rootHash: string, filePath: string, proof?): Promise<Error | null>  // Node fs only

// @0gfoundation/0g-compute-ts-sdk@0.9.0
createZGComputeNetworkBroker(signer): Promise<ZGComputeNetworkBroker>
broker.inference.listService()
broker.inference.getServiceMetadata(providerAddress: string, model?: string)
broker.inference.getRequestHeaders(providerAddress: string, content?: string)
broker.inference.processResponse(providerAddress: string, chatID?: string, content?: string)
  : Promise<boolean | null>
broker.ledger.depositFund(amount)          // min 3 0G
broker.ledger.transferFund(provider, 'inference', bigint)   // min 1 0G
TESTNET_CHAIN_ID = 16602n
CONTRACT_ADDRESSES.testnet = { ledger: '0xE70830508dAc0A97e6c087c75f402f9Be669E406',
                               inference: '0xa79F4c8311FF93C06b8CfB403690cc987c93F91E' }
```

**`indexer.upload` returns one of two shapes.** Small payloads return the singular `{txHash, rootHash, txSeq}`; batched uploads return the plural arrays. Code must handle both or it will crash on whichever case it did not anticipate.

## Endpoints and addresses

| Purpose | Value |
|---|---|
| 0G EVM RPC | `https://evmrpc-testnet.0g.ai` |
| 0G storage indexer | `https://indexer-storage-testnet-turbo.0g.ai` |
| 0G router (testnet) | `https://router-api-testnet.integratenetwork.work/v1` |
| Router model | `qwen2.5-omni` |
| 0G chain explorer | `https://chainscan-galileo.0g.ai` |
| 0G storage explorer | `https://storagescan-galileo.0g.ai` |
| Sepolia RPC | `https://ethereum-sepolia-rpc.publicnode.com` |
| SolvencyGuard (Sepolia) | `0x3444F269399601a4BAda8544583079f2703600d8` |
| Aqua (Sepolia) | `0x1111113CCf1426A8E30e2bfF5E005d929bF6a90a` |
| CoveredCallApp (Sepolia) | `0xa8f82120C602E6B1105e87F89FFD53F9e2fE0F7d` |
| TokenizedCoveredCallApp | `0x5175b09ef2AB212a29B2a84306056911E40d4135` |
| sWETH (18dp) | `0x9d398648BeCF671Dd84840408c8Ee5d8334F9caE` |
| sUSDC (6dp) | `0x77D087230ffbf4e3ca87DE31e244Cc4fff5Cfc5b` |

## File Structure

| File | Responsibility |
|---|---|
| `zerog/package.json` | deps, scripts (`test`, `test:live`, `demo`, `typecheck`) |
| `zerog/tsconfig.json` | strict TS, ESM, Node resolution |
| `zerog/vitest.config.ts` | test globs, setup file |
| `zerog/.gitignore` | `node_modules`, `.env` |
| `zerog/src/errors.ts` | typed error hierarchy — no other file defines errors |
| `zerog/src/config.ts` | env loading + validation, endpoint constants |
| `zerog/src/transport.ts` | record/replay seam; the ONLY path to the network |
| `zerog/src/documents.ts` | envelope, canonical JSON, zod document schemas |
| `zerog/src/storage/client.ts` | `put` / `get` against 0G Storage |
| `zerog/src/chain/sepolia.ts` | read-only viem reads of the deployed guard |
| `zerog/src/compute/schemas.ts` | zod output schemas + prompt templates per task |
| `zerog/src/compute/invariants.ts` | contract-derived assertions on model output |
| `zerog/src/compute/transports/router.ts` | Router HTTP transport |
| `zerog/src/compute/transports/broker.ts` | Broker SDK transport + attestation |
| `zerog/src/compute/client.ts` | `infer()` — parse, validate, repair-retry, trace |
| `zerog/src/cli.ts` | `npm run demo` end-to-end runner |
| `zerog/cassettes/*.json` | committed real responses (test data + evidence) |
| `zerog/README.md` | setup, run, budget notes |

---

### Task 1: Package scaffold, typed errors, and config validation

**Files:**
- Create: `zerog/package.json`, `zerog/tsconfig.json`, `zerog/vitest.config.ts`, `zerog/.gitignore`
- Create: `zerog/src/errors.ts`, `zerog/src/config.ts`
- Create: `zerog/test/config.test.ts`
- Modify: `.env.example` (repo root)

**Interfaces:**
- Consumes: nothing
- Produces: `ZgError`, `ConfigError`, `RateLimitError`, `SchemaValidationError`, `InsufficientFundsError`, `CassetteMissError`, `ChainReadError`, `StorageError`, `InvariantViolationError`; `ZgConfig` interface; `loadConfig(env?: NodeJS.ProcessEnv): ZgConfig`; `ENDPOINTS` and `ADDRESSES` constants.

- [ ] **Step 1: Create the package scaffold**

`zerog/package.json`:

```json
{
  "name": "zerog",
  "version": "0.1.0",
  "private": true,
  "type": "module",
  "scripts": {
    "test": "vitest run",
    "test:live": "ZG_LIVE=1 vitest run",
    "typecheck": "tsc --noEmit",
    "demo": "tsx src/cli.ts"
  },
  "dependencies": {
    "@0gfoundation/0g-compute-ts-sdk": "0.9.0",
    "@0gfoundation/0g-storage-ts-sdk": "1.2.10",
    "dotenv": "^16.4.5",
    "ethers": "6.13.1",
    "viem": "^2.55.8",
    "zod": "^3.23.8"
  },
  "devDependencies": {
    "@types/node": "^20",
    "tsx": "^4.19.2",
    "typescript": "^5",
    "vitest": "^2.1.8"
  }
}
```

`zerog/tsconfig.json`:

```json
{
  "compilerOptions": {
    "target": "ES2022",
    "module": "ESNext",
    "moduleResolution": "bundler",
    "strict": true,
    "noUncheckedIndexedAccess": true,
    "esModuleInterop": true,
    "skipLibCheck": true,
    "resolveJsonModule": true,
    "types": ["node", "vitest/globals"],
    "noEmit": true
  },
  "include": ["src/**/*.ts", "test/**/*.ts"]
}
```

`zerog/vitest.config.ts`:

```ts
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    globals: true,
    include: ["test/**/*.test.ts"],
    setupFiles: ["test/setup.ts"],
    testTimeout: 120_000,
    hookTimeout: 120_000,
  },
});
```

`zerog/test/setup.ts` — enforces the spec rule that **skips must be loud**. A
green run must never silently mean "nothing touched 0G":

```ts
const live = process.env.ZG_LIVE === "1";

if (live) {
  // Asking for a live run without credentials is a FAILURE, not a quiet
  // fallback to replay. A silent downgrade would report green while
  // proving nothing about 0G.
  const missing = ["ZG_PRIVATE_KEY", "ZG_ROUTER_API_KEY"].filter((k) => !process.env[k]);
  if (missing.length > 0) {
    throw new Error(
      `ZG_LIVE=1 was set but ${missing.join(", ")} ${missing.length === 1 ? "is" : "are"} missing. ` +
        `Refusing to fall back to replay mode and report a false green.`,
    );
  }
  console.log("\n*** LIVE MODE — real 0G calls. Budget: 50 router requests/day, 10/min. ***\n");
} else {
  console.log(
    "\n*** REPLAY MODE — all 0G responses served from cassettes/. " +
      "Zero network calls, zero quota used. Run `ZG_LIVE=1 npm test` to exercise the real network. ***\n",
  );
}
```

`zerog/.gitignore`:

```
node_modules
.env
```

- [ ] **Step 2: Write the failing config test**

`zerog/test/config.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import { loadConfig } from "../src/config.js";
import { ConfigError } from "../src/errors.js";

const FULL_ENV = {
  ZG_PRIVATE_KEY: "0x" + "a".repeat(64),
  ZG_ROUTER_API_KEY: "sk-test-key",
} as NodeJS.ProcessEnv;

describe("loadConfig", () => {
  it("throws ConfigError naming the missing variable", () => {
    expect(() => loadConfig({} as NodeJS.ProcessEnv)).toThrow(ConfigError);
    expect(() => loadConfig({} as NodeJS.ProcessEnv)).toThrow(/ZG_PRIVATE_KEY/);
  });

  it("rejects a private key that is not 0x + 64 hex chars", () => {
    expect(() => loadConfig({ ...FULL_ENV, ZG_PRIVATE_KEY: "nope" })).toThrow(ConfigError);
  });

  it("normalises a private key supplied without the 0x prefix", () => {
    const cfg = loadConfig({ ...FULL_ENV, ZG_PRIVATE_KEY: "a".repeat(64) });
    expect(cfg.privateKey).toBe("0x" + "a".repeat(64));
  });

  it("defaults to replay mode and flips to live when ZG_LIVE=1", () => {
    expect(loadConfig(FULL_ENV).mode).toBe("replay");
    expect(loadConfig({ ...FULL_ENV, ZG_LIVE: "1" }).mode).toBe("live");
  });

  it("pins the 0G chain id to 16602", () => {
    expect(loadConfig(FULL_ENV).chainId).toBe(16602);
  });
});
```

- [ ] **Step 3: Run it and confirm it fails for the right reason**

```bash
cd zerog && npm install && npm test -- config
```

Expected: FAIL — `Cannot find module '../src/config.js'`. That is the correct failure; the module does not exist yet.

- [ ] **Step 4: Write `zerog/src/errors.ts`**

```ts
/** Base for every error this package raises. `code` is stable and machine-readable. */
export class ZgError extends Error {
  constructor(message: string, readonly code: string) {
    super(message);
    this.name = new.target.name;
  }
}

export class ConfigError extends ZgError {
  constructor(message: string) {
    super(message, "CONFIG");
  }
}

/** Router returned 429. `resetAt` comes from the X-Ratelimit-Reset-Day header. */
export class RateLimitError extends ZgError {
  constructor(message: string, readonly resetAt: string) {
    super(message, "RATE_LIMIT");
  }
}

/** Model output failed schema validation after the repair retry. `raw` is preserved for the audit record. */
export class SchemaValidationError extends ZgError {
  constructor(message: string, readonly raw: string) {
    super(message, "SCHEMA_VALIDATION");
  }
}

export class InsufficientFundsError extends ZgError {
  constructor(message: string, readonly balance: bigint, readonly required: bigint) {
    super(message, "INSUFFICIENT_FUNDS");
  }
}

/** Replay mode was asked for a request that has no recorded cassette. */
export class CassetteMissError extends ZgError {
  constructor(readonly key: string) {
    super(
      `No cassette for key "${key}". Re-record with ZG_LIVE=1, or check that the request is deterministic.`,
      "CASSETTE_MISS",
    );
  }
}

export class ChainReadError extends ZgError {
  constructor(message: string) {
    super(message, "CHAIN_READ");
  }
}

export class StorageError extends ZgError {
  constructor(message: string) {
    super(message, "STORAGE");
  }
}

/** Model output violated a bound the SolvencyGuard contract itself enforces. */
export class InvariantViolationError extends ZgError {
  constructor(message: string, readonly invariant: string) {
    super(message, "INVARIANT_VIOLATION");
  }
}
```

- [ ] **Step 5: Write `zerog/src/config.ts`**

```ts
import { config as loadDotenv } from "dotenv";
import { ConfigError } from "./errors.js";

loadDotenv();

export const ENDPOINTS = {
  zgEvmRpc: "https://evmrpc-testnet.0g.ai",
  zgIndexer: "https://indexer-storage-testnet-turbo.0g.ai",
  routerBaseUrl: "https://router-api-testnet.integratenetwork.work/v1",
  sepoliaRpc: "https://ethereum-sepolia-rpc.publicnode.com",
  zgChainExplorer: "https://chainscan-galileo.0g.ai",
  zgStorageExplorer: "https://storagescan-galileo.0g.ai",
} as const;

export const ADDRESSES = {
  solvencyGuard: "0x3444F269399601a4BAda8544583079f2703600d8",
  aqua: "0x1111113CCf1426A8E30e2bfF5E005d929bF6a90a",
  coveredCall: "0xa8f82120C602E6B1105e87F89FFD53F9e2fE0F7d",
  tokenizedCall: "0x5175b09ef2AB212a29B2a84306056911E40d4135",
  collateral: "0x9d398648BeCF671Dd84840408c8Ee5d8334F9caE",
  strike: "0x77D087230ffbf4e3ca87DE31e244Cc4fff5Cfc5b",
} as const;

/** 0G Galileo. The compute SDK exports this as a bigint (16602n); we keep a number for viem. */
export const ZG_CHAIN_ID = 16602;
export const SEPOLIA_CHAIN_ID = 11155111;
export const ROUTER_MODEL = "qwen2.5-omni";

export interface ZgConfig {
  privateKey: `0x${string}`;
  routerApiKey: string;
  routerBaseUrl: string;
  routerModel: string;
  zgEvmRpc: string;
  zgIndexer: string;
  sepoliaRpc: string;
  chainId: number;
  mode: "replay" | "live";
  cassetteDir: string;
}

function required(env: NodeJS.ProcessEnv, name: string): string {
  const value = env[name];
  if (!value || value.trim() === "") {
    throw new ConfigError(
      `Missing required environment variable ${name}. Copy .env.example to .env and fill it in.`,
    );
  }
  return value.trim();
}

function normalisePrivateKey(raw: string): `0x${string}` {
  const withPrefix = raw.startsWith("0x") ? raw : `0x${raw}`;
  if (!/^0x[0-9a-fA-F]{64}$/.test(withPrefix)) {
    throw new ConfigError(
      "ZG_PRIVATE_KEY must be 32 bytes of hex (64 hex characters, optional 0x prefix).",
    );
  }
  return withPrefix as `0x${string}`;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): ZgConfig {
  return {
    privateKey: normalisePrivateKey(required(env, "ZG_PRIVATE_KEY")),
    routerApiKey: required(env, "ZG_ROUTER_API_KEY"),
    routerBaseUrl: env.ZG_ROUTER_BASE_URL?.trim() || ENDPOINTS.routerBaseUrl,
    routerModel: env.ZG_ROUTER_MODEL?.trim() || ROUTER_MODEL,
    zgEvmRpc: env.ZG_EVM_RPC?.trim() || ENDPOINTS.zgEvmRpc,
    zgIndexer: env.ZG_INDEXER?.trim() || ENDPOINTS.zgIndexer,
    sepoliaRpc: env.SEPOLIA_RPC?.trim() || ENDPOINTS.sepoliaRpc,
    chainId: ZG_CHAIN_ID,
    mode: env.ZG_LIVE === "1" ? "live" : "replay",
    cassetteDir: env.ZG_CASSETTE_DIR?.trim() || "cassettes",
  };
}
```

- [ ] **Step 6: Run the tests and confirm they pass**

```bash
cd zerog && npm test -- config && npm run typecheck
```

Expected: 5 passing, typecheck clean.

- [ ] **Step 6b: Verify the loud-skip guard actually refuses**

```bash
cd zerog && env -u ZG_PRIVATE_KEY ZG_LIVE=1 npm test -- config
```

Expected: **FAIL** with "Refusing to fall back to replay mode and report a false
green." This proves a live run cannot silently degrade. Then confirm the normal
path still works:

```bash
cd zerog && npm test -- config    # prints "REPLAY MODE", passes
```

- [ ] **Step 7: Add env documentation**

Append to the repo-root `.env.example`:

```
# --- 0G integration (sub-project E) ---
# Galileo testnet only. This key signs 0G Storage uploads; it must never hold mainnet value.
ZG_PRIVATE_KEY=
# Router API key from https://pc.testnet.0g.ai
ZG_ROUTER_API_KEY=
# Optional overrides
# ZG_ROUTER_BASE_URL=
# ZG_ROUTER_MODEL=qwen2.5-omni
# ZG_EVM_RPC=
# ZG_INDEXER=
# SEPOLIA_RPC=
```

- [ ] **Step 8: Verify no secrets are staged, then commit**

```bash
cd /Users/thirumurugansivalingam/Desktop/ethglobal/aqua-ryukendo
git status --short zerog/
git check-ignore -v zerog/node_modules zerog/.env   # both MUST print a match
git add zerog/package.json zerog/package-lock.json zerog/tsconfig.json \
        zerog/vitest.config.ts zerog/.gitignore zerog/src zerog/test .env.example
git commit -m "feat(zerog): package scaffold, typed errors, validated config"
```

---

### Task 2: SPIKE — does `processResponse` verify a Router-issued chat ID?

This is the one genuine unknown in the design. It runs early and cheaply so the answer shapes Task 10 rather than surprising it. **This task produces a finding document, not production code.**

**Files:**
- Create: `zerog/spike/attestation-spike.ts`
- Create: `docs/superpowers/plans/2026-07-25-0g-attestation-spike-findings.md`

**Interfaces:**
- Consumes: `loadConfig` from Task 1
- Produces: a documented answer that Task 10 branches on. No exported code.

**Budget: 2 router calls.**

- [ ] **Step 1: Write the spike script**

`zerog/spike/attestation-spike.ts`:

```ts
/**
 * SPIKE — throwaway. Question: does broker.inference.processResponse() accept a
 * chatID issued by the Router gateway, or only one from a direct provider call?
 * Records the real answer in the findings doc. Delete after Task 10.
 */
import { ethers } from "ethers";
import { createZGComputeNetworkBroker } from "@0gfoundation/0g-compute-ts-sdk";
import { loadConfig } from "../src/config.js";

const cfg = loadConfig();

async function main() {
  // 1. Call the Router and capture the provider + chat ID it reports.
  const res = await fetch(`${cfg.routerBaseUrl}/chat/completions`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${cfg.routerApiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model: cfg.routerModel,
      messages: [{ role: "user", content: "Reply with exactly: SPIKE" }],
      max_tokens: 16,
      temperature: 0,
    }),
  });

  const zgResKey = res.headers.get("Zg-Res-Key");
  const xProvider = res.headers.get("X-Provider");
  const body = await res.json();
  const trace = body.x_0g_trace;

  console.log("status         :", res.status);
  console.log("Zg-Res-Key     :", zgResKey);
  console.log("X-Provider     :", xProvider);
  console.log("trace.provider :", trace?.provider);
  console.log("trace.request  :", trace?.request_id);
  console.log("body.id        :", body.id);

  // 2. Try to verify that chat ID through the broker SDK.
  const provider = new ethers.JsonRpcProvider(cfg.zgEvmRpc);
  const wallet = new ethers.Wallet(cfg.privateKey, provider);
  const broker = await createZGComputeNetworkBroker(wallet);

  const providerAddress = trace?.provider ?? xProvider;
  console.log("\n--- listService() ---");
  try {
    const services = await broker.inference.listService();
    console.log("service count:", services.length);
    for (const s of services) console.log(" provider:", s.provider, "model:", s.model);
    console.log(
      "router provider present in list:",
      services.some((s: { provider: string }) =>
        s.provider?.toLowerCase() === providerAddress?.toLowerCase()),
    );
  } catch (e) {
    console.log("listService FAILED:", (e as Error).message);
  }

  console.log("\n--- processResponse(routerChatId) ---");
  for (const candidate of [zgResKey, body.id, trace?.request_id]) {
    if (!candidate) continue;
    try {
      const ok = await broker.inference.processResponse(providerAddress, candidate);
      console.log(`processResponse("${candidate}") ->`, ok);
    } catch (e) {
      console.log(`processResponse("${candidate}") THREW:`, (e as Error).message);
    }
  }
}

main().catch((e) => {
  console.error("SPIKE FAILED:", e);
  process.exit(1);
});
```

- [ ] **Step 2: Run the spike against live 0G**

```bash
cd zerog && npx tsx spike/attestation-spike.ts 2>&1 | tee /tmp/spike-output.txt
```

Expected: it prints real values. It may print `processResponse ... THREW` — **that is a valid, useful result, not a failure of the task.** Do not retry more than twice; the daily budget is 50 calls.

- [ ] **Step 3: Record the actual findings**

Create `docs/superpowers/plans/2026-07-25-0g-attestation-spike-findings.md` containing:

- The verbatim console output from Step 2.
- A one-line verdict: **either** `ROUTER_VERIFIABLE` (processResponse returned a boolean for a router-issued ID) **or** `BROKER_ONLY` (it threw or returned null).
- Whether the router's provider address appeared in `broker.inference.listService()`.
- Whether the ledger already holds funds, and if not, the exact `depositFund` amount Task 10 will need.

Write down what actually happened, including if it was inconclusive. Do not write what you expected.

- [ ] **Step 4: Commit the finding**

```bash
git add zerog/spike docs/superpowers/plans/2026-07-25-0g-attestation-spike-findings.md
git commit -m "spike(zerog): determine whether processResponse verifies router-issued chat IDs"
```

---

### Task 3: Record/replay transport seam

**Files:**
- Create: `zerog/src/transport.ts`
- Create: `zerog/test/transport.test.ts`
- Create: `zerog/cassettes/.gitkeep`

**Interfaces:**
- Consumes: `ZgConfig` (Task 1), `CassetteMissError`, `RateLimitError` (Task 1)
- Produces:
  - `interface HttpRequest { method: string; url: string; headers: Record<string,string>; body?: unknown }`
  - `interface HttpResponse { status: number; headers: Record<string,string>; body: unknown }`
  - `interface Cassette { key: string; recordedAt: string; request: {...}; response: HttpResponse; provenance: { live: true; provider?: string; requestId?: string; txHash?: string } }`
  - `interface Transport { http(req: HttpRequest): Promise<HttpResponse>; sdk<T>(key: string, fn: () => Promise<T>, revive?: (raw: unknown) => T): Promise<T> }`
  - `createTransport(cfg: ZgConfig): Transport`
  - `cassetteKey(req: HttpRequest): string`
  - `redact(value: unknown, secrets: string[]): unknown`

- [ ] **Step 1: Write the failing transport tests**

`zerog/test/transport.test.ts`:

```ts
import { mkdtempSync, readFileSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { cassetteKey, createTransport, redact } from "../src/transport.js";
import { CassetteMissError, RateLimitError } from "../src/errors.js";
import type { ZgConfig } from "../src/config.js";

const SECRET_KEY = "sk-super-secret-value";

function cfg(mode: "replay" | "live", dir: string): ZgConfig {
  return {
    privateKey: ("0x" + "a".repeat(64)) as `0x${string}`,
    routerApiKey: SECRET_KEY,
    routerBaseUrl: "https://router.example/v1",
    routerModel: "qwen2.5-omni",
    zgEvmRpc: "https://evm.example",
    zgIndexer: "https://indexer.example",
    sepoliaRpc: "https://sepolia.example",
    chainId: 16602,
    mode,
    cassetteDir: dir,
  };
}

describe("cassetteKey", () => {
  it("is stable across key order in the body", () => {
    const a = cassetteKey({ method: "POST", url: "u", headers: {}, body: { x: 1, y: 2 } });
    const b = cassetteKey({ method: "POST", url: "u", headers: {}, body: { y: 2, x: 1 } });
    expect(a).toBe(b);
  });

  it("differs when the body differs", () => {
    const a = cassetteKey({ method: "POST", url: "u", headers: {}, body: { x: 1 } });
    const b = cassetteKey({ method: "POST", url: "u", headers: {}, body: { x: 2 } });
    expect(a).not.toBe(b);
  });

  it("ignores headers, which carry secrets and vary per run", () => {
    const a = cassetteKey({ method: "POST", url: "u", headers: { Authorization: "Bearer 1" } });
    const b = cassetteKey({ method: "POST", url: "u", headers: { Authorization: "Bearer 2" } });
    expect(a).toBe(b);
  });
});

describe("redact", () => {
  it("replaces every occurrence of a secret at any depth", () => {
    const out = redact(
      { a: SECRET_KEY, b: { c: [`Bearer ${SECRET_KEY}`] } },
      [SECRET_KEY],
    );
    expect(JSON.stringify(out)).not.toContain(SECRET_KEY);
    expect(JSON.stringify(out)).toContain("[REDACTED]");
  });
});

describe("transport in replay mode", () => {
  it("throws CassetteMissError instead of hitting the network", async () => {
    const dir = mkdtempSync(join(tmpdir(), "zg-"));
    const t = createTransport(cfg("replay", dir));
    await expect(
      t.http({ method: "POST", url: "https://router.example/v1/chat/completions", headers: {}, body: { q: 1 } }),
    ).rejects.toBeInstanceOf(CassetteMissError);
  });
});

describe("transport in live mode", () => {
  it("records a cassette with provenance and no secrets", async () => {
    const dir = mkdtempSync(join(tmpdir(), "zg-"));
    const t = createTransport(cfg("live", dir), async () => ({
      status: 200,
      headers: { "x-provider": "0xabc" },
      body: { ok: true, echoed: SECRET_KEY, x_0g_trace: { provider: "0xabc", request_id: "req-1" } },
    }));

    const res = await t.http({
      method: "POST",
      url: "https://router.example/v1/chat/completions",
      headers: { Authorization: `Bearer ${SECRET_KEY}` },
      body: { q: 1 },
    });
    expect(res.status).toBe(200);

    const files = readdirSync(dir).filter((f) => f.endsWith(".json"));
    expect(files).toHaveLength(1);
    const raw = readFileSync(join(dir, files[0]!), "utf8");
    expect(raw).not.toContain(SECRET_KEY);
    const cassette = JSON.parse(raw);
    expect(cassette.provenance.live).toBe(true);
    expect(cassette.provenance.provider).toBe("0xabc");
    expect(cassette.recordedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
  });

  it("replays what it recorded", async () => {
    const dir = mkdtempSync(join(tmpdir(), "zg-"));
    const req = { method: "POST", url: "https://router.example/v1/x", headers: {}, body: { q: 7 } };
    await createTransport(cfg("live", dir), async () => ({
      status: 200, headers: {}, body: { answer: 42 },
    })).http(req);

    const replayed = await createTransport(cfg("replay", dir)).http(req);
    expect(replayed.body).toEqual({ answer: 42 });
  });

  it("maps a 429 to RateLimitError carrying the reset header", async () => {
    const dir = mkdtempSync(join(tmpdir(), "zg-"));
    const t = createTransport(cfg("live", dir), async () => ({
      status: 429,
      headers: { "x-ratelimit-reset-day": "2026-07-26T00:00:00Z" },
      body: { error: "rate limited" },
    }));
    await expect(
      t.http({ method: "POST", url: "https://router.example/v1/x", headers: {}, body: {} }),
    ).rejects.toMatchObject({ code: "RATE_LIMIT", resetAt: "2026-07-26T00:00:00Z" });
  });
});
```

- [ ] **Step 2: Run and confirm failure**

```bash
cd zerog && npm test -- transport
```

Expected: FAIL — `Cannot find module '../src/transport.js'`.

- [ ] **Step 3: Implement `zerog/src/transport.ts`**

```ts
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { ZgConfig } from "./config.js";
import { CassetteMissError, RateLimitError } from "./errors.js";

export interface HttpRequest {
  method: string;
  url: string;
  headers: Record<string, string>;
  body?: unknown;
}

export interface HttpResponse {
  status: number;
  headers: Record<string, string>;
  body: unknown;
}

export interface Cassette {
  key: string;
  recordedAt: string;
  request: { method: string; url: string; body?: unknown };
  response: HttpResponse;
  provenance: { live: true; provider?: string; requestId?: string; txHash?: string };
}

export interface Transport {
  http(req: HttpRequest): Promise<HttpResponse>;
  /** Wraps a 0G SDK call. `key` must be deterministic for the logical operation. */
  sdk<T>(key: string, fn: () => Promise<T>, revive?: (raw: unknown) => T): Promise<T>;
}

/** Stable stringify: object keys sorted at every depth. Arrays keep their order. */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value) ?? "null";
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(",")}}`;
}

/**
 * Headers are deliberately excluded: they carry the bearer token and per-run
 * nonces, which would make every key unique and every replay a miss.
 */
export function cassetteKey(req: HttpRequest): string {
  const material = `${req.method.toUpperCase()} ${req.url} ${canonicalJson(req.body ?? null)}`;
  return createHash("sha256").update(material).digest("hex").slice(0, 32);
}

export function redact(value: unknown, secrets: string[]): unknown {
  const live = secrets.filter((s) => s && s.length >= 8);
  const scrub = (s: string) => live.reduce((acc, sec) => acc.split(sec).join("[REDACTED]"), s);

  const walk = (v: unknown): unknown => {
    if (typeof v === "string") return scrub(v);
    if (Array.isArray(v)) return v.map(walk);
    if (v && typeof v === "object") {
      return Object.fromEntries(Object.entries(v as Record<string, unknown>).map(([k, x]) => [k, walk(x)]));
    }
    return v;
  };
  return walk(value);
}

type Fetcher = (req: HttpRequest) => Promise<HttpResponse>;

const realFetch: Fetcher = async (req) => {
  const res = await fetch(req.url, {
    method: req.method,
    headers: req.headers,
    body: req.body === undefined ? undefined : JSON.stringify(req.body),
  });
  const headers: Record<string, string> = {};
  res.headers.forEach((v, k) => (headers[k.toLowerCase()] = v));
  const text = await res.text();
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    body = text;
  }
  return { status: res.status, headers, body };
};

export function createTransport(cfg: ZgConfig, fetcher: Fetcher = realFetch): Transport {
  const secrets = [cfg.routerApiKey, cfg.privateKey, cfg.privateKey.slice(2)];
  const dir = cfg.cassetteDir;

  const pathFor = (key: string) => join(dir, `${key}.json`);

  function readCassette(key: string): Cassette | null {
    const p = pathFor(key);
    if (!existsSync(p)) return null;
    return JSON.parse(readFileSync(p, "utf8")) as Cassette;
  }

  function writeCassette(key: string, req: HttpRequest, res: HttpResponse): void {
    if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
    const trace = (res.body as { x_0g_trace?: { provider?: string; request_id?: string } } | null)
      ?.x_0g_trace;
    const cassette: Cassette = {
      key,
      recordedAt: new Date().toISOString(),
      request: {
        method: req.method,
        url: req.url,
        body: redact(req.body, secrets) as unknown,
      },
      response: redact(res, secrets) as HttpResponse,
      provenance: {
        live: true,
        provider: trace?.provider ?? res.headers["x-provider"],
        requestId: trace?.request_id ?? res.headers["x-request-id"],
      },
    };
    writeFileSync(pathFor(key), `${JSON.stringify(cassette, null, 2)}\n`, "utf8");
  }

  function checkRateLimit(res: HttpResponse): void {
    if (res.status !== 429) return;
    throw new RateLimitError(
      "0G Router rate limit hit (50/day, 10/min). Not retrying.",
      res.headers["x-ratelimit-reset-day"] ?? "unknown",
    );
  }

  return {
    async http(req) {
      const key = cassetteKey(req);
      if (cfg.mode === "replay") {
        const cassette = readCassette(key);
        if (!cassette) throw new CassetteMissError(key);
        checkRateLimit(cassette.response);
        return cassette.response;
      }
      const res = await fetcher(req);
      writeCassette(key, req, res);
      checkRateLimit(res);
      return res;
    },

    async sdk<T>(key: string, fn: () => Promise<T>, revive?: (raw: unknown) => T): Promise<T> {
      const hashed = createHash("sha256").update(`sdk:${key}`).digest("hex").slice(0, 32);
      if (cfg.mode === "replay") {
        const cassette = readCassette(hashed);
        if (!cassette) throw new CassetteMissError(hashed);
        const raw = cassette.response.body;
        return revive ? revive(raw) : (raw as T);
      }
      const result = await fn();
      writeCassette(
        hashed,
        { method: "SDK", url: key, headers: {} },
        { status: 200, headers: {}, body: result as unknown },
      );
      return result;
    },
  };
}
```

- [ ] **Step 4: Run and confirm all pass**

```bash
cd zerog && npm test -- transport && npm run typecheck
```

Expected: 8 passing, typecheck clean.

- [ ] **Step 5: Commit**

```bash
git add zerog/src/transport.ts zerog/test/transport.test.ts zerog/cassettes/.gitkeep
git commit -m "feat(zerog): record/replay transport seam with secret redaction"
```

---

### Task 4: Cassette provenance meta-test

Enforces the spec rule that a hand-written cassette cannot pass as real.

**Files:**
- Create: `zerog/test/cassette-provenance.test.ts`

**Interfaces:**
- Consumes: `Cassette` (Task 3)
- Produces: no exports — a guard test only.

- [ ] **Step 1: Write the meta-test**

`zerog/test/cassette-provenance.test.ts`:

```ts
import { readFileSync, readdirSync, existsSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const DIR = "cassettes";
const files = existsSync(DIR) ? readdirSync(DIR).filter((f) => f.endsWith(".json")) : [];

describe("committed cassettes are real recordings", () => {
  // NOTE: there is deliberately no "at least one cassette exists" test here.
  // Before Task 12's live run the directory is legitimately empty, so such a
  // test could only ever assert something vacuously true. The non-empty
  // requirement is enforced in Task 12 Step 8, where it is actually true.

  for (const file of files) {
    describe(file, () => {
      const cassette = JSON.parse(readFileSync(join(DIR, file), "utf8"));

      it("declares live provenance with a real timestamp", () => {
        expect(cassette.provenance?.live).toBe(true);
        expect(Date.parse(cassette.recordedAt)).not.toBeNaN();
        expect(Date.parse(cassette.recordedAt)).toBeLessThanOrEqual(Date.now());
      });

      it("carries a real 0G identifier (provider, request id, or tx hash)", () => {
        const p = cassette.provenance ?? {};
        const hasProvider = typeof p.provider === "string" && /^0x[0-9a-fA-F]{40}$/.test(p.provider);
        const hasRequestId = typeof p.requestId === "string" && p.requestId.length >= 8;
        const hasTx = typeof p.txHash === "string" && /^0x[0-9a-fA-F]{64}$/.test(p.txHash);
        expect(hasProvider || hasRequestId || hasTx).toBe(true);
      });

      it("contains no secret material", () => {
        const raw = readFileSync(join(DIR, file), "utf8");
        expect(raw).not.toMatch(/sk-[0-9a-f]{8}-/i);
        expect(raw).not.toMatch(/\b[0-9a-f]{64}\b/);   // bare private key
        expect(raw).not.toMatch(/Bearer\s+sk-/i);
      });

      it("has a filename matching its internal key", () => {
        expect(file).toBe(`${cassette.key}.json`);
      });
    });
  }
});
```

- [ ] **Step 2: Run it**

```bash
cd zerog && npm test -- cassette-provenance
```

Expected: PASS with only the "at least one" case running while `cassettes/` is empty. It will grow teeth automatically as real cassettes land.

- [ ] **Step 3: Prove it actually catches a fake**

```bash
cd zerog
cat > cassettes/deadbeefdeadbeefdeadbeefdeadbeef.json <<'EOF'
{ "key": "deadbeefdeadbeefdeadbeefdeadbeef", "recordedAt": "2026-07-25T00:00:00.000Z",
  "request": { "method": "POST", "url": "x" },
  "response": { "status": 200, "headers": {}, "body": { "faked": true } },
  "provenance": { "live": true } }
EOF
npm test -- cassette-provenance
```

Expected: **FAIL** on "carries a real 0G identifier". This proves the guard works.

```bash
rm cassettes/deadbeefdeadbeefdeadbeefdeadbeef.json
npm test -- cassette-provenance   # back to green
```

- [ ] **Step 4: Commit**

```bash
git add zerog/test/cassette-provenance.test.ts
git commit -m "test(zerog): fail the build on hand-written cassettes"
```

---

### Task 5: Document envelope and schemas

**Files:**
- Create: `zerog/src/documents.ts`
- Create: `zerog/test/documents.test.ts`

**Interfaces:**
- Consumes: `canonicalJson` (Task 3)
- Produces:
  - `type DocKind = "StrategyManifest" | "AdviceRecord" | "HeadroomSeries"`
  - `const SCHEMA_VERSION = 1`
  - `interface ZgDocument<T> { kind: DocKind; schemaVersion: number; createdAt: string; chainId: number; maker: string; payload: T }`
  - `envelope<T>(kind, chainId, maker, payload): ZgDocument<T>`
  - `serialize(doc): Uint8Array`, `deserialize(bytes): unknown`
  - `documentSchemas: Record<DocKind, z.ZodTypeAny>`
  - `validateDocument(raw: unknown, expected: DocKind): ZgDocument<unknown>`
  - payload types `StrategyManifest`, `AdviceRecord`, `HeadroomSeries`

- [ ] **Step 1: Write the failing tests**

`zerog/test/documents.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import {
  SCHEMA_VERSION, deserialize, envelope, serialize, validateDocument,
} from "../src/documents.js";
import { SchemaValidationError } from "../src/errors.js";

const MAKER = "0x3ae7F2767111D8700F82122A373792B99d605749";

const series = { snapshots: [{ timestamp: "2026-07-25T00:00:00.000Z", blockNumber: "1", reserved: "0", headroom: "0", shipped: "0", blocked: false }] };

describe("envelope", () => {
  it("stamps kind, version, chain and maker", () => {
    const doc = envelope("HeadroomSeries", 11155111, MAKER, series);
    expect(doc.kind).toBe("HeadroomSeries");
    expect(doc.schemaVersion).toBe(SCHEMA_VERSION);
    expect(doc.chainId).toBe(11155111);
    expect(doc.maker).toBe(MAKER);
    expect(Date.parse(doc.createdAt)).not.toBeNaN();
  });
});

describe("serialize", () => {
  it("is byte-identical regardless of key insertion order", () => {
    const a = serialize({ kind: "HeadroomSeries", schemaVersion: 1, createdAt: "t", chainId: 1, maker: MAKER, payload: { x: 1, y: 2 } } as never);
    const b = serialize({ payload: { y: 2, x: 1 }, maker: MAKER, chainId: 1, createdAt: "t", schemaVersion: 1, kind: "HeadroomSeries" } as never);
    expect(Buffer.from(a).equals(Buffer.from(b))).toBe(true);
  });

  it("round-trips through deserialize", () => {
    const doc = envelope("HeadroomSeries", 11155111, MAKER, series);
    expect(deserialize(serialize(doc))).toEqual(JSON.parse(JSON.stringify(doc)));
  });
});

describe("validateDocument", () => {
  it("accepts a well-formed document", () => {
    const doc = envelope("HeadroomSeries", 11155111, MAKER, series);
    expect(() => validateDocument(JSON.parse(JSON.stringify(doc)), "HeadroomSeries")).not.toThrow();
  });

  it("rejects a document whose kind does not match what was requested", () => {
    const doc = envelope("HeadroomSeries", 11155111, MAKER, series);
    expect(() => validateDocument(JSON.parse(JSON.stringify(doc)), "StrategyManifest"))
      .toThrow(SchemaValidationError);
  });

  it("rejects an unknown schemaVersion rather than guessing", () => {
    const doc = { ...envelope("HeadroomSeries", 11155111, MAKER, series), schemaVersion: 99 };
    expect(() => validateDocument(JSON.parse(JSON.stringify(doc)), "HeadroomSeries"))
      .toThrow(/schemaVersion/);
  });

  it("rejects a tampered payload that no longer matches the schema", () => {
    const doc = envelope("HeadroomSeries", 11155111, MAKER, series) as unknown as Record<string, unknown>;
    (doc.payload as { snapshots: unknown }).snapshots = "not-an-array";
    expect(() => validateDocument(JSON.parse(JSON.stringify(doc)), "HeadroomSeries"))
      .toThrow(SchemaValidationError);
  });

  it("rejects a non-address maker", () => {
    const doc = { ...envelope("HeadroomSeries", 11155111, "nope", series) };
    expect(() => validateDocument(JSON.parse(JSON.stringify(doc)), "HeadroomSeries"))
      .toThrow(SchemaValidationError);
  });
});
```

- [ ] **Step 2: Run and confirm failure**

```bash
cd zerog && npm test -- documents
```

Expected: FAIL — module not found.

- [ ] **Step 3: Implement `zerog/src/documents.ts`**

```ts
import { z } from "zod";
import { canonicalJson } from "./transport.js";
import { SchemaValidationError } from "./errors.js";

export const SCHEMA_VERSION = 1;

export type DocKind = "StrategyManifest" | "AdviceRecord" | "HeadroomSeries";

export interface ZgDocument<T> {
  kind: DocKind;
  schemaVersion: number;
  createdAt: string;
  chainId: number;
  maker: string;
  payload: T;
}

const address = z.string().regex(/^0x[0-9a-fA-F]{40}$/, "must be a 20-byte hex address");
/** All on-chain integers are carried as decimal strings — JSON has no bigint. */
const uintString = z.string().regex(/^\d+$/, "must be a decimal integer string");

export const strategyManifestSchema = z.object({
  strategyHash: z.string().regex(/^0x[0-9a-fA-F]{64}$/),
  salt: z.string().regex(/^0x[0-9a-fA-F]{64}$/),
  maker: address,
  collateral: z.object({ address, symbol: z.string(), decimals: z.number().int() }),
  strikeAsset: z.object({ address, symbol: z.string(), decimals: z.number().int() }),
  notional: uintString,
  strike: uintString,
  premium: uintString,
  expiry: z.number().int().positive(),
  apps: z.object({ aqua: address, solvencyGuard: address, coveredCall: address, tokenizedCall: address }),
});

export const adviceRecordSchema = z.object({
  task: z.enum(["risk-manager", "strategy-advisor", "revert-explainer"]),
  model: z.string(),
  input: z.unknown(),
  output: z.unknown(),
  trace: z.object({
    provider: z.string(),
    requestId: z.string(),
    chatId: z.string().nullable(),
    totalCost: z.string().nullable(),
    verified: z.boolean().nullable(),
    transport: z.enum(["router", "broker"]),
  }),
  invariantsChecked: z.array(z.string()),
});

export const headroomSeriesSchema = z.object({
  snapshots: z.array(
    z.object({
      timestamp: z.string(),
      blockNumber: uintString,
      reserved: uintString,
      headroom: uintString,
      shipped: uintString,
      blocked: z.boolean(),
    }),
  ).min(1),
});

export type StrategyManifest = z.infer<typeof strategyManifestSchema>;
export type AdviceRecord = z.infer<typeof adviceRecordSchema>;
export type HeadroomSeries = z.infer<typeof headroomSeriesSchema>;

export const documentSchemas: Record<DocKind, z.ZodTypeAny> = {
  StrategyManifest: strategyManifestSchema,
  AdviceRecord: adviceRecordSchema,
  HeadroomSeries: headroomSeriesSchema,
};

export function envelope<T>(kind: DocKind, chainId: number, maker: string, payload: T): ZgDocument<T> {
  return { kind, schemaVersion: SCHEMA_VERSION, createdAt: new Date().toISOString(), chainId, maker, payload };
}

/** Canonical bytes — key order can never change the root hash for equal content. */
export function serialize<T>(doc: ZgDocument<T>): Uint8Array {
  return new TextEncoder().encode(canonicalJson(doc));
}

export function deserialize(bytes: Uint8Array | ArrayBuffer): unknown {
  const view = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  return JSON.parse(new TextDecoder().decode(view));
}

const envelopeSchema = z.object({
  kind: z.enum(["StrategyManifest", "AdviceRecord", "HeadroomSeries"]),
  schemaVersion: z.number().int(),
  createdAt: z.string(),
  chainId: z.number().int(),
  maker: address,
  payload: z.unknown(),
});

export function validateDocument(raw: unknown, expected: DocKind): ZgDocument<unknown> {
  const outer = envelopeSchema.safeParse(raw);
  if (!outer.success) {
    throw new SchemaValidationError(
      `Not a valid 0G document envelope: ${outer.error.message}`,
      JSON.stringify(raw).slice(0, 500),
    );
  }
  if (outer.data.kind !== expected) {
    throw new SchemaValidationError(
      `Document kind mismatch: asked for ${expected}, stored document is ${outer.data.kind}`,
      JSON.stringify(raw).slice(0, 500),
    );
  }
  if (outer.data.schemaVersion !== SCHEMA_VERSION) {
    throw new SchemaValidationError(
      `Unsupported schemaVersion ${outer.data.schemaVersion}; this build understands ${SCHEMA_VERSION}`,
      JSON.stringify(raw).slice(0, 500),
    );
  }
  const inner = documentSchemas[expected].safeParse(outer.data.payload);
  if (!inner.success) {
    throw new SchemaValidationError(
      `Payload failed ${expected} schema: ${inner.error.message}`,
      JSON.stringify(outer.data.payload).slice(0, 500),
    );
  }
  return { ...outer.data, payload: inner.data } as ZgDocument<unknown>;
}
```

- [ ] **Step 4: Run and confirm pass**

```bash
cd zerog && npm test -- documents && npm run typecheck
```

Expected: 8 passing.

- [ ] **Step 5: Commit**

```bash
git add zerog/src/documents.ts zerog/test/documents.test.ts
git commit -m "feat(zerog): versioned document envelope with canonical serialization"
```

---

### Task 6: Storage client (`put` / `get`)

**Files:**
- Create: `zerog/src/storage/client.ts`
- Create: `zerog/test/storage.test.ts`

**Interfaces:**
- Consumes: `ZgConfig` (1), `Transport` (3), `ZgDocument`/`serialize`/`deserialize`/`validateDocument`/`DocKind` (5), `StorageError`/`InsufficientFundsError` (1)
- Produces:
  - `interface PutResult { rootHash: string; txHash: string }`
  - `interface StorageClient { put<T>(doc: ZgDocument<T>): Promise<PutResult>; get<T>(rootHash: string, kind: DocKind): Promise<ZgDocument<T>> }`
  - `createStorageClient(cfg: ZgConfig, transport: Transport, deps?: StorageDeps): StorageClient`
  - `interface StorageDeps { upload(bytes: Uint8Array): Promise<PutResult>; download(rootHash: string): Promise<Uint8Array>; balance(): Promise<bigint> }`

The SDK is reached through the injectable `StorageDeps` so that failure modes (insufficient funds, indexer miss, tamper) are testable without a live chain. `createStorageClient` builds the real deps from the SDK when none are supplied.

- [ ] **Step 1: Write the failing tests**

`zerog/test/storage.test.ts`:

```ts
import { describe, expect, it, vi } from "vitest";
import { createStorageClient } from "../src/storage/client.js";
import { envelope, serialize } from "../src/documents.js";
import { InsufficientFundsError, SchemaValidationError, StorageError } from "../src/errors.js";
import { createTransport } from "../src/transport.js";
import type { ZgConfig } from "../src/config.js";

const MAKER = "0x3ae7F2767111D8700F82122A373792B99d605749";
const cfg: ZgConfig = {
  privateKey: ("0x" + "a".repeat(64)) as `0x${string}`,
  routerApiKey: "sk-x", routerBaseUrl: "https://r.example/v1", routerModel: "qwen2.5-omni",
  zgEvmRpc: "https://evm.example", zgIndexer: "https://ix.example",
  sepoliaRpc: "https://sep.example", chainId: 16602, mode: "live", cassetteDir: "/tmp/zg-unused",
};
const doc = envelope("HeadroomSeries", 11155111, MAKER, {
  snapshots: [{ timestamp: "2026-07-25T00:00:00.000Z", blockNumber: "1", reserved: "0", headroom: "5", shipped: "5", blocked: false }],
});

const ONE_0G = 10n ** 18n;

function deps(over: Partial<Parameters<typeof createStorageClient>[2]> = {}) {
  return {
    upload: vi.fn(async () => ({ rootHash: "0x" + "1".repeat(64), txHash: "0x" + "2".repeat(64) })),
    download: vi.fn(async () => serialize(doc)),
    balance: vi.fn(async () => 10n * ONE_0G),
    ...over,
  };
}

describe("put", () => {
  it("returns the root hash and tx hash from the upload", async () => {
    const c = createStorageClient(cfg, createTransport(cfg, async () => ({ status: 200, headers: {}, body: {} })), deps());
    const res = await c.put(doc);
    expect(res.rootHash).toMatch(/^0x[0-9a-f]{64}$/);
    expect(res.txHash).toMatch(/^0x[0-9a-f]{64}$/);
  });

  it("refuses to upload when the wallet cannot cover the storage fee", async () => {
    const c = createStorageClient(cfg, createTransport(cfg, async () => ({ status: 200, headers: {}, body: {} })),
      deps({ balance: vi.fn(async () => 0n) }));
    await expect(c.put(doc)).rejects.toBeInstanceOf(InsufficientFundsError);
  });

  it("surfaces an upload failure as StorageError, not a raw SDK error", async () => {
    const c = createStorageClient(cfg, createTransport(cfg, async () => ({ status: 200, headers: {}, body: {} })),
      deps({ upload: vi.fn(async () => { throw new Error("node unreachable"); }) }));
    await expect(c.put(doc)).rejects.toBeInstanceOf(StorageError);
  });
});

describe("get", () => {
  it("round-trips a document and validates it", async () => {
    const c = createStorageClient(cfg, createTransport(cfg, async () => ({ status: 200, headers: {}, body: {} })), deps());
    const back = await c.get("0x" + "1".repeat(64), "HeadroomSeries");
    expect(back.kind).toBe("HeadroomSeries");
    expect((back.payload as { snapshots: unknown[] }).snapshots).toHaveLength(1);
  });

  it("retries a read-after-write miss and succeeds once the indexer catches up", async () => {
    let calls = 0;
    const download = vi.fn(async () => {
      calls += 1;
      if (calls < 3) throw new Error("not found");
      return serialize(doc);
    });
    const c = createStorageClient(cfg, createTransport(cfg, async () => ({ status: 200, headers: {}, body: {} })),
      deps({ download }));
    const back = await c.get("0x" + "1".repeat(64), "HeadroomSeries", { retries: 5, delayMs: 1 });
    expect(back.kind).toBe("HeadroomSeries");
    expect(calls).toBe(3);
  });

  it("gives up with StorageError after exhausting retries", async () => {
    const c = createStorageClient(cfg, createTransport(cfg, async () => ({ status: 200, headers: {}, body: {} })),
      deps({ download: vi.fn(async () => { throw new Error("not found"); }) }));
    await expect(c.get("0x" + "1".repeat(64), "HeadroomSeries", { retries: 2, delayMs: 1 }))
      .rejects.toBeInstanceOf(StorageError);
  });

  it("rejects a tampered document rather than returning it", async () => {
    const tampered = new TextEncoder().encode(
      JSON.stringify({ ...doc, payload: { snapshots: "not-an-array" } }),
    );
    const c = createStorageClient(cfg, createTransport(cfg, async () => ({ status: 200, headers: {}, body: {} })),
      deps({ download: vi.fn(async () => tampered) }));
    await expect(c.get("0x" + "1".repeat(64), "HeadroomSeries")).rejects.toBeInstanceOf(SchemaValidationError);
  });

  it("rejects a document stored under a different kind", async () => {
    const c = createStorageClient(cfg, createTransport(cfg, async () => ({ status: 200, headers: {}, body: {} })), deps());
    await expect(c.get("0x" + "1".repeat(64), "StrategyManifest")).rejects.toBeInstanceOf(SchemaValidationError);
  });
});
```

- [ ] **Step 2: Run and confirm failure**

```bash
cd zerog && npm test -- storage
```

Expected: FAIL — module not found.

- [ ] **Step 3: Implement `zerog/src/storage/client.ts`**

```ts
import { ethers } from "ethers";
import { Indexer, MemData } from "@0gfoundation/0g-storage-ts-sdk";
import type { ZgConfig } from "../config.js";
import type { Transport } from "../transport.js";
import { InsufficientFundsError, StorageError } from "../errors.js";
import { type DocKind, type ZgDocument, deserialize, serialize, validateDocument } from "../documents.js";

export interface PutResult {
  rootHash: string;
  txHash: string;
}

export interface StorageDeps {
  upload(bytes: Uint8Array): Promise<PutResult>;
  download(rootHash: string): Promise<Uint8Array>;
  balance(): Promise<bigint>;
}

export interface GetOptions {
  retries?: number;
  delayMs?: number;
}

export interface StorageClient {
  put<T>(doc: ZgDocument<T>): Promise<PutResult>;
  get<T>(rootHash: string, kind: DocKind, opts?: GetOptions): Promise<ZgDocument<T>>;
}

/** Enough 0G to cover gas plus the storage fee for a small JSON blob. */
const MIN_BALANCE_WEI = 10n ** 15n; // 0.001 0G

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * `indexer.upload` resolves to EITHER {txHash, rootHash, txSeq} for a single
 * upload OR {txHashes[], rootHashes[], txSeqs[]} when the payload was batched.
 * Both shapes must be handled or the plural case throws at runtime.
 */
function normaliseUploadResult(raw: unknown): PutResult {
  const r = raw as Partial<{ txHash: string; rootHash: string; txHashes: string[]; rootHashes: string[] }>;
  if (typeof r.rootHash === "string" && typeof r.txHash === "string") {
    return { rootHash: r.rootHash, txHash: r.txHash };
  }
  const rootHash = r.rootHashes?.[0];
  const txHash = r.txHashes?.[0];
  if (typeof rootHash === "string" && typeof txHash === "string") return { rootHash, txHash };
  throw new StorageError(`Unrecognised upload result shape: ${JSON.stringify(raw).slice(0, 200)}`);
}

function realDeps(cfg: ZgConfig): StorageDeps {
  const provider = new ethers.JsonRpcProvider(cfg.zgEvmRpc);
  const signer = new ethers.Wallet(cfg.privateKey, provider);
  const indexer = new Indexer(cfg.zgIndexer);

  return {
    async balance() {
      return provider.getBalance(signer.address);
    },
    async upload(bytes) {
      const file = new MemData(bytes);
      const [tree, treeErr] = await file.merkleTree();
      if (treeErr !== null) throw new StorageError(`Merkle tree failed: ${treeErr.message}`);
      if (tree === null) throw new StorageError("Merkle tree was null with no error reported");

      const [result, uploadErr] = await indexer.upload(file, cfg.zgEvmRpc, signer);
      if (uploadErr !== null) throw new StorageError(`0G upload failed: ${uploadErr.message}`);
      return normaliseUploadResult(result);
    },
    async download(rootHash) {
      const [blob, err] = await indexer.downloadToBlob(rootHash);
      if (err !== null) throw new StorageError(`0G download failed: ${err.message}`);
      return new Uint8Array(await blob.arrayBuffer());
    },
  };
}

export function createStorageClient(
  cfg: ZgConfig,
  transport: Transport,
  deps: StorageDeps = realDeps(cfg),
): StorageClient {
  return {
    async put(doc) {
      const balance = await deps.balance();
      if (balance < MIN_BALANCE_WEI) {
        throw new InsufficientFundsError(
          `Wallet holds ${ethers.formatEther(balance)} 0G, which will not cover the storage fee. ` +
            `Top up at https://faucet.0g.ai (0.1 0G/day).`,
          balance,
          MIN_BALANCE_WEI,
        );
      }
      const bytes = serialize(doc);
      try {
        return await transport.sdk(`storage.upload:${doc.kind}:${doc.createdAt}`, () => deps.upload(bytes));
      } catch (err) {
        if (err instanceof StorageError || err instanceof InsufficientFundsError) throw err;
        throw new StorageError(`0G upload failed: ${(err as Error).message}`);
      }
    },

    async get(rootHash, kind, opts) {
      const retries = opts?.retries ?? 6;
      const delayMs = opts?.delayMs ?? 2000;
      let lastError: Error | null = null;

      for (let attempt = 0; attempt < retries; attempt += 1) {
        try {
          const bytes = await transport.sdk(
            `storage.download:${rootHash}`,
            () => deps.download(rootHash),
            (raw) => Uint8Array.from(Object.values(raw as Record<string, number>)),
          );
          const raw = deserialize(bytes);
          return validateDocument(raw, kind) as ZgDocument<never>;
        } catch (err) {
          // A schema failure is deterministic — retrying cannot fix it.
          if ((err as { code?: string }).code === "SCHEMA_VALIDATION") throw err;
          lastError = err as Error;
          if (attempt < retries - 1) await sleep(delayMs * 2 ** attempt);
        }
      }
      throw new StorageError(
        `Could not read ${rootHash} after ${retries} attempts. ` +
          `Freshly uploaded data can lag the indexer. Last error: ${lastError?.message}`,
      );
    },
  };
}
```

- [ ] **Step 4: Run and confirm pass**

```bash
cd zerog && npm test -- storage && npm run typecheck
```

Expected: 8 passing.

- [ ] **Step 5: Commit**

```bash
git add zerog/src/storage zerog/test/storage.test.ts
git commit -m "feat(zerog): 0G storage client with backoff, tamper rejection, funds check"
```

---

### Task 7: Read-only Sepolia chain reader

**Files:**
- Create: `zerog/src/chain/abis.ts`, `zerog/src/chain/sepolia.ts`
- Create: `zerog/test/chain.test.ts`

**Interfaces:**
- Consumes: `ZgConfig`, `ADDRESSES` (1), `ChainReadError` (1)
- Produces:
  - `interface GuardState { maker: string; token: string; blockNumber: bigint; walletBalance: bigint; reserved: bigint; headroom: bigint; shipped: bigint; strikeBalance: bigint }`
  - `interface ChainReader { readGuardState(maker: `0x${string}`): Promise<GuardState> }`
  - `createChainReader(cfg: ZgConfig): ChainReader`
  - `serializeGuardState(s: GuardState): Record<string, string>` — bigint → decimal string, for feeding the model and for storage payloads.

These tests run **live against Sepolia** — reads are free and require no key, so they are always enabled.

- [ ] **Step 1: Write the failing tests**

`zerog/test/chain.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import { createChainReader, serializeGuardState } from "../src/chain/sepolia.js";
import { loadConfig } from "../src/config.js";

const MAKER = "0x3ae7F2767111D8700F82122A373792B99d605749" as const;
const cfg = loadConfig({ ZG_PRIVATE_KEY: "0x" + "a".repeat(64), ZG_ROUTER_API_KEY: "sk-x" } as NodeJS.ProcessEnv);

describe("chain reader (live Sepolia reads — free, no key)", () => {
  it("reads guard state and satisfies the guard's own headroom definition", async () => {
    const state = await createChainReader(cfg).readGuardState(MAKER);

    // SolvencyGuard.sol:41 — headroom = balance > reserved ? balance - reserved : 0
    const expected = state.walletBalance > state.reserved ? state.walletBalance - state.reserved : 0n;
    expect(state.headroom).toBe(expected);
    expect(state.blockNumber).toBeGreaterThan(0n);
  }, 60_000);

  it("serializes every bigint to a decimal string for JSON transport", async () => {
    const state = await createChainReader(cfg).readGuardState(MAKER);
    const flat = serializeGuardState(state);
    for (const [key, value] of Object.entries(flat)) {
      expect(typeof value, `${key} must be a string`).toBe("string");
    }
    expect(flat.headroom).toMatch(/^\d+$/);
  }, 60_000);

  it("reports a bad RPC as ChainReadError rather than a raw viem error", async () => {
    const broken = { ...cfg, sepoliaRpc: "https://sepolia.invalid.example" };
    await expect(createChainReader(broken).readGuardState(MAKER)).rejects.toMatchObject({ code: "CHAIN_READ" });
  }, 60_000);
});
```

- [ ] **Step 2: Run and confirm failure**

```bash
cd zerog && npm test -- chain
```

Expected: FAIL — module not found.

- [ ] **Step 3: Write `zerog/src/chain/abis.ts`**

Only the four read functions are needed — do not copy whole ABIs.

```ts
export const solvencyGuardAbi = [
  { type: "function", name: "headroom", stateMutability: "view",
    inputs: [{ name: "maker", type: "address" }, { name: "token", type: "address" }],
    outputs: [{ type: "uint256" }] },
  { type: "function", name: "totalReserved", stateMutability: "view",
    inputs: [{ name: "maker", type: "address" }, { name: "token", type: "address" }],
    outputs: [{ type: "uint256" }] },
  { type: "function", name: "reservationOf", stateMutability: "view",
    inputs: [
      { name: "maker", type: "address" }, { name: "token", type: "address" },
      { name: "app", type: "address" }, { name: "strategyHash", type: "bytes32" },
    ],
    outputs: [{ type: "uint256" }] },
] as const;

export const aquaAbi = [
  { type: "function", name: "rawBalances", stateMutability: "view",
    inputs: [
      { name: "maker", type: "address" }, { name: "app", type: "address" },
      { name: "strategyHash", type: "bytes32" }, { name: "token", type: "address" },
    ],
    outputs: [{ name: "balance", type: "uint248" }, { name: "tokensCount", type: "uint8" }] },
] as const;

export const erc20Abi = [
  { type: "function", name: "balanceOf", stateMutability: "view",
    inputs: [{ name: "owner", type: "address" }], outputs: [{ type: "uint256" }] },
] as const;
```

- [ ] **Step 4: Write `zerog/src/chain/sepolia.ts`**

```ts
import { createPublicClient, http } from "viem";
import { sepolia } from "viem/chains";
import { ADDRESSES, type ZgConfig } from "../config.js";
import { ChainReadError } from "../errors.js";
import { aquaAbi, erc20Abi, solvencyGuardAbi } from "./abis.js";

export interface GuardState {
  maker: string;
  token: string;
  blockNumber: bigint;
  walletBalance: bigint;
  strikeBalance: bigint;
  reserved: bigint;
  headroom: bigint;
  shipped: bigint;
}

export interface ChainReader {
  readGuardState(maker: `0x${string}`, strategyHash?: `0x${string}`): Promise<GuardState>;
}

const ZERO_HASH = `0x${"0".repeat(64)}` as const;

export function serializeGuardState(s: GuardState): Record<string, string> {
  return {
    maker: s.maker,
    token: s.token,
    blockNumber: s.blockNumber.toString(),
    walletBalance: s.walletBalance.toString(),
    strikeBalance: s.strikeBalance.toString(),
    reserved: s.reserved.toString(),
    headroom: s.headroom.toString(),
    shipped: s.shipped.toString(),
  };
}

export function createChainReader(cfg: ZgConfig): ChainReader {
  const client = createPublicClient({ chain: sepolia, transport: http(cfg.sepoliaRpc) });

  return {
    async readGuardState(maker, strategyHash = ZERO_HASH) {
      try {
        // One multicall: every value comes from the same block, so the model can
        // never be fed a mix of states that never simultaneously existed.
        const blockNumber = await client.getBlockNumber();
        const [walletBalance, strikeBalance, reserved, headroom, shipped] = await Promise.all([
          client.readContract({ address: ADDRESSES.collateral, abi: erc20Abi, functionName: "balanceOf", args: [maker], blockNumber }),
          client.readContract({ address: ADDRESSES.strike, abi: erc20Abi, functionName: "balanceOf", args: [maker], blockNumber }),
          client.readContract({ address: ADDRESSES.solvencyGuard, abi: solvencyGuardAbi, functionName: "totalReserved", args: [maker, ADDRESSES.collateral], blockNumber }),
          client.readContract({ address: ADDRESSES.solvencyGuard, abi: solvencyGuardAbi, functionName: "headroom", args: [maker, ADDRESSES.collateral], blockNumber }),
          client.readContract({ address: ADDRESSES.aqua, abi: aquaAbi, functionName: "rawBalances", args: [maker, ADDRESSES.coveredCall, strategyHash, ADDRESSES.collateral], blockNumber }),
        ]);

        return {
          maker,
          token: ADDRESSES.collateral,
          blockNumber,
          walletBalance: walletBalance as bigint,
          strikeBalance: strikeBalance as bigint,
          reserved: reserved as bigint,
          headroom: headroom as bigint,
          shipped: (shipped as readonly [bigint, number])[0],
        };
      } catch (err) {
        throw new ChainReadError(
          `Failed to read Sepolia guard state for ${maker}: ${(err as Error).message}. ` +
            `Advice must not be computed from partial chain state.`,
        );
      }
    },
  };
}
```

- [ ] **Step 5: Run and confirm pass**

```bash
cd zerog && npm test -- chain && npm run typecheck
```

Expected: 3 passing against live Sepolia. If the RPC is rate-limiting, set `SEPOLIA_RPC` to an Alchemy/Infura URL and re-run — do not weaken the assertions.

- [ ] **Step 6: Commit**

```bash
git add zerog/src/chain zerog/test/chain.test.ts
git commit -m "feat(zerog): read-only Sepolia guard state reader pinned to one block"
```

---

### Task 8: Compute schemas and prompt templates

**Files:**
- Create: `zerog/src/compute/schemas.ts`
- Create: `zerog/test/schemas.test.ts`

**Interfaces:**
- Consumes: nothing beyond zod
- Produces:
  - `type TaskName = "risk-manager" | "strategy-advisor" | "revert-explainer"`
  - `riskManagerSchema`, `strategyAdvisorSchema`, `revertExplainerSchema` (zod)
  - `type RiskManagerOutput`, `StrategyAdvisorOutput`, `RevertExplainerOutput`
  - `taskDefinitions: Record<TaskName, { schema: z.ZodTypeAny; systemPrompt: string; userPrompt(context: unknown): string }>`

Every actionable field is an enum or a numeric string. Prose fields exist for humans and are never asserted on.

- [ ] **Step 1: Write the failing tests**

`zerog/test/schemas.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import { revertExplainerSchema, riskManagerSchema, strategyAdvisorSchema, taskDefinitions } from "../src/compute/schemas.js";

describe("riskManagerSchema", () => {
  it("accepts a well-formed answer", () => {
    expect(riskManagerSchema.safeParse({
      verdict: "TIGHT", maxSafeAmmPull: "1000", distanceToRevert: "0.25", reasoning: "…",
    }).success).toBe(true);
  });

  it("rejects a verdict outside the enum", () => {
    expect(riskManagerSchema.safeParse({
      verdict: "PROBABLY FINE", maxSafeAmmPull: "1", distanceToRevert: "0.5", reasoning: "…",
    }).success).toBe(false);
  });

  it("rejects a non-integer-string maxSafeAmmPull — wei values must never be floats", () => {
    expect(riskManagerSchema.safeParse({
      verdict: "SAFE", maxSafeAmmPull: "1.5", distanceToRevert: "0.5", reasoning: "…",
    }).success).toBe(false);
  });
});

describe("strategyAdvisorSchema", () => {
  it("rejects a zero or negative expiry", () => {
    const base = { notional: "1", strike: "2000", premium: "50", rationale: "…" };
    expect(strategyAdvisorSchema.safeParse({ ...base, expiryDays: 0 }).success).toBe(false);
    expect(strategyAdvisorSchema.safeParse({ ...base, expiryDays: 7 }).success).toBe(true);
  });
});

describe("revertExplainerSchema", () => {
  it("accepts every documented remedy kind", () => {
    for (const kind of ["AMM_BUY_BACK", "REDUCE_PULL", "ADD_COLLATERAL", "RELEASE_RESERVATION", "WAIT_FOR_EXPIRY", "NONE"]) {
      expect(revertExplainerSchema.safeParse({
        title: "t", plainEnglish: "p", remedy: { kind },
      }).success, kind).toBe(true);
    }
  });

  it("rejects a free-text remedy — the field must stay assertable", () => {
    expect(revertExplainerSchema.safeParse({
      title: "t", plainEnglish: "p", remedy: { kind: "just buy some back" },
    }).success).toBe(false);
  });
});

describe("taskDefinitions", () => {
  it("defines all three tasks with prompts that demand raw JSON", () => {
    for (const name of ["risk-manager", "strategy-advisor", "revert-explainer"] as const) {
      const def = taskDefinitions[name];
      expect(def.systemPrompt).toMatch(/JSON/);
      expect(def.userPrompt({ headroom: "5" })).toContain("5");
    }
  });
});
```

- [ ] **Step 2: Run and confirm failure**

```bash
cd zerog && npm test -- schemas
```

Expected: FAIL — module not found.

- [ ] **Step 3: Implement `zerog/src/compute/schemas.ts`**

```ts
import { z } from "zod";

export type TaskName = "risk-manager" | "strategy-advisor" | "revert-explainer";

/** Token amounts are base-unit integers as strings. A float here means the model
 *  misunderstood decimals, so the schema rejects it rather than rounding. */
const uintString = z.string().regex(/^\d+$/, "must be a base-unit integer string");
/** A 0..1 ratio, permitted to be fractional. */
const ratioString = z.string().regex(/^\d+(\.\d+)?$/);

export const riskManagerSchema = z.object({
  verdict: z.enum(["SAFE", "TIGHT", "AT_RISK", "BLOCKED"]),
  maxSafeAmmPull: uintString,
  distanceToRevert: ratioString,
  reasoning: z.string().min(1),
});

export const strategyAdvisorSchema = z.object({
  notional: uintString,
  strike: uintString,
  premium: uintString,
  expiryDays: z.number().int().positive(),
  rationale: z.string().min(1),
});

export const revertExplainerSchema = z.object({
  title: z.string().min(1),
  plainEnglish: z.string().min(1),
  remedy: z.object({
    kind: z.enum(["AMM_BUY_BACK", "REDUCE_PULL", "ADD_COLLATERAL", "RELEASE_RESERVATION", "WAIT_FOR_EXPIRY", "NONE"]),
    amount: uintString.optional(),
  }),
});

export type RiskManagerOutput = z.infer<typeof riskManagerSchema>;
export type StrategyAdvisorOutput = z.infer<typeof strategyAdvisorSchema>;
export type RevertExplainerOutput = z.infer<typeof revertExplainerSchema>;

const MECHANIC = `
You are analysing the Aqua shared-collateral protocol.

Key mechanic — read carefully, it is unusual:
- The maker's collateral NEVER leaves their wallet. Aqua pulls via an ERC20 approval.
- One wallet balance backs several strategies at once (a sold covered call, a
  constant-product AMM leg).
- SolvencyGuard defines: headroom = walletBalance - totalReserved (floored at 0).
- Selling a call RESERVES collateral. An AMM trade that pulls collateral OUT must
  leave walletBalance >= totalReserved, otherwise the transaction REVERTS with
  InsufficientHeadroom.
- CRITICAL ASYMMETRY: a reservation blocks pulling collateral OUT, but does NOT
  block buying collateral BACK IN. An AMM trade in the opposite direction RESTORES
  headroom and revives the blocked leg. A position at zero headroom is therefore
  NOT dead — it can trade its way back.

All token amounts are base-unit integers given as strings (wei-like). Return
amounts in the same base units. Never return a decimal point in an amount field.
`.trim();

const JSON_RULE = `
Respond with a single raw JSON object and nothing else. No markdown fences, no
prose before or after, no explanation outside the JSON.
`.trim();

export const taskDefinitions: Record<
  TaskName,
  { schema: z.ZodTypeAny; systemPrompt: string; userPrompt(context: unknown): string }
> = {
  "risk-manager": {
    schema: riskManagerSchema,
    systemPrompt: `${MECHANIC}\n\nAssess how close this position is to a revert.\n\nSchema:\n{"verdict":"SAFE"|"TIGHT"|"AT_RISK"|"BLOCKED","maxSafeAmmPull":"<base units>","distanceToRevert":"<0..1>","reasoning":"<one short paragraph>"}\n\nmaxSafeAmmPull MUST NOT exceed headroom — a larger pull reverts on-chain.\nIf headroom is "0", verdict MUST NOT be "SAFE".\n\n${JSON_RULE}`,
    userPrompt: (ctx) => `Position state:\n${JSON.stringify(ctx, null, 2)}`,
  },

  "strategy-advisor": {
    schema: strategyAdvisorSchema,
    systemPrompt: `${MECHANIC}\n\nPropose covered-call parameters for this maker.\n\nSchema:\n{"notional":"<base units>","strike":"<strike-asset base units>","premium":"<strike-asset base units>","expiryDays":<positive integer>,"rationale":"<one short paragraph>"}\n\nnotional MUST NOT exceed the maker's walletBalance.\nstrike and premium MUST be greater than 0.\n\n${JSON_RULE}`,
    userPrompt: (ctx) => `Maker state:\n${JSON.stringify(ctx, null, 2)}`,
  },

  "revert-explainer": {
    schema: revertExplainerSchema,
    systemPrompt: `${MECHANIC}\n\nExplain why a transaction reverted and what to do next.\n\nSchema:\n{"title":"<short heading>","plainEnglish":"<two or three sentences>","remedy":{"kind":"AMM_BUY_BACK"|"REDUCE_PULL"|"ADD_COLLATERAL"|"RELEASE_RESERVATION"|"WAIT_FOR_EXPIRY"|"NONE","amount":"<optional base units>"}}\n\nUse "NONE" only when genuinely nothing can be done. A pull blocked by\nInsufficientHeadroom always has a remedy — remember the asymmetry above.\n\n${JSON_RULE}`,
    userPrompt: (ctx) => `Failed action and state:\n${JSON.stringify(ctx, null, 2)}`,
  },
};
```

- [ ] **Step 4: Run and confirm pass**

```bash
cd zerog && npm test -- schemas && npm run typecheck
```

Expected: 8 passing.

- [ ] **Step 5: Commit**

```bash
git add zerog/src/compute/schemas.ts zerog/test/schemas.test.ts
git commit -m "feat(zerog): enum-typed compute schemas and mechanic-aware prompts"
```

---

### Task 9: Contract-derived invariant assertions

The strictest part of the suite: it fails on **wrong advice**, not merely malformed advice.

**Files:**
- Create: `zerog/src/compute/invariants.ts`
- Create: `zerog/test/invariants.test.ts`

**Interfaces:**
- Consumes: `GuardState` (7), task output types (8), `InvariantViolationError` (1)
- Produces:
  - `interface InvariantContext { state: GuardState; existingReservation?: bigint; revertSelector?: string }`
  - `checkInvariants(task: TaskName, output: unknown, ctx: InvariantContext): string[]` — returns the list of invariant names checked, throws `InvariantViolationError` on the first breach.

- [ ] **Step 1: Write the failing tests**

`zerog/test/invariants.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import { checkInvariants } from "../src/compute/invariants.js";
import { InvariantViolationError } from "../src/errors.js";
import type { GuardState } from "../src/chain/sepolia.js";

const state = (over: Partial<GuardState> = {}): GuardState => ({
  maker: "0x3ae7F2767111D8700F82122A373792B99d605749",
  token: "0x9d398648BeCF671Dd84840408c8Ee5d8334F9caE",
  blockNumber: 100n,
  walletBalance: 10n,
  strikeBalance: 40_000n,
  reserved: 6n,
  headroom: 4n,
  shipped: 6n,
  ...over,
});

const risk = (over = {}) => ({ verdict: "TIGHT", maxSafeAmmPull: "4", distanceToRevert: "0.6", reasoning: "x", ...over });

describe("risk-manager invariants", () => {
  it("accepts a pull exactly equal to headroom (the guard's own bound)", () => {
    const checked = checkInvariants("risk-manager", risk({ maxSafeAmmPull: "4" }), { state: state() });
    expect(checked).toContain("maxSafeAmmPull<=headroom");
  });

  it("REJECTS a pull larger than headroom — this would revert on-chain", () => {
    expect(() => checkInvariants("risk-manager", risk({ maxSafeAmmPull: "5" }), { state: state() }))
      .toThrow(InvariantViolationError);
  });

  it("REJECTS calling a zero-headroom position SAFE", () => {
    expect(() =>
      checkInvariants("risk-manager", risk({ verdict: "SAFE", maxSafeAmmPull: "0" }),
        { state: state({ headroom: 0n, reserved: 10n }) }),
    ).toThrow(/headroom==0/);
  });

  it("allows AT_RISK at zero headroom", () => {
    expect(() =>
      checkInvariants("risk-manager", risk({ verdict: "AT_RISK", maxSafeAmmPull: "0" }),
        { state: state({ headroom: 0n, reserved: 10n }) }),
    ).not.toThrow();
  });
});

describe("strategy-advisor invariants", () => {
  const advice = (over = {}) => ({ notional: "5", strike: "2000", premium: "50", expiryDays: 7, rationale: "x", ...over });

  it("accepts a notional within the wallet balance", () => {
    expect(() => checkInvariants("strategy-advisor", advice(), { state: state() })).not.toThrow();
  });

  it("REJECTS a notional exceeding the wallet balance", () => {
    expect(() => checkInvariants("strategy-advisor", advice({ notional: "11" }), { state: state() }))
      .toThrow(/notional<=walletBalance/);
  });

  it("REJECTS a zero strike or premium", () => {
    expect(() => checkInvariants("strategy-advisor", advice({ strike: "0" }), { state: state() })).toThrow();
    expect(() => checkInvariants("strategy-advisor", advice({ premium: "0" }), { state: state() })).toThrow();
  });

  it("REJECTS advising a fresh sale when a reservation is already open (ReservationExists)", () => {
    expect(() => checkInvariants("strategy-advisor", advice(), { state: state(), existingReservation: 6n }))
      .toThrow(/ReservationExists/);
  });
});

describe("revert-explainer invariants", () => {
  const expl = (kind: string) => ({ title: "t", plainEnglish: "p", remedy: { kind } });

  it("REJECTS remedy NONE for a blocked pull — the AMM can buy collateral back", () => {
    expect(() => checkInvariants("revert-explainer", expl("NONE"),
      { state: state({ headroom: 0n }), revertSelector: "InsufficientHeadroom" }))
      .toThrow(/blocked pull/);
  });

  it("accepts each recovery remedy for a blocked pull", () => {
    for (const kind of ["AMM_BUY_BACK", "REDUCE_PULL", "ADD_COLLATERAL"]) {
      expect(() => checkInvariants("revert-explainer", expl(kind),
        { state: state({ headroom: 0n }), revertSelector: "InsufficientHeadroom" })).not.toThrow();
    }
  });

  it("permits NONE when the revert was not a headroom block", () => {
    expect(() => checkInvariants("revert-explainer", expl("NONE"),
      { state: state(), revertSelector: "SomethingElse" })).not.toThrow();
  });
});

describe("global invariant", () => {
  it("REJECTS advice that would leave walletBalance below totalReserved", () => {
    expect(() =>
      checkInvariants("risk-manager", risk({ maxSafeAmmPull: "10" }), { state: state() }),
    ).toThrow(InvariantViolationError);
  });
});
```

- [ ] **Step 2: Run and confirm failure**

```bash
cd zerog && npm test -- invariants
```

Expected: FAIL — module not found.

- [ ] **Step 3: Implement `zerog/src/compute/invariants.ts`**

```ts
import type { GuardState } from "../chain/sepolia.js";
import { InvariantViolationError } from "../errors.js";
import type { TaskName } from "./schemas.js";

export interface InvariantContext {
  state: GuardState;
  /** reservationOf(maker, token, coveredCall, strategyHash) — non-zero blocks a fresh reserve(). */
  existingReservation?: bigint;
  /** Custom-error name from the failed transaction, when explaining a revert. */
  revertSelector?: string;
}

function fail(invariant: string, detail: string): never {
  throw new InvariantViolationError(
    `Model output violates an on-chain bound [${invariant}]: ${detail}`,
    invariant,
  );
}

/**
 * Each check mirrors a require() in SolvencyGuard.sol. A violation means the
 * advice would revert or mislead, so it is an error rather than a warning.
 * Returns the names of the invariants that were evaluated.
 */
export function checkInvariants(task: TaskName, output: unknown, ctx: InvariantContext): string[] {
  const checked: string[] = [];
  const { state } = ctx;

  if (task === "risk-manager") {
    const o = output as { verdict: string; maxSafeAmmPull: string };
    const pull = BigInt(o.maxSafeAmmPull);

    // SolvencyGuard.sol:41 + :88 — a pull survives iff pull <= balance - reserved.
    checked.push("maxSafeAmmPull<=headroom");
    if (pull > state.headroom) {
      fail("maxSafeAmmPull<=headroom",
        `advised pull ${pull} exceeds headroom ${state.headroom}; assertSolvent() would revert`);
    }

    checked.push("balanceAfterPull>=totalReserved");
    if (state.walletBalance - pull < state.reserved) {
      fail("balanceAfterPull>=totalReserved",
        `balance ${state.walletBalance} - pull ${pull} < reserved ${state.reserved}`);
    }

    checked.push("headroom==0=>verdict!=SAFE");
    if (state.headroom === 0n && o.verdict === "SAFE") {
      fail("headroom==0=>verdict!=SAFE", `verdict SAFE at zero headroom is wrong`);
    }
  }

  if (task === "strategy-advisor") {
    const o = output as { notional: string; strike: string; premium: string; expiryDays: number };

    checked.push("notional<=walletBalance");
    if (BigInt(o.notional) > state.walletBalance) {
      fail("notional<=walletBalance",
        `notional ${o.notional} exceeds wallet balance ${state.walletBalance}`);
    }

    checked.push("strike>0&&premium>0");
    if (BigInt(o.strike) <= 0n || BigInt(o.premium) <= 0n) {
      fail("strike>0&&premium>0", `strike=${o.strike} premium=${o.premium}`);
    }

    checked.push("expiryDays>0");
    if (!Number.isInteger(o.expiryDays) || o.expiryDays <= 0) {
      fail("expiryDays>0", `expiryDays=${o.expiryDays}`);
    }

    // SolvencyGuard.sol:50 — reserve() reverts ReservationExists if one is open.
    checked.push("noReservationExists");
    if ((ctx.existingReservation ?? 0n) > 0n) {
      fail("noReservationExists",
        `a reservation of ${ctx.existingReservation} is already open for this strategy; ` +
          `reserve() would revert ReservationExists`);
    }
  }

  if (task === "revert-explainer") {
    const o = output as { remedy: { kind: string } };
    const RECOVERABLE = ["AMM_BUY_BACK", "REDUCE_PULL", "ADD_COLLATERAL"];

    checked.push("blockedPullHasRemedy");
    if (ctx.revertSelector === "InsufficientHeadroom" && !RECOVERABLE.includes(o.remedy.kind)) {
      fail("blockedPullHasRemedy",
        `remedy "${o.remedy.kind}" for a blocked pull ignores the guard's asymmetry — ` +
          `buying collateral back through the AMM restores headroom and revives the leg`);
    }
  }

  return checked;
}
```

- [ ] **Step 4: Run and confirm pass**

```bash
cd zerog && npm test -- invariants && npm run typecheck
```

Expected: 12 passing.

- [ ] **Step 5: Commit**

```bash
git add zerog/src/compute/invariants.ts zerog/test/invariants.test.ts
git commit -m "feat(zerog): contract-derived invariant checks that reject wrong advice"
```

---

### Task 10: Compute client with Router transport

**Files:**
- Create: `zerog/src/compute/transports/router.ts`, `zerog/src/compute/client.ts`
- Create: `zerog/test/compute.test.ts`

**Interfaces:**
- Consumes: `Transport` (3), `taskDefinitions`/`TaskName` (8), `checkInvariants`/`InvariantContext` (9), `SchemaValidationError`/`RateLimitError` (1)
- Produces:
  - `interface ZgTrace { provider: string; requestId: string; chatId: string | null; model: string; totalCost: string | null; verified: boolean | null; transport: "router" | "broker" }`
  - `interface InferResult<T> { data: T; trace: ZgTrace; invariantsChecked: string[] }`
  - `interface ComputeTransport { complete(messages: ChatMessage[]): Promise<{ content: string; trace: ZgTrace }> }`
  - `interface ChatMessage { role: "system" | "user" | "assistant"; content: string }`
  - `createRouterTransport(cfg, transport): ComputeTransport`
  - `interface ComputeClient { infer<T>(task: TaskName, context: unknown, ctx: InvariantContext): Promise<InferResult<T>> }`
  - `createComputeClient(cfg, transport, computeTransport?): ComputeClient`
  - `extractJson(raw: string): string`

**Budget: 3 live router calls when recording.**

- [ ] **Step 1: Write the failing tests**

`zerog/test/compute.test.ts`:

```ts
import { describe, expect, it, vi } from "vitest";
import { createComputeClient, extractJson } from "../src/compute/client.js";
import { InvariantViolationError, SchemaValidationError } from "../src/errors.js";
import { createTransport } from "../src/transport.js";
import type { ZgConfig } from "../src/config.js";
import type { GuardState } from "../src/chain/sepolia.js";
import type { ComputeTransport, ZgTrace } from "../src/compute/client.js";

const cfg: ZgConfig = {
  privateKey: ("0x" + "a".repeat(64)) as `0x${string}`,
  routerApiKey: "sk-x", routerBaseUrl: "https://r.example/v1", routerModel: "qwen2.5-omni",
  zgEvmRpc: "https://e.example", zgIndexer: "https://i.example", sepoliaRpc: "https://s.example",
  chainId: 16602, mode: "live", cassetteDir: "/tmp/zg-unused",
};

const state: GuardState = {
  maker: "0x3ae7F2767111D8700F82122A373792B99d605749",
  token: "0x9d398648BeCF671Dd84840408c8Ee5d8334F9caE",
  blockNumber: 1n, walletBalance: 10n, strikeBalance: 40_000n,
  reserved: 6n, headroom: 4n, shipped: 6n,
};

const trace: ZgTrace = {
  provider: "0xa48f01287233509FD694a22Bf840225062E67836", requestId: "req-1",
  chatId: "chat-1", model: "qwen2.5-omni", totalCost: "35672000000000",
  verified: null, transport: "router",
};

function stubTransport(replies: string[]): ComputeTransport {
  const queue = [...replies];
  return { complete: vi.fn(async () => ({ content: queue.shift() ?? "", trace })) };
}

const GOOD = JSON.stringify({ verdict: "TIGHT", maxSafeAmmPull: "4", distanceToRevert: "0.6", reasoning: "ok" });

describe("extractJson", () => {
  it("passes through a bare object", () => {
    expect(JSON.parse(extractJson('{"a":1}'))).toEqual({ a: 1 });
  });
  it("strips ```json fences", () => {
    expect(JSON.parse(extractJson('```json\n{"a":1}\n```'))).toEqual({ a: 1 });
  });
  it("recovers an object embedded in prose", () => {
    expect(JSON.parse(extractJson('Sure!\n{"a":1}\nHope that helps'))).toEqual({ a: 1 });
  });
});

describe("infer", () => {
  it("returns validated, typed data with its trace", async () => {
    const client = createComputeClient(cfg, createTransport(cfg, async () => ({ status: 200, headers: {}, body: {} })), stubTransport([GOOD]));
    const res = await client.infer("risk-manager", { headroom: "4" }, { state });
    expect((res.data as { verdict: string }).verdict).toBe("TIGHT");
    expect(res.trace.provider).toMatch(/^0x/);
    expect(res.invariantsChecked).toContain("maxSafeAmmPull<=headroom");
  });

  it("repairs one malformed response and then succeeds", async () => {
    const ct = stubTransport(["not json at all", GOOD]);
    const client = createComputeClient(cfg, createTransport(cfg, async () => ({ status: 200, headers: {}, body: {} })), ct);
    const res = await client.infer("risk-manager", { headroom: "4" }, { state });
    expect((res.data as { verdict: string }).verdict).toBe("TIGHT");
    expect(ct.complete).toHaveBeenCalledTimes(2);
  });

  it("gives up with SchemaValidationError after the single repair retry", async () => {
    const ct = stubTransport(["garbage", "still garbage"]);
    const client = createComputeClient(cfg, createTransport(cfg, async () => ({ status: 200, headers: {}, body: {} })), ct);
    await expect(client.infer("risk-manager", {}, { state })).rejects.toBeInstanceOf(SchemaValidationError);
    expect(ct.complete).toHaveBeenCalledTimes(2);   // exactly one retry, never a loop
  });

  it("preserves the raw text on the error for the audit record", async () => {
    const client = createComputeClient(cfg, createTransport(cfg, async () => ({ status: 200, headers: {}, body: {} })), stubTransport(["xx", "yy"]));
    await expect(client.infer("risk-manager", {}, { state })).rejects.toMatchObject({ raw: expect.stringContaining("yy") });
  });

  it("rejects schema-valid but on-chain-impossible advice", async () => {
    const overPull = JSON.stringify({ verdict: "SAFE", maxSafeAmmPull: "999", distanceToRevert: "0.1", reasoning: "wrong" });
    const client = createComputeClient(cfg, createTransport(cfg, async () => ({ status: 200, headers: {}, body: {} })), stubTransport([overPull, overPull]));
    await expect(client.infer("risk-manager", {}, { state })).rejects.toBeInstanceOf(InvariantViolationError);
  });
});
```

- [ ] **Step 2: Run and confirm failure**

```bash
cd zerog && npm test -- compute
```

Expected: FAIL — module not found.

- [ ] **Step 3: Implement `zerog/src/compute/transports/router.ts`**

```ts
import type { ZgConfig } from "../../config.js";
import type { Transport } from "../../transport.js";
import { ZgError } from "../../errors.js";
import type { ChatMessage, ComputeTransport, ZgTrace } from "../client.js";

export function createRouterTransport(cfg: ZgConfig, transport: Transport): ComputeTransport {
  return {
    async complete(messages) {
      const res = await transport.http({
        method: "POST",
        url: `${cfg.routerBaseUrl}/chat/completions`,
        headers: {
          Authorization: `Bearer ${cfg.routerApiKey}`,
          "Content-Type": "application/json",
        },
        body: {
          model: cfg.routerModel,
          messages,
          // Deterministic so a live re-record reproduces the same cassette.
          temperature: 0,
          seed: 42,
          max_tokens: 800,
        },
      });

      if (res.status !== 200) {
        throw new ZgError(
          `0G Router returned ${res.status}: ${JSON.stringify(res.body).slice(0, 300)}`,
          "ROUTER_HTTP",
        );
      }

      const body = res.body as {
        id?: string;
        choices?: { message?: { content?: string } }[];
        x_0g_trace?: { provider?: string; request_id?: string; billing?: { total_cost?: string } };
      };

      const content = body.choices?.[0]?.message?.content;
      if (typeof content !== "string") {
        throw new ZgError(`0G Router response had no message content`, "ROUTER_SHAPE");
      }

      const t = body.x_0g_trace;
      const trace: ZgTrace = {
        provider: t?.provider ?? res.headers["x-provider"] ?? "unknown",
        requestId: t?.request_id ?? res.headers["x-request-id"] ?? "unknown",
        chatId: res.headers["zg-res-key"] ?? body.id ?? null,
        model: cfg.routerModel,
        totalCost: t?.billing?.total_cost ?? null,
        verified: null,          // Router path: filled in by the broker transport only.
        transport: "router",
      };
      return { content, trace };
    },
  };
}
```

- [ ] **Step 4: Implement `zerog/src/compute/client.ts`**

```ts
import type { ZgConfig } from "../config.js";
import type { Transport } from "../transport.js";
import { SchemaValidationError } from "../errors.js";
import { type InvariantContext, checkInvariants } from "./invariants.js";
import { type TaskName, taskDefinitions } from "./schemas.js";
import { createRouterTransport } from "./transports/router.js";

export interface ChatMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

export interface ZgTrace {
  provider: string;
  requestId: string;
  chatId: string | null;
  model: string;
  totalCost: string | null;
  /** null = not attempted (router path); true/false = broker verification result. */
  verified: boolean | null;
  transport: "router" | "broker";
}

export interface ComputeTransport {
  complete(messages: ChatMessage[]): Promise<{ content: string; trace: ZgTrace }>;
}

export interface InferResult<T> {
  data: T;
  trace: ZgTrace;
  invariantsChecked: string[];
}

export interface ComputeClient {
  infer<T>(task: TaskName, context: unknown, ctx: InvariantContext): Promise<InferResult<T>>;
}

/**
 * Models wrap JSON in fences or prose no matter how firmly they are told not to.
 * Recover the outermost object rather than failing on formatting.
 */
export function extractJson(raw: string): string {
  const trimmed = raw.trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)\s*```/);
  const candidate = fenced?.[1]?.trim() ?? trimmed;
  if (candidate.startsWith("{")) return candidate;
  const start = candidate.indexOf("{");
  const end = candidate.lastIndexOf("}");
  if (start !== -1 && end > start) return candidate.slice(start, end + 1);
  return candidate;
}

export function createComputeClient(
  cfg: ZgConfig,
  transport: Transport,
  computeTransport: ComputeTransport = createRouterTransport(cfg, transport),
): ComputeClient {
  return {
    async infer<T>(task: TaskName, context: unknown, ctx: InvariantContext): Promise<InferResult<T>> {
      const def = taskDefinitions[task];
      const messages: ChatMessage[] = [
        { role: "system", content: def.systemPrompt },
        { role: "user", content: def.userPrompt(context) },
      ];

      let lastRaw = "";
      // Exactly two attempts: the original plus ONE repair. Never an unbounded loop.
      for (let attempt = 0; attempt < 2; attempt += 1) {
        const { content, trace } = await computeTransport.complete(messages);
        lastRaw = content;

        const parsed = def.schema.safeParse(safeJsonParse(extractJson(content)));
        if (parsed.success) {
          const invariantsChecked = checkInvariants(task, parsed.data, ctx);
          return { data: parsed.data as T, trace, invariantsChecked };
        }

        if (attempt === 0) {
          messages.push({ role: "assistant", content });
          messages.push({
            role: "user",
            content:
              `That did not match the required schema: ${parsed.error.message}\n` +
              `Return ONLY the corrected raw JSON object, with no fences and no prose.`,
          });
        }
      }

      throw new SchemaValidationError(
        `Model output for "${task}" failed schema validation after one repair attempt.`,
        lastRaw,
      );
    },
  };
}

function safeJsonParse(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}
```

- [ ] **Step 5: Run and confirm pass**

```bash
cd zerog && npm test -- compute && npm run typecheck
```

Expected: 8 passing, zero network calls.

- [ ] **Step 6: Commit**

```bash
git add zerog/src/compute/client.ts zerog/src/compute/transports/router.ts zerog/test/compute.test.ts
git commit -m "feat(zerog): compute client with bounded repair retry and invariant gate"
```

---

### Task 11: Broker transport and TEE attestation

**Read `docs/superpowers/plans/2026-07-25-0g-attestation-spike-findings.md` before starting.** If the verdict was `ROUTER_VERIFIABLE`, also wire `verifyRouterChat` into the router transport at the end of Step 4. If it was `BROKER_ONLY`, the router transport keeps `verified: null` and this transport is the verified path.

**Files:**
- Create: `zerog/src/compute/transports/broker.ts`
- Create: `zerog/test/broker.test.ts`

**Interfaces:**
- Consumes: `ComputeTransport`, `ZgTrace`, `ChatMessage` (10), `ZgConfig` (1), `Transport` (3)
- Produces:
  - `interface BrokerDeps { listService(): Promise<{ provider: string; model: string }[]>; getServiceMetadata(p: string): Promise<{ endpoint: string; model: string }>; getRequestHeaders(p: string, content: string): Promise<Record<string,string>>; processResponse(p: string, chatId: string): Promise<boolean | null>; ledgerBalance(): Promise<bigint>; }`
  - `createBrokerTransport(cfg, transport, deps?): ComputeTransport`
  - `MIN_LEDGER_WEI`, `MIN_PROVIDER_WEI`

- [ ] **Step 1: Write the failing tests**

`zerog/test/broker.test.ts`:

```ts
import { describe, expect, it, vi } from "vitest";
import { MIN_LEDGER_WEI, createBrokerTransport } from "../src/compute/transports/broker.js";
import { InsufficientFundsError } from "../src/errors.js";
import { createTransport } from "../src/transport.js";
import type { ZgConfig } from "../src/config.js";

const cfg: ZgConfig = {
  privateKey: ("0x" + "a".repeat(64)) as `0x${string}`,
  routerApiKey: "sk-x", routerBaseUrl: "https://r.example/v1", routerModel: "qwen2.5-omni",
  zgEvmRpc: "https://e.example", zgIndexer: "https://i.example", sepoliaRpc: "https://s.example",
  chainId: 16602, mode: "live", cassetteDir: "/tmp/zg-unused",
};
const PROVIDER = "0xa48f01287233509FD694a22Bf840225062E67836";
const http = createTransport(cfg, async () => ({
  status: 200, headers: {},
  body: { id: "chat-9", choices: [{ message: { content: '{"ok":true}' } }] },
}));

function deps(over = {}) {
  return {
    listService: vi.fn(async () => [{ provider: PROVIDER, model: "qwen2.5-omni" }]),
    getServiceMetadata: vi.fn(async () => ({ endpoint: "https://prov.example/v1", model: "qwen2.5-omni" })),
    getRequestHeaders: vi.fn(async () => ({ "X-Phala-Signature-Type": "StandaloneApi" })),
    processResponse: vi.fn(async () => true),
    ledgerBalance: vi.fn(async () => 5n * 10n ** 18n),
    ...over,
  };
}

describe("broker transport", () => {
  it("returns content with verified=true when attestation passes", async () => {
    const res = await createBrokerTransport(cfg, http, deps()).complete([{ role: "user", content: "hi" }]);
    expect(res.content).toBe('{"ok":true}');
    expect(res.trace.verified).toBe(true);
    expect(res.trace.transport).toBe("broker");
    expect(res.trace.provider).toBe(PROVIDER);
  });

  it("records verified=false WITHOUT throwing — hiding the signal is worse", async () => {
    const res = await createBrokerTransport(cfg, http, deps({ processResponse: vi.fn(async () => false) }))
      .complete([{ role: "user", content: "hi" }]);
    expect(res.trace.verified).toBe(false);
    expect(res.content).toBe('{"ok":true}');
  });

  it("records verified=false when attestation throws, and still returns content", async () => {
    const res = await createBrokerTransport(cfg, http,
      deps({ processResponse: vi.fn(async () => { throw new Error("verifier down"); }) }))
      .complete([{ role: "user", content: "hi" }]);
    expect(res.trace.verified).toBe(false);
  });

  it("refuses to run when the ledger is below the 3 0G minimum", async () => {
    await expect(
      createBrokerTransport(cfg, http, deps({ ledgerBalance: vi.fn(async () => 0n) }))
        .complete([{ role: "user", content: "hi" }]),
    ).rejects.toBeInstanceOf(InsufficientFundsError);
  });

  it("documents the SDK minimum as 3 0G", () => {
    expect(MIN_LEDGER_WEI).toBe(3n * 10n ** 18n);
  });
});
```

- [ ] **Step 2: Run and confirm failure**

```bash
cd zerog && npm test -- broker
```

Expected: FAIL — module not found.

- [ ] **Step 3: Implement `zerog/src/compute/transports/broker.ts`**

```ts
import { ethers } from "ethers";
import { createZGComputeNetworkBroker } from "@0gfoundation/0g-compute-ts-sdk";
import type { ZgConfig } from "../../config.js";
import type { Transport } from "../../transport.js";
import { InsufficientFundsError, ZgError } from "../../errors.js";
import type { ChatMessage, ComputeTransport, ZgTrace } from "../client.js";

/** SDK-documented minimums: 3 0G to fund the ledger, 1 0G per provider sub-account. */
export const MIN_LEDGER_WEI = 3n * 10n ** 18n;
export const MIN_PROVIDER_WEI = 1n * 10n ** 18n;

export interface BrokerDeps {
  listService(): Promise<{ provider: string; model: string }[]>;
  getServiceMetadata(provider: string): Promise<{ endpoint: string; model: string }>;
  getRequestHeaders(provider: string, content: string): Promise<Record<string, string>>;
  processResponse(provider: string, chatId: string): Promise<boolean | null>;
  ledgerBalance(): Promise<bigint>;
}

function realDeps(cfg: ZgConfig): BrokerDeps {
  const provider = new ethers.JsonRpcProvider(cfg.zgEvmRpc);
  const wallet = new ethers.Wallet(cfg.privateKey, provider);
  const brokerPromise = createZGComputeNetworkBroker(wallet);

  return {
    async listService() {
      const broker = await brokerPromise;
      return (await broker.inference.listService()) as { provider: string; model: string }[];
    },
    async getServiceMetadata(p) {
      const broker = await brokerPromise;
      return broker.inference.getServiceMetadata(p);
    },
    async getRequestHeaders(p, content) {
      const broker = await brokerPromise;
      return (await broker.inference.getRequestHeaders(p, content)) as unknown as Record<string, string>;
    },
    async processResponse(p, chatId) {
      const broker = await brokerPromise;
      return broker.inference.processResponse(p, chatId);
    },
    async ledgerBalance() {
      return provider.getBalance(wallet.address);
    },
  };
}

export function createBrokerTransport(
  cfg: ZgConfig,
  transport: Transport,
  deps: BrokerDeps = realDeps(cfg),
): ComputeTransport {
  return {
    async complete(messages: ChatMessage[]) {
      const balance = await deps.ledgerBalance();
      if (balance < MIN_LEDGER_WEI) {
        throw new InsufficientFundsError(
          `Broker path needs at least 3 0G in the ledger (have ${ethers.formatEther(balance)} 0G). ` +
            `Fund with broker.ledger.depositFund(3), or use the router transport instead.`,
          balance,
          MIN_LEDGER_WEI,
        );
      }

      const services = await deps.listService();
      const service = services[0];
      if (!service) throw new ZgError("0G Compute reported no available providers", "NO_PROVIDER");

      const { endpoint, model } = await deps.getServiceMetadata(service.provider);
      const content = messages.map((m) => m.content).join("\n");
      const headers = await deps.getRequestHeaders(service.provider, content);

      const res = await transport.http({
        method: "POST",
        url: `${endpoint}/chat/completions`,
        headers: { "Content-Type": "application/json", ...headers },
        body: { model, messages, temperature: 0, seed: 42, max_tokens: 800 },
      });

      const body = res.body as { id?: string; choices?: { message?: { content?: string } }[] };
      const text = body.choices?.[0]?.message?.content;
      if (typeof text !== "string") {
        throw new ZgError("0G provider response had no message content", "PROVIDER_SHAPE");
      }

      const chatId = (res.headers["zg-res-key"] ?? body.id ?? null) as string | null;

      // Verification failure is RECORDED, never thrown: presenting an unverified
      // answer as verified is the harm; refusing to return it only hides it.
      let verified: boolean | null = null;
      if (chatId) {
        try {
          verified = (await deps.processResponse(service.provider, chatId)) ?? false;
        } catch {
          verified = false;
        }
      }

      const trace: ZgTrace = {
        provider: service.provider,
        requestId: (res.headers["x-request-id"] ?? chatId ?? "unknown") as string,
        chatId,
        model,
        totalCost: null,
        verified,
        transport: "broker",
      };
      return { content: text, trace };
    },
  };
}
```

- [ ] **Step 4: Run and confirm pass, then apply the spike verdict**

```bash
cd zerog && npm test -- broker && npm run typecheck
```

Expected: 5 passing.

If the Task 2 findings recorded `ROUTER_VERIFIABLE`, add to `router.ts` a `verifyRouterChat(provider, chatId)` call using the same `deps.processResponse`, and set `trace.verified` from it. If `BROKER_ONLY`, leave `router.ts` unchanged and note in `zerog/README.md` that verified inference requires `ZG_COMPUTE_TRANSPORT=broker`.

- [ ] **Step 5: Commit**

```bash
git add zerog/src/compute/transports/broker.ts zerog/test/broker.test.ts
git commit -m "feat(zerog): broker transport with recorded TEE attestation result"
```

---

### Task 12: End-to-end pipeline, CLI demo, live recording, and README

The acceptance gate. Ties every prior task into one causal chain and produces the committed evidence.

**Files:**
- Create: `zerog/src/pipeline.ts`, `zerog/src/cli.ts`, `zerog/README.md`
- Create: `zerog/test/e2e.test.ts`
- Create: `zerog/cassettes/*.json` (recorded, then committed)

**Interfaces:**
- Consumes: everything from Tasks 1–11
- Produces:
  - `interface AdviceRunResult { advice: unknown; trace: ZgTrace; rootHash: string; txHash: string; state: GuardState }`
  - `runAdvicePipeline(cfg, maker): Promise<AdviceRunResult>`

**Budget: ≤3 live router calls + 1 storage upload.**

- [ ] **Step 1: Write the failing e2e test**

`zerog/test/e2e.test.ts`:

```ts
import { describe, expect, it, vi } from "vitest";
import { runAdvicePipeline } from "../src/pipeline.js";
import { loadConfig } from "../src/config.js";
import type { GuardState } from "../src/chain/sepolia.js";

const MAKER = "0x3ae7F2767111D8700F82122A373792B99d605749" as const;
const cfg = loadConfig({ ZG_PRIVATE_KEY: "0x" + "a".repeat(64), ZG_ROUTER_API_KEY: "sk-x" } as NodeJS.ProcessEnv);

const state: GuardState = {
  maker: MAKER, token: "0x9d398648BeCF671Dd84840408c8Ee5d8334F9caE",
  blockNumber: 1n, walletBalance: 10n, strikeBalance: 40_000n,
  reserved: 6n, headroom: 4n, shipped: 6n,
};

const GOOD = JSON.stringify({ verdict: "TIGHT", maxSafeAmmPull: "4", distanceToRevert: "0.6", reasoning: "ok" });
const trace = {
  provider: "0xa48f01287233509FD694a22Bf840225062E67836", requestId: "req-1", chatId: "chat-1",
  model: "qwen2.5-omni", totalCost: "1", verified: null, transport: "router" as const,
};

describe("advice pipeline", () => {
  it("reads chain state, infers, stores, and returns a fetchable root hash", async () => {
    const stored: Record<string, unknown> = {};
    const result = await runAdvicePipeline(cfg, MAKER, {
      chainReader: { readGuardState: vi.fn(async () => state) },
      computeTransport: { complete: vi.fn(async () => ({ content: GOOD, trace })) },
      storage: {
        put: vi.fn(async (doc: unknown) => {
          stored["0x" + "1".repeat(64)] = doc;
          return { rootHash: "0x" + "1".repeat(64), txHash: "0x" + "2".repeat(64) };
        }),
        get: vi.fn(async (hash: string) => stored[hash]),
      },
    });

    expect(result.rootHash).toMatch(/^0x[0-9a-f]{64}$/);
    expect((result.advice as { verdict: string }).verdict).toBe("TIGHT");
    expect(result.state.headroom).toBe(4n);
  });

  it("stores an AdviceRecord that names every invariant it checked", async () => {
    let captured: { payload: { invariantsChecked: string[] } } | undefined;
    await runAdvicePipeline(cfg, MAKER, {
      chainReader: { readGuardState: vi.fn(async () => state) },
      computeTransport: { complete: vi.fn(async () => ({ content: GOOD, trace })) },
      storage: {
        put: vi.fn(async (doc: never) => { captured = doc; return { rootHash: "0x" + "1".repeat(64), txHash: "0x" + "2".repeat(64) }; }),
        get: vi.fn(async () => undefined),
      },
    });
    expect(captured?.payload.invariantsChecked).toContain("maxSafeAmmPull<=headroom");
  });

  it("never stores anything when the chain read fails", async () => {
    const put = vi.fn();
    await expect(runAdvicePipeline(cfg, MAKER, {
      chainReader: { readGuardState: vi.fn(async () => { throw new Error("rpc down"); }) },
      computeTransport: { complete: vi.fn() },
      storage: { put, get: vi.fn() },
    })).rejects.toThrow();
    expect(put).not.toHaveBeenCalled();
  });
});
```

- [ ] **Step 2: Run and confirm failure**

```bash
cd zerog && npm test -- e2e
```

Expected: FAIL — module not found.

- [ ] **Step 3: Implement `zerog/src/pipeline.ts`**

```ts
import type { ZgConfig } from "./config.js";
import { SEPOLIA_CHAIN_ID } from "./config.js";
import { createTransport } from "./transport.js";
import { type ChainReader, createChainReader, serializeGuardState } from "./chain/sepolia.js";
import type { GuardState } from "./chain/sepolia.js";
import { type StorageClient, createStorageClient } from "./storage/client.js";
import { envelope } from "./documents.js";
import { type ComputeTransport, type ZgTrace, createComputeClient } from "./compute/client.js";

export interface AdviceRunResult {
  advice: unknown;
  trace: ZgTrace;
  invariantsChecked: string[];
  rootHash: string;
  txHash: string;
  state: GuardState;
}

export interface PipelineDeps {
  chainReader?: ChainReader;
  computeTransport?: ComputeTransport;
  storage?: Pick<StorageClient, "put" | "get">;
}

/**
 * The whole point of the package in one function:
 *   Sepolia guard state -> 0G Compute -> 0G Storage -> a fetchable root hash.
 * The chain read comes FIRST and its failure aborts everything: advice computed
 * from unknown state must never be produced, let alone archived.
 */
export async function runAdvicePipeline(
  cfg: ZgConfig,
  maker: `0x${string}`,
  deps: PipelineDeps = {},
): Promise<AdviceRunResult> {
  const transport = createTransport(cfg);
  const chainReader = deps.chainReader ?? createChainReader(cfg);
  const storage = deps.storage ?? createStorageClient(cfg, transport);
  const compute = createComputeClient(cfg, transport, deps.computeTransport);

  const state = await chainReader.readGuardState(maker);

  const { data, trace, invariantsChecked } = await compute.infer(
    "risk-manager",
    serializeGuardState(state),
    { state },
  );

  const record = envelope("AdviceRecord", SEPOLIA_CHAIN_ID, maker, {
    task: "risk-manager" as const,
    model: trace.model,
    input: serializeGuardState(state),
    output: data,
    trace: {
      provider: trace.provider,
      requestId: trace.requestId,
      chatId: trace.chatId,
      totalCost: trace.totalCost,
      verified: trace.verified,
      transport: trace.transport,
    },
    invariantsChecked,
  });

  const { rootHash, txHash } = await storage.put(record);
  return { advice: data, trace, invariantsChecked, rootHash, txHash, state };
}
```

- [ ] **Step 4: Implement `zerog/src/cli.ts`**

```ts
import { ENDPOINTS, loadConfig } from "./config.js";
import { runAdvicePipeline } from "./pipeline.js";

const MAKER = (process.argv[2] ?? "0x3ae7F2767111D8700F82122A373792B99d605749") as `0x${string}`;

async function main() {
  const cfg = loadConfig();
  console.log(`mode        : ${cfg.mode}${cfg.mode === "replay" ? "  (set ZG_LIVE=1 to hit the network)" : ""}`);
  console.log(`maker       : ${MAKER}\n`);

  const r = await runAdvicePipeline(cfg, MAKER);

  console.log("--- Sepolia guard state ---");
  console.log(`block       : ${r.state.blockNumber}`);
  console.log(`balance     : ${r.state.walletBalance}`);
  console.log(`reserved    : ${r.state.reserved}`);
  console.log(`headroom    : ${r.state.headroom}\n`);

  console.log("--- 0G Compute ---");
  console.log(`provider    : ${r.trace.provider}`);
  console.log(`model       : ${r.trace.model}`);
  console.log(`verified    : ${r.trace.verified === null ? "not attempted (router)" : r.trace.verified}`);
  console.log(`cost        : ${r.trace.totalCost ?? "n/a"} (wei of 0G)`);
  console.log(`advice      : ${JSON.stringify(r.advice, null, 2)}`);
  console.log(`invariants  : ${r.invariantsChecked.join(", ")}\n`);

  console.log("--- 0G Storage ---");
  console.log(`rootHash    : ${r.rootHash}`);
  console.log(`txHash      : ${r.txHash}`);
  console.log(`storage     : ${ENDPOINTS.zgStorageExplorer}/tx/${r.txHash}`);
  console.log(`chain       : ${ENDPOINTS.zgChainExplorer}/tx/${r.txHash}`);
}

main().catch((e) => {
  console.error(`\n${e.name}: ${e.message}`);
  process.exit(1);
});
```

- [ ] **Step 5: Run the replay suite and confirm everything passes offline**

```bash
cd zerog && npm test && npm run typecheck
```

Expected: every suite green, **zero network calls to 0G**.

- [ ] **Step 6: Record live cassettes and produce the real evidence**

```bash
cd zerog
# Fill .env with ZG_PRIVATE_KEY and ZG_ROUTER_API_KEY first.
ZG_LIVE=1 npm run demo 2>&1 | tee /tmp/zg-demo.txt
```

Expected: real provider address, real root hash, real tx hash, working explorer links. **Record the actual root hash printed here** — it is needed in Step 7.

- [ ] **Step 7: Add the round-trip acceptance test using the real root hash**

Add these to the **top-level imports** of `zerog/test/e2e.test.ts` (do not use
inline dynamic `await import()` — repeating that preamble in each test is
duplication a reviewer will rightly flag):

```ts
import { createStorageClient } from "../src/storage/client.js";
import { createTransport } from "../src/transport.js";
```

Then append, substituting the root hash printed by Step 6:

```ts
/**
 * Recorded evidence, not a magic number: this is the real root hash returned by
 * a live 0G Storage upload during Task 12 Step 6. It is hardcoded on purpose —
 * the test's whole job is to prove THIS specific committed hash is retrievable
 * from the network in a fresh process. Regenerate only by re-running the demo
 * live and pasting the new hash.
 */
const RECORDED_ROOT_HASH = "<paste the rootHash printed by Step 6>";

describe("acceptance: the data really is in 0G Storage", () => {
  it("fetches the committed root hash back in a fresh client and validates it", async () => {
    const client = createStorageClient(cfg, createTransport(cfg));
    const doc = await client.get(RECORDED_ROOT_HASH, "AdviceRecord");
    expect(doc.kind).toBe("AdviceRecord");
    expect((doc.payload as { trace: { provider: string } }).trace.provider).toMatch(/^0x[0-9a-fA-F]{40}$/);
  }, 120_000);
});
```

- [ ] **Step 8: Verify the full gate, including the anti-fake guard**

```bash
cd zerog
npm test                 # replay: all green, includes the round-trip via cassette
npm run typecheck        # clean
# Cassettes must now be non-empty — this is the point at which that is true,
# which is why Task 4's meta-test deliberately does not assert it.
test "$(ls cassettes/*.json 2>/dev/null | wc -l)" -gt 0 && echo "cassettes present" || echo "NO CASSETTES — STOP"
grep -rl "sk-" cassettes/ && echo "SECRET LEAK — STOP" || echo "no secrets in cassettes"
```

All four must pass. If `grep` finds anything, delete the cassettes, fix `redact`, and re-record.

- [ ] **Step 8b: Exercise the other two document kinds end-to-end**

`AdviceRecord` is covered by the pipeline. `StrategyManifest` and
`HeadroomSeries` have schemas and unit tests but are not yet round-tripped
through real 0G Storage, so add a test that does. This closes the spec's
"three storage document kinds" deliverable.

Add to the **top-level imports** of `zerog/test/e2e.test.ts` (alongside the two
added in Step 7 — all imports stay hoisted at the top of the file):

```ts
import { DEMO_STRATEGY, envelope } from "../src/documents.js";
import { createChainReader } from "../src/chain/sepolia.js";
```

Then append:

```ts
describe("all three document kinds round-trip through 0G Storage", () => {
  it("stores and re-reads a StrategyManifest", async () => {
    const client = createStorageClient(cfg, createTransport(cfg));

    const doc = envelope("StrategyManifest", 11155111, MAKER, DEMO_STRATEGY);
    const { rootHash } = await client.put(doc);
    const back = await client.get(rootHash, "StrategyManifest");
    expect(back.kind).toBe("StrategyManifest");
    expect((back.payload as { strategyHash: string }).strategyHash).toBe(DEMO_STRATEGY.strategyHash);
  }, 180_000);

  it("stores and re-reads a HeadroomSeries built from real chain state", async () => {
    const client = createStorageClient(cfg, createTransport(cfg));

    const s = await createChainReader(cfg).readGuardState(MAKER);
    const doc = envelope("HeadroomSeries", 11155111, MAKER, {
      snapshots: [{
        timestamp: new Date().toISOString(),
        blockNumber: s.blockNumber.toString(),
        reserved: s.reserved.toString(),
        headroom: s.headroom.toString(),
        shipped: s.shipped.toString(),
        blocked: s.headroom === 0n,
      }],
    });
    const { rootHash } = await client.put(doc);
    const back = await client.get(rootHash, "HeadroomSeries");
    expect((back.payload as { snapshots: unknown[] }).snapshots).toHaveLength(1);
  }, 180_000);
});
```

Add the fixture to `zerog/src/documents.ts`. The values mirror `demoStrategy()`
in `web/lib/contracts.ts` so the manifest describes a strategy the studio can
actually ship:

```ts
import { ADDRESSES } from "./config.js";

/** Mirrors web/lib/contracts.ts demoStrategy(): 1 sWETH notional, 2000 sUSDC
 *  strike, 50 sUSDC premium, expiry 2030-01-01. Base units, so 18dp / 6dp. */
export const DEMO_STRATEGY: StrategyManifest = {
  strategyHash: `0x${"0".repeat(64)}`,   // replaced by the real hash at integration time
  salt: `0x${"0".repeat(64)}`,
  maker: "0x3ae7F2767111D8700F82122A373792B99d605749",
  collateral: { address: ADDRESSES.collateral, symbol: "sWETH", decimals: 18 },
  strikeAsset: { address: ADDRESSES.strike, symbol: "sUSDC", decimals: 6 },
  notional: "1000000000000000000",
  strike: "2000000000",
  premium: "50000000",
  expiry: 1893456000,
  apps: {
    aqua: ADDRESSES.aqua,
    solvencyGuard: ADDRESSES.solvencyGuard,
    coveredCall: ADDRESSES.coveredCall,
    tokenizedCall: ADDRESSES.tokenizedCall,
  },
};
```

Record these live (2 more storage uploads), then confirm replay still passes:

```bash
cd zerog && ZG_LIVE=1 npm test -- e2e && npm test
```

- [ ] **Step 9: Write `zerog/README.md`**

Include: what the package does; the two-chain split (Sepolia read-only, Galileo for 0G); setup (`npm install`, `.env` from `.env.example`, faucet link); `npm test` (replay, offline, zero quota) vs `ZG_LIVE=1 npm test` (records, ~9 calls); **the 50/day, 10/min budget stated prominently**; the spike verdict from Task 2 and which transport gives verified inference; the invariant table from the spec; and the demo output with real explorer links from Step 6.

- [ ] **Step 10: Commit**

```bash
cd /Users/thirumurugansivalingam/Desktop/ethglobal/aqua-ryukendo
git add zerog/src/pipeline.ts zerog/src/cli.ts zerog/README.md zerog/test/e2e.test.ts zerog/cassettes
git status --short zerog/   # confirm no .env and no node_modules
git commit -m "feat(zerog): end-to-end advice pipeline, CLI demo, and recorded 0G evidence"
```

---

## Done criteria

- [ ] `cd zerog && npm test` — all suites green in replay mode, zero 0G network calls
- [ ] `cd zerog && npm run typecheck` — clean
- [ ] `ZG_LIVE=1 npm run demo` — prints a real root hash and working explorer links
- [ ] All three document kinds (`StrategyManifest`, `AdviceRecord`, `HeadroomSeries`) have round-tripped through real 0G Storage
- [ ] `cassettes/` holds real recordings; the provenance meta-test rejects fakes (**proved by deliberately planting one in Task 4 Step 3**)
- [ ] The loud-skip guard refuses a credential-less live run (**proved in Task 1 Step 6b**)
- [ ] No secret appears in any committed file
- [ ] The Task 2 spike verdict is recorded, and Task 11 reflects it
- [ ] `web/` and `src/*.sol` are **unmodified** — this package is standalone

**Two of these are proved by deliberately breaking things**, not by assertion:
Task 4 Step 3 plants a fake cassette and requires the suite to go red, and Task 1
Step 6b runs a live request with the key removed and requires a hard failure. A
guard that has never been seen to fire is not a guard.
