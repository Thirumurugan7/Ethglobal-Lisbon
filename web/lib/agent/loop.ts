// SERVER ONLY. One episode = one experiment, the analogue of autoresearch's
// fixed 5-minute training run. Propose a policy, execute it on Sepolia, score
// the resulting chain state, keep it only if it beat the best.

import { formatEther, parseUnits, type Address } from "viem";
import { NETWORKS } from "@/config/networks";
import { proposePolicy } from "./brain";
import {
  type CallStrategy,
  Executor,
  MIN_GAS_WEI,
  agentAccount,
  buildCallStrategy,
  buildXycStrategy,
  callStrategyHash,
  episodeSalt,
  publicClient,
} from "./executor";
import { canReserve, capPull, readPosition } from "./protocol";
import { storeEpisode } from "./lineage";
import { computeScore, readOutcome } from "./scorer";
import { loadState, saveState } from "./state";
import type { ActionResult, Episode } from "./types";

const net = NETWORKS.sepolia;

/** Minted fresh each episode so every experiment starts from the same balance
 *  and scores stay comparable — otherwise a later episode would be scored on a
 *  wallet an earlier one had already drained. */
const MINT_COLLATERAL = parseUnits("10", net.collateral.decimals);
const MINT_STRIKE = parseUnits("40000", net.strike.decimals);

export interface EpisodeReport {
  ok: boolean;
  episode?: Episode;
  error?: string;
}

