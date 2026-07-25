"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Logo } from "@/components/icons";
import s from "./agent.module.css";

type Action = { kind: string; ok: boolean; txHash?: string; revert?: string; note?: string };
type Policy = {
  version: number; callFraction: number; strikeMultiple: number;
  premiumRate: number; ammFraction: number; pullAggression: number; rationale: string;
};
type Score = {
  total: number; premium: number; ammFees: number;
  capitalEfficiency: number; revertPenalty: number; notes: string[];
};
type Episode = {
  index: number; policy: Policy; actions: Action[]; score: Score;
  accepted: boolean; rootHash: string | null;
  outcome: { reserved: string; headroom: string; walletCollateral: string };
  compute: { provider: string; model: string; totalCost: string | null } | null;
};
type State = {
  created: boolean;
  address?: `0x${string}`;
  bestScore?: number | null;
  bestPolicy?: Policy;
  episodes?: Episode[];
  lastError?: string | null;
  gas?: { eth: string; funded: boolean; minEth: string; error: string | null };
};

const SEPOLIA_TX = "https://sepolia.etherscan.io/tx/";
const ZG_STORAGE = "https://storagescan-galileo.0g.ai/";

function fmtUnits(raw: string | undefined, dp = 18, frac = 4) {
  if (!raw) return "—";
  const v = Number(raw) / 10 ** dp;
  return v.toFixed(frac);
}

