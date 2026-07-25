# 0G Storage + 0G Compute Integration (Sub-project E)

**Date:** 2026-07-25
**Status:** Approved for planning
**Branch:** `feat/0g-integration` (created at implementation time)

## Summary

Build a **standalone, independently testable `zerog/` package** that connects the
Aqua shared-collateral studio to the 0G network: real guard state read from
Sepolia becomes the context for **0G Compute** inference, and the model's answer
plus its attestation trace is archived to **0G Storage** as a fetchable root
hash. The package ships with a CLI demo runner and a strict test suite. It does
**not** touch the web UI or the Solidity contracts; integration into `web/` is a
follow-on once this is proven.

This is sub-project E, anticipated by the web-UI spec
(`2026-07-25-web-ui-design.md`), which reserved a panel slot for it and stated
that D "does not depend on it."

## Verified facts (checked 2026-07-25, not assumed)

**0G Chain — Galileo testnet**

| Item | Value |
|---|---|
| Chain ID | `16602` |
| EVM RPC | `https://evmrpc-testnet.0g.ai` |
| Chain explorer | `https://chainscan-galileo.0g.ai` |
| Storage explorer | `https://storagescan-galileo.0g.ai` |
| Faucet | `https://faucet.0g.ai` (0.1 0G per wallet per day) |
| Token | `0G` |
| Storage Flow contract | `0x22E03a6A89B950F1c82ec5e74F8eCa321a105296` |
| Storage indexer (turbo) | `https://indexer-storage-testnet-turbo.0g.ai` |

**Packages** — confirmed to resolve on npm:

- `@0gfoundation/0g-storage-ts-sdk` **v1.2.10** (needs `ethers` as a peer dep)
- `@0gfoundation/0g-compute-ts-sdk` **v0.9.0**
- The older `@0glabs/0g-ts-sdk` and `@0glabs/0g-serving-broker` names **do not
  resolve** and must not be used.

**Sepolia deployment, re-verified 2026-07-25.** All nine addresses in
`web/config/networks.ts` return non-zero bytecode on Sepolia (aqua 5619, guard
2968, coveredCall 4396, guardedXyc 3615, tokenizedCall 7994, swapRouter 19318,
uiTaker 1711, sWETH/sUSDC 2051 each), and live `headroom()` / `totalReserved()`
calls against the guard succeed. The read layer can target these directly.