export async function runEpisode(agentId: string): Promise<EpisodeReport> {
  const state = loadState(agentId);
  if (!state) return { ok: false, error: `No agent ${agentId}. Create one first.` };

  const account = agentAccount(agentId);
  const maker = account.address as Address;

  // Gas gate. The agent cannot fund itself — refusing early with a clear
  // message beats emitting a wall of failed transactions.
  const gas = await publicClient().getBalance({ address: maker });
  if (gas < MIN_GAS_WEI) {
    const msg = `Agent wallet needs Sepolia ETH for gas. Has ${formatEther(gas)} ETH, needs at least ${formatEther(MIN_GAS_WEI)}. Fund ${maker}.`;
    state.status = "error";
    state.lastError = msg;
    saveState(agentId, state);
    return { ok: false, error: msg };
  }

  const index = state.episodes.length;
  const startedAt = new Date().toISOString();

  // Publish progress before the slow part so the dashboard shows "thinking"
  // rather than nothing for the ~10s the 0G Compute round trip takes.
  state.status = "running";
  state.live = { episodeIndex: index, phase: "thinking", startedAt, actions: [] };
  saveState(agentId, state);

  // 1. THINK — 0G Compute proposes the next policy from the history so far.
  let proposal;
  try {
    proposal = await proposePolicy(state.bestPolicy, state.bestScore, state.episodes);
  } catch (err) {
    const msg = `0G Compute failed: ${(err as Error).message}`;
    state.status = "error";
    state.lastError = msg;
    state.live = null;
    saveState(agentId, state);
    return { ok: false, error: msg };
  }
  const policy = proposal.policy;

  // 2. ACT — execute the policy on Sepolia with the agent's own key.
  state.live = { episodeIndex: index, phase: "acting", startedAt, mode: proposal.mode, policy, actions: [] };
  saveState(agentId, state);

  const exec = new Executor(agentId, (r) => {
    // Persist after every single action so a poll mid-episode sees the feed
    // grow in real time instead of waiting for the whole run to finish.
    if (state.live) {
      // `r` is already in exec.results — send() appends before invoking this
      // callback, so re-adding it would duplicate the newest row.
      void r;
      state.live.actions = exec.results.slice(-16);
      saveState(agentId, state);
    }
  });
  const salt = episodeSalt(index);

  await exec.mintTokens(maker, MINT_COLLATERAL, MINT_STRIKE);
  await exec.approveAll();

  // Release the previous episode's reservation so this experiment starts from a
  // comparable environment. Reservations are permanent until settled, so
  // skipping this makes totalReserved grow without bound and every later
  // episode gets scored on a wallet the agent never had a chance to free.
  const prev = state.episodes[state.episodes.length - 1];
  if (prev?.callTerms?.sold) {
    const prevStrategy: CallStrategy = {
      maker,
      collateral: net.collateral.address,
      strikeAsset: net.strike.address,
      notional: BigInt(prev.callTerms.notional),
      strike: BigInt(prev.callTerms.strike),
      premium: BigInt(prev.callTerms.premium),
      expiry: prev.callTerms.expiry,
      salt: prev.callTerms.salt as `0x${string}`,
    };
    await exec.settlePrevious(prevStrategy, BigInt(prev.callTerms.notional));
  }

  const walletCollateral = (await publicClient().readContract({
    address: net.collateral.address,
    abi: [{ type: "function", name: "balanceOf", stateMutability: "view", inputs: [{ name: "a", type: "address" }], outputs: [{ type: "uint256" }] }] as const,
    functionName: "balanceOf",
    args: [maker],
  })) as bigint;

  const call = buildCallStrategy(policy, maker, walletCollateral, salt);
  const xyc = buildXycStrategy(maker, salt);

  await exec.shipCall(call);

  // Protocol rule 1: derive the position from state rather than assuming the
  // ship landed. Rule 6: reserved is shared, so verify headroom can absorb this
  // notional BEFORE spending gas on a buy() the guard would reject.
  const hash = callStrategyHash(call);
  const position = await readPosition(maker, hash, call.notional);
  const reserveCheck = canReserve(position, call.notional);

  let sellResult: ActionResult;
  if (reserveCheck.ok) {
    sellResult = await exec.sellCall(call); // reserve(notional) — what the guard polices
  } else {
    // Not a wasted transaction: a precondition the agent should have respected.
    // Scored as a revert so the lesson still lands, but without burning gas.
    sellResult = { kind: "SELL_CALL", ok: false, revert: reserveCheck.reason?.split(":")[0] ?? "PreconditionFailed", note: reserveCheck.reason };
    exec.results.push(sellResult);
  }

  // AMM leg, seeded from whatever the policy allocated.
  const ammCollateral = (walletCollateral * BigInt(Math.round(policy.ammFraction * 10_000))) / BigInt(10_000);
  const ammStrike = parseUnits(String(Math.round((Number(ammCollateral) / 1e18) * 2000)), net.strike.decimals);
  if (ammCollateral > BigInt(0)) {
    const [amt0, amt1] =
      xyc.token0.toLowerCase() === net.collateral.address.toLowerCase()
        ? [ammCollateral, ammStrike]
        : [ammStrike, ammCollateral];
    await exec.shipAmm(xyc, amt0, amt1);

    // 3. THE TEST — pull collateral out at the policy's aggression. Above 1.0x
    //    headroom this trips InsufficientHeadroom, which is exactly the lesson.
    const headroom = (await publicClient().readContract({
      address: net.addresses.solvencyGuard,
      abi: [{ type: "function", name: "headroom", stateMutability: "view", inputs: [{ name: "m", type: "address" }, { name: "t", type: "address" }], outputs: [{ type: "uint256" }] }] as const,
      functionName: "headroom",
      args: [maker, net.collateral.address],
    })) as bigint;

    const desired = (headroom * BigInt(Math.round(policy.pullAggression * 10_000))) / BigInt(10_000);

    // Protocol rule 2: never request more than headroom. The guard would revert
    // it, so capping converts a wasted transaction into a legal one that still
    // drives utilisation to the edge. The pool depth cap is separate physics.
    const { amount: pull, capped } = capPull(desired, headroom, ammCollateral);

    if (pull > BigInt(0)) {
      // Generous input ceiling: the agent is being scored on solvency, not on
      // slippage tolerance, so ExcessiveInputAmount would be noise.
      const pullResult = await exec.ammPull(xyc, pull, ammStrike * BigInt(10), capped);

      // 4. RECOVERY — if the guard blocked the pull, demonstrate the asymmetry
      //    by buying collateral back in. A policy that recovers is worth more
      //    than one that simply stops.
      if (!pullResult.ok && pullResult.revert === "InsufficientHeadroom") {
        await exec.ammBuyBack(xyc, parseUnits("100", net.strike.decimals), ammCollateral);
      }
    }
  }

  // 5. SCORE — read the resulting state straight from the guard.
  if (state.live) { state.live.phase = "scoring"; saveState(agentId, state); }
  const outcome = await readOutcome(maker, hash, call.premium, BigInt(0));
  const score = computeScore(outcome, exec.results);

  const accepted = score.total > state.bestScore;

  const episode: Episode = {
    index,
    startedAt,
    finishedAt: new Date().toISOString(),
    policy,
    callTerms: {
      notional: call.notional.toString(),
      strike: call.strike.toString(),
      premium: call.premium.toString(),
      expiry: call.expiry,
      salt: call.salt,
      sold: sellResult.ok,
    },
    mode: proposal.mode,
    actions: exec.results as ActionResult[],
    outcome,
    score,
    accepted,
    compute: {
      provider: proposal.trace.provider,
      model: proposal.trace.model,
      totalCost: proposal.trace.totalCost,
      calls: 1,
    },
  };

  // 6. REMEMBER — archive to 0G Storage. A storage failure must not discard a
  //    completed experiment, so it degrades to a local-only record.
  if (state.live) { state.live.phase = "archiving"; saveState(agentId, state); }
  const previous = state.lineage.length > 0 ? state.lineage[state.lineage.length - 1].rootHash : null;
  try {
    const stored = await storeEpisode(maker, episode, previous);
    episode.rootHash = stored.rootHash;
    state.lineage.push({ version: policy.version, rootHash: stored.rootHash, score: score.total, accepted });
  } catch (err) {
    // Degraded, not failed: keep the episode and note why it is unarchived.
    episode.rootHash = undefined;
    episode.storageError = (err as Error).message;
  }

  // 7. KEEP OR DISCARD — the autoresearch move. Only a better score is adopted.
  if (accepted) {
    state.bestPolicy = policy;
    state.bestScore = score.total;
  }

  state.episodes.push(episode);
  state.status = "idle";
  state.live = null;
  // Clear any earlier failure: the agent has just completed an episode, so a
  // stale banner would misreport a healthy run as broken.
  state.lastError = undefined;
  saveState(agentId, state);

  return { ok: true, episode };
}