export default function AgentStudio() {
  const [state, setState] = useState<State>({ created: false });
  const [busy, setBusy] = useState(false);
  const [running, setRunning] = useState(false);
  const [log, setLog] = useState<string | null>(null);
  // Read inside the async loop so a stop takes effect on the next iteration
  // rather than only after the current episode's await chain unwinds.
  const runningRef = useRef(false);

  const refresh = useCallback(async () => {
    const res = await fetch("/api/agent/state", { cache: "no-store" });
    setState(await res.json());
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  async function createAgent() {
    setBusy(true);
    setLog("Creating agent…");
    try {
      await fetch("/api/agent/create", { method: "POST" });
      await refresh();
      setLog("Agent created. Fund its Sepolia address to let it trade.");
    } finally {
      setBusy(false);
    }
  }

  async function runOne() {
    setLog("Episode running — thinking on 0G Compute, then sending Sepolia transactions…");
    const res = await fetch("/api/agent/run", { method: "POST" });
    const data = await res.json();
    await refresh();
    if (!data.ok) {
      setLog(`Stopped: ${data.error}`);
      return false;
    }
    setLog(`Episode ${data.episode?.index} scored ${data.episode?.score?.total}.`);
    return true;
  }

  async function runLoop() {
    setRunning(true);
    runningRef.current = true;
    while (runningRef.current) {
      const ok = await runOne();
      if (!ok) break;
    }
    runningRef.current = false;
    setRunning(false);
  }

  function stopLoop() {
    runningRef.current = false;
    setLog("Stopping after the current episode…");
  }

  const created = state.created;
  const funded = state.gas?.funded ?? false;
  const episodes = [...(state.episodes ?? [])].reverse();

  return (
    <div className={s.app}>
      <header className={s.header}>
        <Link href="/" className={s.brand} style={{ textDecoration: "none", color: "inherit" }}>
          <Logo size={28} />
          <div>
            <div className={s.brandName}>Agent Studio</div>
            <div className={s.brandSub}>‹ back to home</div>
          </div>
        </Link>
        <Link href="/studio" className={s.link}>manual studio →</Link>
      </header>

      <div className={s.container}>
        <div className={s.hero}>
          <div className={s.heroTitle}>A self-improving agent for shared collateral</div>
          <div className={s.heroSub}>
            The agent proposes a strategy, executes it on Ethereum Sepolia with its own wallet, scores the
            resulting on-chain state, and keeps the change only if it beat its best. It thinks on{" "}
            <strong>0G Compute</strong> and archives every experiment to <strong>0G Storage</strong>, so the
            chain of root hashes is a replayable history of what it learned. No human in the loop once launched.
          </div>

          <div className={s.rail}>
            <div className={`${s.stage} ${created ? s.stageDone : s.stageOn}`}>
              <div className={s.stageHead}>
                <span className={`${s.stageNum} ${created ? s.stageNumDone : s.stageNumOn}`}>1</span>
                Create the agent
              </div>
              <div className={s.stageBody}>
                Generates a dedicated wallet. Its key never leaves the server and is never shown here.
              </div>
              {!created ? (
                <button className={s.btn} onClick={createAgent} disabled={busy}>
                  {busy ? "Creating…" : "Create agent"}
                </button>
              ) : (
                <div className={s.addr}>{state.address}</div>
              )}
            </div>

            <div className={`${s.stage} ${!created ? "" : funded ? s.stageDone : s.stageOn}`}>
              <div className={s.stageHead}>
                <span className={`${s.stageNum} ${funded ? s.stageNumDone : created ? s.stageNumOn : ""}`}>2</span>
                Fund it on Sepolia
              </div>
              <div className={s.stageBody}>
                {created ? (
                  <>
                    Balance <strong>{state.gas?.eth ?? "0"} ETH</strong>. Needs at least{" "}
                    {state.gas?.minEth ?? "0.003"} ETH to run an episode. Send Sepolia ETH to the address above —
                    it mints its own test tokens, but cannot mint gas.
                  </>
                ) : (
                  "Available once the agent exists."
                )}
              </div>
            </div>

            <div className={`${s.stage} ${funded ? s.stageOn : ""}`}>
              <div className={s.stageHead}>
                <span className={`${s.stageNum} ${funded ? s.stageNumOn : ""}`}>3</span>
                Launch
              </div>
              <div className={s.stageBody}>
                Each episode is one experiment: ~7 Sepolia transactions, one 0G Compute call, one 0G Storage write.
              </div>
              <div className={s.controls}>
                <button className={s.btn} onClick={runLoop} disabled={!funded || running}>
                  {running ? "Running…" : "Launch agent"}
                </button>
                <button className={s.btnGhost} onClick={runOne} disabled={!funded || running}>
                  One episode
                </button>
                {running ? (
                  <button className={s.btnGhost} onClick={stopLoop}>Stop</button>
                ) : null}
              </div>
            </div>
          </div>
        </div>

        {log ? <div className={s.note}>{log}</div> : null}
        {state.lastError ? <div className={s.errorBox}>{state.lastError}</div> : null}

        {created ? (
          <div className={s.scoreBar}>
            <div className={s.scoreItem}>
              <span className={s.scoreLabel}>Best score</span>
              <span className={`${s.scoreVal} ${(state.bestScore ?? 0) > 0 ? s.scoreGood : ""}`}>
                {state.bestScore === null || state.bestScore === undefined ? "—" : state.bestScore.toFixed(2)}
              </span>
            </div>
            <div className={s.scoreItem}>
              <span className={s.scoreLabel}>Episodes</span>
              <span className={s.scoreVal}>{state.episodes?.length ?? 0}</span>
            </div>
            <div className={s.scoreItem}>
              <span className={s.scoreLabel}>Policy version</span>
              <span className={s.scoreVal}>v{state.bestPolicy?.version ?? 1}</span>
            </div>
            <div className={s.scoreItem}>
              <span className={s.scoreLabel}>Archived to 0G</span>
              <span className={s.scoreVal}>{episodes.filter((e) => e.rootHash).length}</span>
            </div>
          </div>
        ) : null}

        {created ? <div className={s.sectionTitle}>Experiments — newest first</div> : null}

        {created && episodes.length === 0 ? (
          <div className={s.empty}>
            No episodes yet. The seed policy is deliberately bad — it pulls 140% of headroom, so the guard
            should block it on the first run. Watch the agent work out why.
          </div>
        ) : null}

        <div className={s.epList}>
          {episodes.map((e) => (
            <div key={e.index} className={`${s.ep} ${e.accepted ? s.epAccepted : s.epRejected}`}>
              <div className={s.epHead}>
                <span className={s.epTitle}>
                  Episode {e.index} · policy v{e.policy.version} {e.accepted ? "· adopted" : "· discarded"}
                </span>
                <span className={`${s.epScore} ${e.score.total > 0 ? s.scoreGood : s.scoreBad}`}>
                  {e.score.total.toFixed(2)}
                </span>
              </div>

              <div className={s.epGrid}>
                <div><div className={s.epK}>call frac</div><div className={s.epV}>{e.policy.callFraction}</div></div>
                <div><div className={s.epK}>amm frac</div><div className={s.epV}>{e.policy.ammFraction}</div></div>
                <div><div className={s.epK}>pull aggr</div><div className={s.epV}>{e.policy.pullAggression}</div></div>
                <div><div className={s.epK}>cap. eff.</div><div className={s.epV}>{e.score.capitalEfficiency}</div></div>
                <div><div className={s.epK}>penalty</div><div className={s.epV}>−{e.score.revertPenalty}</div></div>
                <div><div className={s.epK}>reserved</div><div className={s.epV}>{fmtUnits(e.outcome.reserved)}</div></div>
                <div><div className={s.epK}>headroom</div><div className={s.epV}>{fmtUnits(e.outcome.headroom)}</div></div>
              </div>

              {e.policy.rationale ? <div className={s.rationale}>{e.policy.rationale}</div> : null}

              <div className={s.tags}>
                {e.actions.map((a, i) => (
                  <span key={i} className={`${s.tag} ${a.ok ? s.tagOk : s.tagBad}`} title={a.note ?? ""}>
                    {a.kind}{a.ok ? "" : ` · ${a.revert}`}
                  </span>
                ))}
              </div>

              <div className={s.tags}>
                {e.actions.filter((a) => a.txHash).slice(0, 3).map((a, i) => (
                  <a key={i} className={s.link} href={`${SEPOLIA_TX}${a.txHash}`} target="_blank" rel="noreferrer">
                    sepolia tx ↗
                  </a>
                ))}
                {e.rootHash ? (
                  <a className={s.link} href={`${ZG_STORAGE}`} target="_blank" rel="noreferrer"
                     title={e.rootHash}>
                    0G storage: {e.rootHash.slice(0, 10)}… ↗
                  </a>
                ) : null}
                {e.compute ? (
                  <span className={s.tag}>0G compute · {e.compute.provider.slice(0, 10)}…</span>
                ) : null}
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
