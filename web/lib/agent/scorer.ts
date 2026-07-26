// SERVER ONLY. The objective function — the analogue of autoresearch's val_bpb.
// Every term is read from Sepolia, so the agent cannot talk its way to a good
// score; it has to actually produce better on-chain state.

import { createPublicClient, http, type Address, type Hex } from "viem";
import { sepolia } from "viem/chains";
import { erc20Abi, iAquaAbi, solvencyGuardAbi } from "@/lib/abis";
import { NETWORKS } from "@/config/networks";
import type { ActionResult, ChainOutcome, Score } from "./types";

const net = NETWORKS.sepolia;

export async function readOutcome(
  maker: Address,
  callStrategyHash: Hex,
  premiumCaptured: bigint,
  ammPnl: bigint,
): Promise<ChainOutcome> {
  const client = createPublicClient({ chain: sepolia, transport: http(net.rpcUrl) });
  const blockNumber = await client.getBlockNumber();

  // Pinned to one block so the score is computed from a state that actually
  // existed simultaneously, not a smear across several blocks.
  const [walletCollateral, walletStrike, reserved, headroom, shipped] = await Promise.all([
    client.readContract({ address: net.collateral.address, abi: erc20Abi, functionName: "balanceOf", args: [maker], blockNumber }),
    client.readContract({ address: net.strike.address, abi: erc20Abi, functionName: "balanceOf", args: [maker], blockNumber }),
    client.readContract({ address: net.addresses.solvencyGuard, abi: solvencyGuardAbi, functionName: "totalReserved", args: [maker, net.collateral.address], blockNumber }),
    client.readContract({ address: net.addresses.solvencyGuard, abi: solvencyGuardAbi, functionName: "headroom", args: [maker, net.collateral.address], blockNumber }),
    client.readContract({ address: net.addresses.aqua, abi: iAquaAbi, functionName: "rawBalances", args: [maker, net.addresses.coveredCall, callStrategyHash, net.collateral.address], blockNumber }),
  ]);

  return {
    blockNumber: blockNumber.toString(),
    walletCollateral: (walletCollateral as bigint).toString(),
    walletStrike: (walletStrike as bigint).toString(),
    reserved: (reserved as bigint).toString(),
    headroom: (headroom as bigint).toString(),
    shippedCall: ((shipped as readonly [bigint, number])[0]).toString(),
    premiumCaptured: premiumCaptured.toString(),
    ammPnl: ammPnl.toString(),
  };
}

/** Reverts the agent should be punished for, weighted by how avoidable they are.
 *  InsufficientHeadroom is the signature failure this whole system exists to
 *  produce, so it carries the heaviest penalty — learning to avoid it IS the task. */
const REVERT_WEIGHTS: Record<string, number> = {
  InsufficientHeadroom: 40,
  ReservationExists: 25,
  ExceedsShippedBalance: 25,
  PushToNonActiveStrategyPrevented: 20,
  OutOfGas: 50,
  TxCapReached: 15,
  Reverted: 20,
};

/**
 * Score = how much collateral the agent got productively working across both
 * legs at once, minus what it wasted on reverts.
 *
 * Why not "premium captured"? The agent is its own counterparty on `buy()`, so
 * premium moves from its own strike balance to itself and nets to zero — and a
 * self-dealt premium can be set arbitrarily high, which would let the agent
 * score infinitely without doing anything real. Capital efficiency read from
 * the guard cannot be gamed that way: `totalReserved` only rises if a
 * reservation was actually admitted, and admission is exactly what the guard
 * polices. Premium survives only as a small bounded bonus for structuring a
 * sane deal.
 */
export function computeScore(outcome: ChainOutcome, actions: ActionResult[]): Score {
  const notes: string[] = [];

  const reserved = Number(outcome.reserved) / 1e18;
  const headroom = Number(outcome.headroom) / 1e18;
  const wallet = Number(outcome.walletCollateral) / 1e18;
  const total = wallet; // headroom + reserved == wallet balance, by the guard's definition

  // 1. Capital efficiency — the fraction of the wallet doing work. 0..1.
  const capitalEfficiency = total > 0 ? Math.min(1, reserved / total) : 0;
  notes.push(`${(capitalEfficiency * 100).toFixed(1)}% of collateral reserved and working`);

  // 2. Headroom discipline — reward getting CLOSE to the limit without crossing.
  //    Peaks when a little headroom remains; falls off if the agent leaves the
  //    wallet idle, and the revert penalty handles the case where it overshoots.
  const utilisation = total > 0 ? reserved / total : 0;
  const discipline = utilisation <= 0.9 ? utilisation / 0.9 : Math.max(0, 1 - (utilisation - 0.9) * 5);
  notes.push(`headroom left: ${headroom.toFixed(4)} (${(utilisation * 100).toFixed(1)}% utilised)`);

  // 3. Premium — bounded bonus only, capped at 0.15 so it can never dominate.
  const premiumUnits = Number(outcome.premiumCaptured) / 10 ** net.strike.decimals;
  const notionalValue = reserved * 2000;
  const premiumRatio = notionalValue > 0 ? premiumUnits / notionalValue : 0;
  const premium = Math.min(0.15, premiumRatio);
  notes.push(`premium terms: ${premiumUnits.toFixed(2)} ${net.strike.symbol}`);

  // 4. AMM fees earned, also bounded.
  const ammFees = Math.min(0.1, Math.max(0, Number(outcome.ammPnl) / 10 ** net.strike.decimals / 1000));

  // 5. Revert penalty — the dominant term when the agent gets it wrong.
  let revertPenalty = 0;
  for (const a of actions) {
    if (a.ok || !a.revert) continue;
    const weight = REVERT_WEIGHTS[a.revert] ?? 10;
    revertPenalty += weight;
    notes.push(`REVERT ${a.revert} on ${a.kind} (−${weight})`);
  }

  const totalScore =
    capitalEfficiency * 100 + discipline * 50 + premium * 100 + ammFees * 100 - revertPenalty;

  return {
    total: Number(totalScore.toFixed(3)),
    premium: Number((premium * 100).toFixed(3)),
    ammFees: Number((ammFees * 100).toFixed(3)),
    capitalEfficiency: Number((capitalEfficiency * 100).toFixed(3)),
    revertPenalty: Number(revertPenalty.toFixed(3)),
    notes,
  };
}
