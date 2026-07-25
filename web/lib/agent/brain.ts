// SERVER ONLY. The agent's thinking, done entirely on 0G Compute.
// Given the best policy so far and what happened in past episodes, it proposes
// a mutated policy — the analogue of autoresearch's agent editing train.py.

import { type Mode, chooseStrategy } from "./explore";
import { PROTOCOL_BRIEF } from "./protocol";
import type { Episode, Policy } from "./types";

const ROUTER = process.env.ZG_ROUTER_BASE_URL ?? "https://router-api-testnet.integratenetwork.work/v1";
const MODEL = process.env.ZG_ROUTER_MODEL ?? "qwen2.5-omni";

export interface ComputeTrace {
  provider: string;
  model: string;
  totalCost: string | null;
  chatId: string | null;
  requestId: string;
}

export interface Proposal {
  policy: Policy;
  mode: Mode;
  trace: ComputeTrace;
  /** The raw model text, archived to 0G Storage so a decision is always auditable. */
  raw: string;
}

const SYSTEM = [
  "You are an autonomous agent operating the Aqua shared-collateral protocol on Ethereum Sepolia.",
  "",
  PROTOCOL_BRIEF,
  "",
  `YOU ARE SCORED ON (higher is better):
  +100 x capital efficiency  (reserved / walletBalance — collateral actually working)
  + 50 x headroom discipline (rewards utilisation approaching ~90%, punishes overshoot)
  +100 x premium ratio       (capped at 0.15 — bounded, cannot dominate)
  +100 x amm fees            (capped at 0.10)
  -  penalties per revert    (InsufficientHeadroom = -40, the heaviest)

Commit as much collateral as possible WITHOUT tripping the guard. Reverts cost far
more than idle capital earns.

YOUR POLICY is five numbers:
  callFraction     0..1    share of wallet collateral committed to the call leg
  strikeMultiple   >1      strike as a multiple of the 2000 reference price
  premiumRate      0..1    premium as a fraction of notional value
  ammFraction      0..1    share of wallet collateral seeded into the AMM leg
  pullAggression   0..1    fraction of CURRENT HEADROOM to pull back out
                           (the runtime hard-caps this at headroom, per protocol
                           rule 2 — asking for more than 1.0 buys you nothing)

callFraction + ammFraction must stay below 0.95; they draw on the same wallet.

Change deliberately. If the last episode reverted, work out which number caused it.
If it scored well, push further in that direction without crossing the limit.

Respond with ONE raw JSON object and nothing else. No markdown fences, no prose outside it:
{"callFraction":0.5,"strikeMultiple":1.1,"premiumRate":0.03,"ammFraction":0.3,"pullAggression":0.8,"rationale":"..."}`,
].join("\n");

function history(episodes: Episode[]): string {
  if (episodes.length === 0) return "No episodes yet. This is the first attempt.";
  return episodes
    .slice(-6)
    .map((e) => {
      const reverts = e.actions.filter((a) => !a.ok && a.revert).map((a) => `${a.kind}:${a.revert}`);
      return [
        `episode ${e.index} -> score ${e.score.total}`,
        `  policy: callFraction=${e.policy.callFraction} strikeMultiple=${e.policy.strikeMultiple} premiumRate=${e.policy.premiumRate} ammFraction=${e.policy.ammFraction} pullAggression=${e.policy.pullAggression}`,
        `  capitalEfficiency=${e.score.capitalEfficiency} revertPenalty=${e.score.revertPenalty}`,
        reverts.length ? `  REVERTS: ${reverts.join(", ")}` : `  no reverts`,
      ].join("\n");
    })
    .join("\n");
}

/** Keeps the model inside physically meaningful bounds. A model that returns
 *  pullAggression: 50 should be corrected, not obeyed. Protocol rule 2 caps the
 *  pull at headroom anyway, so proposing above 1.0 would buy nothing. */
function clamp(n: unknown, lo: number, hi: number, fallback: number): number {
  const v = typeof n === "number" && Number.isFinite(n) ? n : Number(n);
  if (!Number.isFinite(v)) return fallback;
  return Math.min(hi, Math.max(lo, v));
}

function extractJson(raw: string): string {
  const fenced = raw.match(/```(?:json)?\s*([\s\S]*?)\s*```/);
  const c = (fenced?.[1] ?? raw).trim();
  if (c.startsWith("{")) return c;
  const a = c.indexOf("{"), b = c.lastIndexOf("}");
  return a !== -1 && b > a ? c.slice(a, b + 1) : c;
}

