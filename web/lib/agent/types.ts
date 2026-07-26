// Shared types for the autonomous agent. Kept free of any SDK import so both
// the browser page and the server-only modules can use them.

/** The agent's evolving artifact — the analogue of autoresearch's `train.py`.
 *  0G Compute rewrites this between episodes; every version is archived to 0G
 *  Storage, and the chain of root hashes is the agent's learning history. */
export interface Policy {
  /** Bumped on every accepted mutation. v1 is the hand-written seed. */
  version: number;
  /** Collateral to commit to the call leg, as a fraction of wallet balance (0..1). */
  callFraction: number;
  /** Strike as a multiple of the reference price (e.g. 1.1 = 10% out of the money). */
  strikeMultiple: number;
  /** Premium demanded, as a fraction of notional value (0..1). */
  premiumRate: number;
  /** Collateral to seed into the AMM leg, as a fraction of wallet balance (0..1). */
  ammFraction: number;
  /** How aggressively to pull collateral out via the AMM, as a fraction of headroom (0..1).
   *  Above 1.0 the pull exceeds headroom and the guard reverts — the agent must learn this. */
  pullAggression: number;
  /** The agent's own written explanation of why this policy should score well. */
  rationale: string;
}

export type ActionKind =
  | "MINT_TOKENS"
  | "APPROVE"
  | "SHIP_CALL"
  | "SHIP_AMM"
  | "SELL_CALL"
  | "AMM_PULL"
  | "AMM_BUY_BACK"
  | "SETTLE_PREVIOUS";

export interface ActionResult {
  kind: ActionKind;
  ok: boolean;
  txHash?: `0x${string}`;
  gasUsed?: string;
  /** Decoded custom-error name when the tx reverted, e.g. "InsufficientHeadroom". */
  revert?: string;
  note?: string;
}

/** Everything observable from Sepolia after an episode, used to compute the score. */
export interface ChainOutcome {
  blockNumber: string;
  walletCollateral: string;
  walletStrike: string;
  reserved: string;
  headroom: string;
  shippedCall: string;
  /** Strike-asset units received as option premium during this episode. */
  premiumCaptured: string;
  /** Strike-asset units gained from AMM trading during this episode. */
  ammPnl: string;
}

export interface Score {
  /** The single number the agent optimizes. Higher is better. */
  total: number;
  premium: number;
  ammFees: number;
  capitalEfficiency: number;
  revertPenalty: number;
  /** Human-readable breakdown for the UI. */
  notes: string[];
}

/** The exact call terms an episode shipped. Persisted so the NEXT episode can
 *  settle it and release its reservation — without this, reservations
 *  accumulate forever and every later episode is scored in a degraded
 *  environment it did not cause. */
export interface StoredCallTerms {
  notional: string;
  strike: string;
  premium: string;
  expiry: number;
  salt: string;
  sold: boolean;
}

export interface Episode {
  index: number;
  startedAt: string;
  finishedAt: string;
  policy: Policy;
  callTerms?: StoredCallTerms;
  actions: ActionResult[];
  outcome: ChainOutcome;
  score: Score;
  /** Did this episode's policy beat the best so far? */
  accepted: boolean;
  /** 0G Storage root hash of this episode record. */
  rootHash?: string;
  /** Why this episode is not on 0G, when it isn't. Not a run failure. */
  storageError?: string;
  /** How this policy was chosen: refining the incumbent, probing, or escaping a plateau. */
  mode?: "EXPLOIT" | "EXPLORE" | "ESCAPE";
  /** 0G Compute trace for the decisions made this episode. */
  compute?: { provider: string; model: string; totalCost: string | null; calls: number };
}

/** Written mid-episode so the dashboard can show progress while the run is
 *  still in flight — without it the UI is blank for ~2 minutes per episode. */
export interface LiveProgress {
  episodeIndex: number;
  phase: "thinking" | "acting" | "scoring" | "archiving";
  startedAt: string;
  mode?: "EXPLOIT" | "EXPLORE" | "ESCAPE";
  policy?: Policy;
  actions: ActionResult[];
}

export interface AgentState {
  createdAt: string;
  address: `0x${string}`;
  name: string;
  /** Non-null only while an episode is running. */
  live?: LiveProgress | null;
  /** Best policy found so far — what a new episode mutates from. */
  bestPolicy: Policy;
  bestScore: number;
  episodes: Episode[];
  /** Root hashes of every archived policy version, oldest first. The lineage. */
  lineage: { version: number; rootHash: string; score: number; accepted: boolean }[];
  status: "idle" | "running" | "stopped" | "error";
  lastError?: string;
}

/** The hand-written starting point. Deliberately mediocre: it commits a lot of
 *  collateral to the call and then pulls hard on the AMM, which will revert.
 *  The agent has to discover the guard's asymmetry to beat it. */
export const SEED_POLICY: Policy = {
  version: 1,
  callFraction: 0.6,
  strikeMultiple: 1.1,
  premiumRate: 0.03,
  ammFraction: 0.4,
  pullAggression: 1.4,
  rationale:
    "Seed policy, written by hand and not tuned. Commits most collateral to the call " +
    "and pulls aggressively on the AMM. Expected to trip InsufficientHeadroom.",
};