**Credentials in hand** — wallet `0x3ae7F2767111D8700F82122A373792B99d605749`
holds **12.76 0G** on Galileo (clears the broker's 3 0G ledger minimum), and a
testnet Router API key is live (HTTP 200).

**Router, live-tested.** `POST https://router-api-testnet.integratenetwork.work/v1/chat/completions`
returns an OpenAI-shaped response plus:

- header `Zg-Res-Key` — the chat ID used for attestation verification
- header `X-Provider` and body `x_0g_trace.provider` — the serving provider address
- body `x_0g_trace.billing` — real per-call cost in 0G

**Testnet model catalogue** is two models: `qwen2.5-omni` (text chatbot, 32k
context, `verifiability: TeeTLS`, `tee_type: TDX`, supports `temperature`/`seed`)
and `qwen-image-edit` (image editing). Only `qwen2.5-omni` is relevant here.

**The binding constraint is rate, not cost.** Observed limits are
`X-Ratelimit-Limit-Day: 50` and `X-Ratelimit-Limit-Requests: 10` per minute,
while a 21-token call cost `0.0000356 0G`. Budget is effectively unlimited; **50
calls/day is the ceiling the whole design must respect.**

## Scope decision

**No new Solidity, no bridging.** 0G Storage and Compute live on Galileo (16602);
Aqua lives on Sepolia (11155111). Those stay separate chains: **Sepolia is
read-only truth, 0G is a sidecar.** The user never signs on two chains for the
Aqua flow, and the owner-less `SolvencyGuard` design is untouched.

The thirteen candidate integration points collapse into **two engines plus typed
content**. The first cut builds both engines completely, with three compute tasks
and three storage document kinds. The remaining use-cases (exercise assistant,
premium fairness, NL command bar; option metadata, demo replay, address registry)
become a prompt file and a schema each once the engines exist.

## Architecture

```
zerog/                          standalone, no Next.js
  package.json                  own deps (ethers + both 0G SDKs + viem), own scripts
  tsconfig.json                 own strict TS config
  vitest.config.ts
  .gitignore                    node_modules (root .gitignore does not cover it)
  src/
    config.ts                   Galileo endpoints, env loading, validation
    transport.ts                the record/replay seam ALL network calls cross —
                                wraps both raw HTTP (Router) and the 0G SDK calls
                                (storage upload/download, broker), so no module
                                reaches the network except through it
    storage/
      client.ts                 put(doc) -> rootHash ; get(rootHash, kind) -> doc
      documents.ts              StrategyManifest, AdviceRecord, HeadroomSeries
    compute/
      client.ts                 infer(task, context, schema) -> { data, trace }
      attestation.ts            Zg-Res-Key -> verification result
      transports/router.ts      default: API key, OpenAI-shaped
      transports/broker.ts      opt-in: direct provider, processResponse()
      schemas/                  risk-manager, strategy-advisor, revert-explainer
    chain/
      sepolia.ts                READ-ONLY viem reads of the deployed contracts
  test/                         vitest, cassette-backed
  cassettes/                    committed real responses = test data + evidence
  cli.ts                        `npm run demo`
```

**Stack boundary.** The 0G SDKs are `ethers`-based; `web/` is `viem`/`wagmi` with
no ethers. Keeping this package server-side keeps ethers out of the browser
bundle and avoids two web3 stacks in one page — consistent with the existing
`web/app/api/faucet/route.ts` precedent. `chain/sepolia.ts` uses **viem**, so the
read helpers in `web/lib/contracts.ts` can be reused verbatim at integration time.

**Data flow, one causal line:** `chain/sepolia.ts` reads real guard state →
that JSON is the context for `compute/client.ts` → the structured answer plus its
attestation trace is written by `storage/client.ts` → the returned root hash is
independently fetchable. One command exercises Sepolia, 0G Compute, and 0G
Storage in a single chain of causality.

## Storage client

```ts
put<T>(doc: ZgDocument<T>): Promise<{ rootHash: string; txHash: string }>
get<T>(rootHash: string, kind: DocKind): Promise<ZgDocument<T>>
```

Every payload is wrapped in a versioned, self-describing envelope so a root hash
is interpretable by anyone who fetches it later:

```ts
{ kind, schemaVersion, createdAt, chainId, maker, payload }
```

Canonicalized JSON → `MemData` → `merkleTree()` → `indexer.upload()`. `get`
re-validates `kind` and `schemaVersion` and **rejects mismatches** rather than
returning a wrongly-typed object.

Document kinds:

- **`StrategyManifest`** — strategy struct, salt, computed `strategyHash`, token
  addresses/decimals, app addresses. Unblocks arbitrary user strategies instead
  of the hardcoded `aqua-studio-demo-v2` fixture in `web/lib/contracts.ts`.
- **`AdviceRecord`** — exact model input, structured output, `x_0g_trace`
  (provider, cost, request id), `Zg-Res-Key`, and the verification result.
- **`HeadroomSeries`** — snapshots of `{ timestamp, blockNumber, reserved,
  headroom, shipped }`, including the block where a pull was blocked.

Each `put` is a **real transaction on Galileo** costing gas, and freshly uploaded
data is not instantly retrievable — `get` therefore does bounded backoff.

## Compute client

```ts
infer<S>(task: TaskName, context: unknown, schema: S): Promise<{ data: S, trace: ZgTrace }>
```

The model is instructed to emit JSON; the result is parsed and validated against
the schema. A validation failure triggers **exactly one** repair retry before
erroring. Callers receive typed data or an exception, never a raw string.

Tasks:

- **`risk-manager`** — in: guard state, AMM reserves, expiry. Out:
  `{ verdict: "SAFE"|"TIGHT"|"AT_RISK"|"BLOCKED", maxSafeAmmPull,
  distanceToRevert, reasoning }`.
- **`strategy-advisor`** — in: wallet balances, spot, headroom. Out:
  `{ notional, strike, premium, expiryDays, rationale }`, shaped to prefill
  `ShipPanel` / `SellCallPanel`.
- **`revert-explainer`** — in: raw revert data, attempted action, guard state.
  Out: `{ title, plainEnglish, remedy }` where
  `remedy: { kind: "AMM_BUY_BACK"|"REDUCE_PULL"|"ADD_COLLATERAL"|
  "RELEASE_RESERVATION"|"WAIT_FOR_EXPIRY"|"NONE", amount? }`. Extends the
  hand-written handling in `web/components/panels/errors.ts`.

**Every actionable field is a typed enum, never free text.** Prose fields
(`reasoning`, `plainEnglish`, `rationale`) exist for humans and are never
asserted on. Enums and numbers carry all testable meaning — this is what makes
the invariant assertions below possible without string matching.

### Unresolved: does attestation verification work through the Router?

`broker.inference.processResponse()` is a **broker-SDK** method tied to a direct
per-provider account. **It has not been verified that it accepts a chat ID issued
by the Router gateway.** This is deliberately not designed around a guess. The
compute client therefore has **two interchangeable transports behind one
interface**:

- **`router`** (default) — API key, OpenAI-shaped, already proven working.
- **`broker`** (opt-in) — `createZGComputeNetworkBroker`, direct to provider,
  unambiguously supports `processResponse()`. Funded by the wallet's 12.76 0G
  against the 3 0G ledger minimum and 1 0G per-provider transfer.

The plan carries an explicit **spike task** to test `processResponse` against a
router-issued chat ID and record the real result. If it works, `router` gets
verification for free; if not, `broker` is the verified path used for the demo
and `router` remains the cheap path. The answer comes from running it.

## Error handling

Every failure is a **typed error with no silent fallback**:

- **429 rate limit** — `RateLimitError` carrying the reset time from
  `X-Ratelimit-Reset-Day`. No auto-retry into the wall.
- **Invalid JSON from the model** — one repair retry, then
  `SchemaValidationError` carrying the raw text so it still reaches the audit record.
- **Insufficient 0G for upload** — balance checked before submitting;
  `InsufficientFundsError` reports the actual balance instead of an opaque tx failure.
- **Indexer read-after-write miss** — bounded backoff on `get`.
- **Sepolia RPC failure** — typed, and **the compute call does not proceed on
  partial or stale chain state**. Advice computed from half-read guard values is
  confidently wrong, which is worse than an error.
- **Attestation returns `false`** — deliberately does **not** throw. Records
  `verified: false` on the `AdviceRecord` and returns normally. Presenting an
  unverified answer as verified is the real harm; refusing to return it only
  hides the signal.

Cross-cutting rule: **the model is never in the signing path.** Compute output is
advisory data that prefills forms; a human signs.

## Testing

**TDD, enforced.** Every unit is written test-first — RED (failing for the right
reason), GREEN, REFACTOR. No implementation lands before a failing test exists
for it. The `superpowers:test-driven-development` skill is invoked at
implementation time.

**Only the network transport is mocked, never our own logic.** The cassette seam
sits at exactly one place: the HTTP/SDK boundary. Schema validation, envelope
canonicalization, error mapping, and invariant checks run against real code
paths. Mocking anything we wrote means the boundary is wrong.

**Cassettes must be real or the build fails.** A hand-written cassette is a lie
that passes tests. Every cassette carries provenance (`recordedAt`, real
`x_0g_trace`, real provider address, real tx hash), and a **meta-test walks
`cassettes/` and fails any file lacking genuine trace fields.**

**Never assert on model prose.** Assertions are limited to:

1. **Schema conformance** — parses and validates, every field present and typed.
2. **Contract-derived invariants against on-chain truth** (below).
3. **Determinism** — `temperature: 0` and a fixed `seed` (both advertised by
   `qwen2.5-omni`) so live re-records are reproducible.

Zero tests grep for words in reasoning strings.

### The invariant set, each traceable to a line of the guard

These are not heuristics. Each is a bound the contract itself enforces, so a
model output violating one is provably wrong and **fails the suite**:

| Invariant | Source |
|---|---|
| `maxSafeAmmPull <= headroom(maker, token)` | `headroom()` is `balance − reserved` (`SolvencyGuard.sol:41`) and `assertSolvent()` requires `balance >= reserved` post-callback (`:88`). A pull of X survives iff `X <= balance − reserved`. An equality bound, not a guess. |
| advised `notional <= rawBalances(maker, app, hash, token)` and `<= balanceOf(maker)` | `reserve()` requires `amount <= shipped` (`:55`) |
| if `reservationOf(maker, token, app, hash) > 0`, advisor must **not** recommend selling that same call again | `reserve()` reverts `ReservationExists` (`:50`) |
| `totalReserved >= reservationOf(...)` for any single app/strategy | `_totalReserved` accumulates per-reservation (`:58`) |
| after any advised action, `balanceOf >= totalReserved` still holds | `assertSolvent()` (`:88`) |
| `expiryDays > 0`, expiry strictly in the future, `strike > 0`, `premium > 0` | strategy validity |
| given a blocked-pull context, `remedy.kind ∈ {AMM_BUY_BACK, REDUCE_PULL, ADD_COLLATERAL}` and **never `NONE`** | the guard's asymmetry: a reservation blocks pulling collateral out but leaves buying it back open, so the leg can earn its way back into headroom. Advice that the position is dead is wrong. |
| `headroom == 0` must never yield `verdict: "SAFE"` | definitional |

The last two are the sharp ones: they test whether the model actually understood
the mechanic that makes this project novel, using enum equality rather than
prose inspection.

**Four layers:**

1. **Unit, no network** — the bulk of the suite, instant.
2. **Cassette integration** — full chain-read → infer → store → fetch-back flow
   replayed from committed JSON. This is the default `npm test`: zero quota,
   offline, deterministic.
3. **Live, opt-in** — `ZG_LIVE=1 npm test` hits real 0G, asserts against real
   responses, and re-records cassettes. Budgeted at ~6–9 router calls per run,
   comfortably inside the 50/day ceiling.
4. **Chain reads** — against the deployed Sepolia addresses in
   `web/config/networks.ts`. Read-only, free, no key needed; always live.

**Error paths are first-class.** Explicit tests for 429 with reset header, 5xx,
malformed JSON → repair → still malformed → typed error, insufficient balance,
indexer miss then success, Sepolia RPC failure mid-read, tampered document
rejected, wrong `kind` rejected, wrong `schemaVersion` rejected, and
`verified: false` recorded rather than thrown. Roughly half the suite is failure
behaviour.

**Skips must be loud.** If `ZG_LIVE=1` is set and credentials are missing, the
suite **fails** — it never quietly falls back to replay and reports green. The
default replay run prints how many tests are in replay mode, so "all green"
cannot silently mean "nothing touched 0G."

**Secrets are redacted before anything is written to `cassettes/`.** The API key
and private key must never reach disk in a recorded fixture.

**Acceptance gate:** a live run's root hash is committed, and a separate test in a
fresh process with no local cache fetches it back from the indexer and validates
the full envelope. If 0G Storage did not really store it, that test goes red.
Completion additionally requires `tsc --noEmit` clean, lint clean, full suite
green in replay, and a green live run with recorded evidence — shown as actual
output, not asserted.

## Security

The private key and Router API key live in `.env` (already covered by
`.gitignore`) and are never committed. The key supplied during design was shared
in plaintext in a chat transcript and must be treated as **testnet-only and
disposable**; it must never hold mainnet value. `config.ts` validates that
required env vars are present and fails fast with a clear message when they are
not.

## Deliverables

`zerog/` package (config, transport seam, storage client, compute client with
both transports, attestation, three schemas, three document kinds, read-only
Sepolia reads), a `vitest` suite across the four layers, committed cassettes with
provenance, `npm run demo` CLI printing live chainscan/storagescan links, a
`zerog/README.md` with setup and run instructions, and `.env.example` entries.

## Scope / YAGNI

- No web UI changes — integration into `web/` is a separate follow-on.
- No Solidity changes, no on-chain anchoring of root hashes, no bridging.
- No mainnet — Galileo testnet only.
- No fine-tuning, no image models, no 0G DA.
- The other six use-cases are deferred; the engines are built so each is a prompt
  file and a schema.

## Relationship to D (web UI)

D shipped a working dapp with no AI and reserved a right-hand panel slot. E
plugs in there later as an AI panel plus a backend route under
`web/app/api/0g/*`, mirroring the existing faucet/time-warp route pattern. D does
not depend on E, and this spec does not modify D.
