// SERVER ONLY. The protocol's mechanical rules, expressed as code rather than
// as hope. Everything here exists so the agent cannot propose an action the
// chain would reject: the position is DERIVED from state, never assumed.

import { createPublicClient, http, type Address, type Hex } from "viem";
import { sepolia } from "viem/chains";
import { NETWORKS } from "@/config/networks";
import { coveredCallAppAbi, erc20Abi, iAquaAbi, solvencyGuardAbi, tokenizedCoveredCallAppAbi } from "@/lib/abis";

const net = NETWORKS.sepolia;

/** Where a covered-call position currently sits in its strict lifecycle.
 *  Flow A: ship -> buy -> exercise/expire. Each step has an on-chain
 *  precondition, so calling out of order reverts. */
export type CallStep = "NEEDS_SHIP" | "NEEDS_BUY" | "LIVE" | "SETTLED";

export interface Position {
  /** headroom = walletBalance - totalReserved. The one number that governs
   *  everything; every action either consumes it, frees it, or is blocked by it. */
  headroom: bigint;
  totalReserved: bigint;
  walletCollateral: bigint;
  walletStrike: bigint;
  /** Collateral shipped to the covered-call app for this strategy. */
  shipped: bigint;
  holder: Address;
  outstanding: bigint;
  settled: boolean;
  step: CallStep;
  blockNumber: bigint;
}

export interface Allowances {
  collateralToAqua: bigint;
  strikeToAqua: bigint;
  strikeToCoveredCall: bigint;
}

function client() {
  return createPublicClient({ chain: sepolia, transport: http(net.rpcUrl) });
}

const ZERO = "0x0000000000000000000000000000000000000000" as const;

/**
 * Reads the whole observation set at ONE pinned block and derives which step is
 * legal next. Rule 1 of the protocol: derive the current step from state, do
 * not assume it. A smear across blocks could report a position that never
 * simultaneously existed.
 */
export async function readPosition(maker: Address, strategyHash: Hex, notional: bigint): Promise<Position> {
  const c = client();
  const blockNumber = await c.getBlockNumber();

  const [walletCollateral, walletStrike, totalReserved, headroom, raw, callState] = await Promise.all([
    c.readContract({ address: net.collateral.address, abi: erc20Abi, functionName: "balanceOf", args: [maker], blockNumber }),
    c.readContract({ address: net.strike.address, abi: erc20Abi, functionName: "balanceOf", args: [maker], blockNumber }),
    c.readContract({ address: net.addresses.solvencyGuard, abi: solvencyGuardAbi, functionName: "totalReserved", args: [maker, net.collateral.address], blockNumber }),
    c.readContract({ address: net.addresses.solvencyGuard, abi: solvencyGuardAbi, functionName: "headroom", args: [maker, net.collateral.address], blockNumber }),
    c.readContract({ address: net.addresses.aqua, abi: iAquaAbi, functionName: "rawBalances", args: [maker, net.addresses.coveredCall, strategyHash, net.collateral.address], blockNumber }),
    c.readContract({ address: net.addresses.coveredCall, abi: coveredCallAppAbi, functionName: "calls", args: [strategyHash], blockNumber }),
  ]);

  const shipped = (raw as readonly [bigint, number])[0];
  const [holder, outstanding, settled] = callState as readonly [Address, bigint, boolean];

  // Derive, in the same order the contracts enforce.
  let step: CallStep;
  if (settled) step = "SETTLED";
  else if (holder !== ZERO && outstanding > BigInt(0)) step = "LIVE";
  else if (shipped >= notional && notional > BigInt(0)) step = "NEEDS_BUY";
  else step = "NEEDS_SHIP";

  return {
    headroom: headroom as bigint,
    totalReserved: totalReserved as bigint,
    walletCollateral: walletCollateral as bigint,
    walletStrike: walletStrike as bigint,
    shipped,
    holder,
    outstanding,
    settled,
    step,
    blockNumber,
  };
}

export async function readAllowances(maker: Address): Promise<Allowances> {
  const c = client();
  const [collateralToAqua, strikeToAqua, strikeToCoveredCall] = await Promise.all([
    c.readContract({ address: net.collateral.address, abi: erc20Abi, functionName: "allowance", args: [maker, net.addresses.aqua] }),
    c.readContract({ address: net.strike.address, abi: erc20Abi, functionName: "allowance", args: [maker, net.addresses.aqua] }),
    c.readContract({ address: net.strike.address, abi: erc20Abi, functionName: "allowance", args: [maker, net.addresses.coveredCall] }),
  ]);
  return {
    collateralToAqua: collateralToAqua as bigint,
    strikeToAqua: strikeToAqua as bigint,
    strikeToCoveredCall: strikeToCoveredCall as bigint,
  };
}