export async function proposePolicy(
  best: Policy,
  bestScore: number,
  episodes: Episode[],
): Promise<Proposal> {
  const apiKey = process.env.ZG_ROUTER_API_KEY;
  if (!apiKey) throw new Error("ZG_ROUTER_API_KEY is not set — the agent cannot think without 0G Compute.");

  const strategy = chooseStrategy(best, episodes);

  // A hard plateau means the model has already told us its answer three times.
  // Asking a fourth time spends a 0G Compute call to receive the same policy,
  // so escape locally instead and save the quota for a decision that matters.
  if (strategy.forced) {
    return {
      policy: strategy.forced,
      mode: strategy.mode,
      trace: { provider: "local-perturbation", model: "none", totalCost: null, chatId: null, requestId: "escape" },
      raw: JSON.stringify(strategy.forced),
    };
  }

  const user = [
    `Best policy so far (score ${Number.isFinite(bestScore) ? bestScore : "none yet"}):`,
    JSON.stringify(best, null, 2),
    "",
    "Episode history (most recent last):",
    history(episodes),
    "",
    strategy.directive,
  ].join("\n");

  const body_ = JSON.stringify({
    model: MODEL,
    messages: [
      { role: "system", content: SYSTEM },
      { role: "user", content: user },
    ],
    // Set by the exploration strategy: low when refining, high when probing.
    temperature: strategy.temperature,
    // The provider rejects max_tokens below 10 with InvalidParameter.
    max_tokens: 600,
  });

  // A transient socket error ("fetch failed") must not abort an episode and
  // park the agent in `error` — it is a network blip, not a decision. Retry
  // twice with backoff; a non-2xx response is NOT retried here, since a 429 or
  // a 400 will not fix itself.
  let res: Response | undefined;
  let networkErr: Error | undefined;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      res = await fetch(`${ROUTER}/chat/completions`, {
        method: "POST",
        headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
        body: body_,
        signal: AbortSignal.timeout(60_000),
      });
      break;
    } catch (err) {
      networkErr = err as Error;
      if (attempt < 2) await new Promise((r) => setTimeout(r, 1500 * (attempt + 1)));
    }
  }
  if (!res) {
    throw new Error(`0G Compute unreachable after 3 attempts: ${networkErr?.message ?? "unknown"}`);
  }

  if (res.status === 429) {
    const reset = res.headers.get("X-Ratelimit-Reset-Day") ?? "unknown";
    throw new Error(`0G Compute rate limit reached (50/day). Resets ${reset}.`);
  }
  if (!res.ok) {
    throw new Error(`0G Compute returned ${res.status}: ${(await res.text()).slice(0, 200)}`);
  }

  const body = await res.json();
  const raw: string = body?.choices?.[0]?.message?.content ?? "";
  const t = body?.x_0g_trace;

  const trace: ComputeTrace = {
    provider: t?.provider ?? res.headers.get("X-Provider") ?? "unknown",
    model: body?.model ?? MODEL,
    totalCost: t?.billing?.total_cost ?? null,
    chatId: res.headers.get("Zg-Res-Key") ?? body?.id ?? null,
    requestId: t?.request_id ?? "unknown",
  };

  let parsed: Record<string, unknown> = {};
  try {
    parsed = JSON.parse(extractJson(raw));
  } catch {
    // A malformed answer must not kill the run — fall back to the best policy
    // with a tiny nudge so the loop keeps exploring instead of halting.
    parsed = { ...best, pullAggression: best.pullAggression * 0.9, rationale: "Model returned unparseable JSON; nudged the best policy instead." };
  }

  const policy: Policy = {
    version: best.version + 1,
    callFraction: clamp(parsed.callFraction, 0.01, 0.95, best.callFraction),
    strikeMultiple: clamp(parsed.strikeMultiple, 1.0, 3.0, best.strikeMultiple),
    premiumRate: clamp(parsed.premiumRate, 0.001, 0.5, best.premiumRate),
    ammFraction: clamp(parsed.ammFraction, 0.0, 0.95, best.ammFraction),
    pullAggression: clamp(parsed.pullAggression, 0.0, 1.0, best.pullAggression),
    rationale: typeof parsed.rationale === "string" ? parsed.rationale.slice(0, 800) : "(no rationale given)",
  };

  // The two fractions draw on the same wallet — if their sum exceeds 1 the
  // second ship simply fails for lack of tokens, wasting gas and teaching
  // nothing. Scale both down proportionally instead.
  const sum = policy.callFraction + policy.ammFraction;
  if (sum > 0.95) {
    const k = 0.95 / sum;
    policy.callFraction = Number((policy.callFraction * k).toFixed(4));
    policy.ammFraction = Number((policy.ammFraction * k).toFixed(4));
  }

  return { policy, mode: strategy.mode, trace, raw };
}
