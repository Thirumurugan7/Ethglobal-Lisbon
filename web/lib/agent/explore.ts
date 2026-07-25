// SERVER ONLY. Exploration policy.
//
// Without this the agent exploits forever: it is told "here is your best policy,
// beat it", so it proposes the incumbent back with a cosmetic tweak and the
// score flatlines. Real improvement needs deliberate pressure to leave a local
// optimum, which is what this module supplies.

import type { Episode, Policy } from "./types";

export type Mode = "EXPLOIT" | "EXPLORE" | "ESCAPE";

export interface Strategy {
  mode: Mode;
  /** Sampling temperature for the 0G Compute call. */
  temperature: number;
  /** Extra instruction appended to the user prompt. */
  directive: string;
  /** When set, skip the model entirely and use this perturbation instead. */
  forced?: Policy;
}

/** Two policies count as "the same attempt" if every lever matches to 2dp. */
function sameShape(a: Policy, b: Policy): boolean {
  const r = (n: number) => Math.round(n * 100) / 100;
  return (
    r(a.callFraction) === r(b.callFraction) &&
    r(a.ammFraction) === r(b.ammFraction) &&
    r(a.pullAggression) === r(b.pullAggression)
  );
}

/** Repeating the same policy is the signature of a stuck agent — it is spending
 *  0G Compute calls to re-derive an answer it already has. */
export function detectPlateau(episodes: Episode[], window = 3): boolean {
  if (episodes.length < window) return false;
  const recent = episodes.slice(-window);
  return recent.every((e) => sameShape(e.policy, recent[0].policy));
}

/** The span of callFraction actually tried so far. The agent is allowed up to
 *  0.95 but has been hovering in a narrow band, so this tells it what it has
 *  been ignoring. */
export function exploredRange(episodes: Episode[]): { lo: number; hi: number } | null {
  if (episodes.length === 0) return null;
  const values = episodes.map((e) => e.policy.callFraction);
  return { lo: Math.min(...values), hi: Math.max(...values) };
}

const rand = (lo: number, hi: number) => lo + Math.random() * (hi - lo);

/**
 * A deliberate jump, not a nudge. Samples callFraction across the whole legal
 * band rather than near the incumbent, because the point is to test regions the
 * agent has refused to visit on its own.
 */
export function perturb(best: Policy, episodes: Episode[]): Policy {
  const seen = exploredRange(episodes);

  // Bias away from the band already explored: if it has only tried 0.6-0.67,
  // sample from outside that, where the gradient is unknown.
  let callFraction: number;
  if (seen && seen.hi - seen.lo < 0.15) {
    const below = seen.lo - 0.05;
    const above = seen.hi + 0.05;
    const canGoUp = above < 0.9;
    const canGoDown = below > 0.15;
    if (canGoUp && (!canGoDown || Math.random() < 0.75)) {
      // Upward is where the score ceiling lives: capital efficiency rises with
      // committed collateral, so prefer it when there is room.
      callFraction = rand(above, 0.9);
    } else if (canGoDown) {
      callFraction = rand(0.15, below);
    } else {
      callFraction = rand(0.2, 0.9);
    }
  } else {
    callFraction = rand(0.2, 0.9);
  }

  // Whatever is left, minus a margin, goes to the AMM leg.
  const remaining = Math.max(0.02, 0.94 - callFraction);
  const ammFraction = rand(Math.min(0.05, remaining), remaining);

  return {
    version: best.version + 1,
    callFraction: Number(callFraction.toFixed(4)),
    ammFraction: Number(ammFraction.toFixed(4)),
    pullAggression: Number(rand(0.3, 1.0).toFixed(4)),
    strikeMultiple: Number(rand(1.02, 1.4).toFixed(4)),
    premiumRate: Number(rand(0.01, 0.12).toFixed(4)),
    rationale:
      `Forced exploration: the last ${Math.min(3, episodes.length)} episodes repeated the same policy, ` +
      `so this samples callFraction=${callFraction.toFixed(3)} from outside the explored band instead of ` +
      `refining the incumbent.`,
  };
}

/**
 * Decides how the next episode should be chosen.
 *
 * - A hard plateau (same policy three times running) forces a perturbation and
 *   skips the model entirely — asking again would return the same answer.
 * - Otherwise every third episode explores, so the agent keeps probing even
 *   while it is still making progress.
 * - The rest exploit: refine the best policy found so far.
 */
export function chooseStrategy(best: Policy, episodes: Episode[]): Strategy {
  if (detectPlateau(episodes)) {
    return {
      mode: "ESCAPE",
      temperature: 1.0,
      directive: "",
      forced: perturb(best, episodes),
    };
  }

  const shouldExplore = episodes.length > 0 && episodes.length % 3 === 0;
  if (shouldExplore) {
    const seen = exploredRange(episodes);
    const range = seen ? `You have only tried callFraction between ${seen.lo.toFixed(2)} and ${seen.hi.toFixed(2)}.` : "";
    return {
      mode: "EXPLORE",
      temperature: 0.9,
      directive: [
        "EXPLORATION EPISODE. Do NOT refine the incumbent policy.",
        range,
        "callFraction is legal up to 0.9 and capital efficiency rises with committed collateral,",
        "so a materially larger callFraction is the most likely path to a higher score.",
        "Propose something clearly different — a change of at least 0.1 on callFraction.",
      ].filter(Boolean).join(" "),
    };
  }

  return {
    mode: "EXPLOIT",
    temperature: 0.35,
    directive: "Refine the best policy. Small, deliberate changes justified by the history above.",
  };
}