/** Protocol rule 6: reserved is shared across all three flows on the same
 *  collateral token. A new reserving position must fit in current headroom or
 *  `reserve()` reverts. Checked BEFORE spending gas on the sell. */
export function canReserve(position: Position, notional: bigint): { ok: boolean; reason?: string } {
  if (notional <= BigInt(0)) return { ok: false, reason: "ZeroAmount: notional must be positive" };
  if (position.shipped < notional) {
    return { ok: false, reason: `InsufficientShippedCollateral: shipped ${position.shipped} < notional ${notional}` };
  }
  if (position.step === "LIVE") return { ok: false, reason: "AlreadySold: this strategy already has a holder" };
  if (position.headroom < notional) {
    return { ok: false, reason: `InsufficientHeadroom: headroom ${position.headroom} < notional ${notional}` };
  }
  return { ok: true };
}

/**
 * Protocol rule 2: never propose a pull larger than headroom — read headroom
 * and cap the amount. The guard would revert it anyway; capping turns a wasted
 * transaction into a legal one that still pushes utilisation to the edge.
 */
export function capPull(desired: bigint, headroom: bigint, poolCollateral: bigint): { amount: bigint; capped: "none" | "headroom" | "pool" } {
  // A constant-product pool cannot source more than it holds, regardless of headroom.
  const poolLimit = (poolCollateral * BigInt(85)) / BigInt(100);
  let amount = desired;
  let capped: "none" | "headroom" | "pool" = "none";
  if (amount > headroom) {
    amount = headroom;
    capped = "headroom";
  }
  if (amount > poolLimit) {
    amount = poolLimit;
    capped = "pool";
  }
  return { amount, capped };
}

/** The operating manual handed to 0G Compute. Rules the model must reason
 *  within — the code above enforces them regardless of what it proposes. */
export const PROTOCOL_BRIEF = `
THE ONE NUMBER:
  headroom = walletBalance(collateral) - totalReserved(maker, collateral)
  totalReserved is GLOBAL across all flows sharing that collateral token.
  Selling a call or minting a tokenized option INCREASES reserved.
  Exercising or expiring DECREASES it.
  SolvencyGuard reverts on-chain any withdrawal that would push headroom below
  zero (InsufficientHeadroom). That is the safety floor. You propose against it;
  you never override it.

FLOW A — COVERED CALL, strict order:
  1. AQUA.ship(coveredCall, strategy, [collateral, strike], [notional, 0])
     Allocates collateral. Reserves nothing. Needs collateral allowance to Aqua.
     The strike token is registered with amount 0 so the strike payment can be
     pushed back later.
  2. coveredCall.buy(strategy)
     Needs shipped >= notional, not already sold, before expiry, and strike
     allowance to the APP for the premium. Effect: reserve(notional).
  3. coveredCall.exercise(strategy, collateralOut)  — holder only, before expiry.
     Decreases the reservation. Repeatable until outstanding == 0.
     OR coveredCall.expire(strategy) — after expiry only, permissionless.

FLOW B — GUARDED AMM:
  1. AQUA.ship(guardedXyc, xycStrategy, [token0, token1], [amt0, amt1])
  2. swaps, repeatable. Every pull is guard-checked against GLOBAL reserved.
     A pull blocked by InsufficientHeadroom is not a bug — it is the safety
     behaving. But a blocked pull still wastes gas, so cap the amount instead.

HARD RULES:
  - Never step 2 before step 1, or step 3 before step 2. Derive position from state.
  - Never request a pull larger than headroom. Compute headroom, then cap.
  - Each (app, strategyHash) lifecycle runs ONCE. Re-shipping reverts. New run
    requires a fresh salt.
  - Approvals are preconditions, not steps to skip.
  - Reserved is SHARED. Before opening a new reserving position, verify headroom
    can absorb the notional.

YOUR LEVER: choose how much collateral to commit and how hard to pull, so that
utilisation approaches the limit without crossing it.
`.trim();
