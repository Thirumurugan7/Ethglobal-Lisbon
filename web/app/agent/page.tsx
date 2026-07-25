"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Logo } from "@/components/icons";
import { LearningChart, MODE_COLORS, type Point } from "@/components/agent/LearningChart";
import s from "./agent.module.css";

type Action = { kind: string; ok: boolean; txHash?: string; revert?: string; note?: string };
type Policy = {
  version: number; callFraction: number; strikeMultiple: number;
  premiumRate: number; ammFraction: number; pullAggression: number; rationale: string;
};
type Score = { total: number; capitalEfficiency: number; revertPenalty: number; premium: number; ammFees: number; notes: string[] };
type Episode = {
  index: number; policy: Policy; actions: Action[]; score: Score;
  accepted: boolean; rootHash: string | null;
  mode: "EXPLOIT" | "EXPLORE" | "ESCAPE" | null;
  outcome: { reserved: string; headroom: string; walletCollateral: string };
  compute: { provider: string; model: string; totalCost: string | null } | null;
};
type Live = {
  episodeIndex: number;
  phase: "thinking" | "acting" | "scoring" | "archiving";
  mode?: string; policy?: Policy; actions: Action[];
};
type Agent = {
  id: `0x${string}`;
  name: string;
  address: `0x${string}`;
  bestScore: number | null;
  bestPolicy: Policy;
  episodes: Episode[];
  lineage: { rootHash: string }[];
  live: Live | null;
  lastError: string | null;
  gas: { eth: string; funded: boolean; minEth: string };
};

const SEPOLIA_TX = "https://sepolia.etherscan.io/tx/";
const POLL_IDLE = 6000;
const POLL_LIVE = 1500;

const PHASE_LABEL: Record<string, string> = {
  thinking: "thinking on 0G Compute…",
  acting: "sending Sepolia transactions…",
  scoring: "reading guard state…",
  archiving: "writing to 0G Storage…",
};

export default function AgentStudio() {
  const [agents, setAgents] = useState<Agent[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [running, setRunning] = useState(false);
  const [log, setLog] = useState<string | null>(null);
  const runningRef = useRef(false);

  const refresh = useCallback(async () => {
    const res = await fetch("/api/agent/state", { cache: "no-store" });
    const data = await res.json();
    setAgents(data.agents ?? []);
    setSelected((cur) => cur ?? data.agents?.[0]?.id ?? null);
  }, []);

  useEffect(() => { void refresh(); }, [refresh]);

  const agent = agents.find((a) => a.id === selected) ?? null;
  const anyLive = agents.some((a) => a.live);

  // Poll fast while an episode is in flight so the feed fills in as the agent
  // acts, and slowly when idle so we are not hammering Sepolia for balances.
  useEffect(() => {
    const id = setInterval(() => { void refresh(); }, anyLive || running ? POLL_LIVE : POLL_IDLE);
    return () => clearInterval(id);
  }, [refresh, anyLive, running]);

  async function createAgent() {
    setBusy(true);
    try {
      const res = await fetch("/api/agent/create", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: `Agent ${agents.length + 1}` }),
      });
      const data = await res.json();
      await refresh();
      if (data.ok) {
        setSelected(data.agent.id);
        setLog(`Created ${data.agent.name}. Fund its Sepolia address to let it trade.`);
      }
    } finally { setBusy(false); }
  }

  async function runOne(id: string) {
    const res = await fetch(`/api/agent/run?agent=${id}`, { method: "POST" });
    const data = await res.json();
    await refresh();
    if (!data.ok) { setLog(`Stopped: ${data.error}`); return false; }
    setLog(`Episode ${data.episode?.index} scored ${data.episode?.score?.total}.`);
    return true;
  }

  async function runLoop() {
    if (!selected) return;
    setRunning(true);
    runningRef.current = true;
    while (runningRef.current) {
      const ok = await runOne(selected);
      if (!ok) break;
    }
    runningRef.current = false;
    setRunning(false);
  }

  function stopLoop() {
    runningRef.current = false;
    setLog("Stopping after the current episode…");
  }

  const points: Point[] = (agent?.episodes ?? []).map((e) => ({
    index: e.index,
    score: e.score.total,
    capEff: e.score.capitalEfficiency,
    mode: e.mode,
    accepted: e.accepted,
    reverts: e.actions.filter((a) => !a.ok && a.revert).map((a) => a.revert as string),
  }));

  const archived = (agent?.episodes ?? []).filter((e) => e.rootHash).length;
  const funded = agent?.gas.funded ?? false;

  return (
    <div className={`${s.app} ${s.viz}`}>
      <header className={s.header}>
        <Link href="/" className={s.brand} style={{ textDecoration: "none", color: "inherit" }}>
          <Logo size={28} />
          <div>
            <div className={s.brandName}>Agent Studio</div>
            <div className={s.brandSub}>‹ back to home</div>
          </div>
        </Link>
        <div className={s.controls}>
          <Link href="/studio" className={s.link}>manual studio →</Link>
          <button className={s.btnGhost} onClick={createAgent} disabled={busy}>
            {busy ? "creating…" : "+ new agent"}
          </button>
        </div>
      </header>

      <div className={s.container}>
        {agents.length === 0 ? (
          <div className={s.hero}>
            <div className={s.heroTitle}>A self-improving agent for shared collateral</div>
            <div className={s.heroSub}>
              Each agent proposes a strategy, executes it on Ethereum Sepolia with its own wallet, scores the
              resulting on-chain state, and keeps the change only if it beat its best. It thinks on{" "}
              <strong>0G Compute</strong> and archives every experiment to <strong>0G Storage</strong>.
              You can run several at once — they each need their own wallet, because{" "}
              <code>totalReserved</code> is global per address, so agents sharing one would eat each
              other&apos;s headroom.
            </div>
            <div style={{ marginTop: "1rem" }}>
              <button className={s.btn} onClick={createAgent} disabled={busy}>Create the first agent</button>
            </div>
          </div>
        ) : null}

        {agents.length > 0 ? (
          <>
            <div className={s.sectionTitle}>Agents</div>
            <div className={s.agentGrid}>
              {agents.map((a) => (
                <button
                  key={a.id}
                  className={`${s.agentCard} ${a.id === selected ? s.agentCardOn : ""}`}
                  onClick={() => setSelected(a.id)}
                >
                  <div className={s.agentName}>
                    {a.name} {a.live ? <span className={s.pulse} style={{ display: "inline-block" }} /> : null}
                  </div>
                  <div className={s.agentBest}>
                    {a.bestScore === null ? "—" : a.bestScore.toFixed(2)}
                  </div>
                  <div className={s.agentMeta}>{a.episodes.length} episodes · {a.gas.eth.slice(0, 7)} ETH</div>
                  {!a.gas.funded ? <div className={s.agentMeta} style={{ color: "var(--warn)" }}>needs gas</div> : null}
                </button>
              ))}
            </div>
          </>
        ) : null}

        {agent ? (
          <>
            {!funded ? (
              <div className={s.note}>
                <strong>{agent.name} needs Sepolia ETH.</strong> It mints its own test tokens but cannot mint gas.
                Send at least {agent.gas.minEth} ETH to:
                <div className={s.addr} style={{ marginTop: "0.5rem" }}>{agent.address}</div>
              </div>
            ) : null}

            <div className={s.controls}>
              <button className={s.btn} onClick={runLoop} disabled={!funded || running}>
                {running ? "running…" : "Launch"}
              </button>
              <button className={s.btnGhost} onClick={() => selected && runOne(selected)} disabled={!funded || running}>
                One episode
              </button>
              {running ? <button className={s.btnGhost} onClick={stopLoop}>Stop</button> : null}
            </div>

            {agent.live ? (
              <div className={s.liveBox}>
                <div className={s.liveHead}>
                  <span className={s.pulse} />
                  Episode {agent.live.episodeIndex} · {PHASE_LABEL[agent.live.phase]}
                  {agent.live.mode ? (
                    <span className={s.tag} style={{ color: MODE_COLORS[agent.live.mode] }}>{agent.live.mode}</span>
                  ) : null}
                </div>
                <div className={s.feed}>
                  {agent.live.actions.map((a, i) => (
                    <div key={i} className={s.feedRow}>
                      <span className={a.ok ? s.feedOk : s.feedBad}>{a.ok ? "✓" : "✗"}</span>
                      <span>{a.kind}</span>
                      <span style={{ color: "var(--muted)" }}>{a.revert ?? a.note ?? ""}</span>
                    </div>
                  ))}
                </div>
              </div>
            ) : null}

            {log ? <div className={s.note}>{log}</div> : null}
            {agent.lastError ? <div className={s.errorBox}>{agent.lastError}</div> : null}

            <div className={s.scoreBar}>
              <div className={s.scoreItem}>
                <span className={s.scoreLabel}>Best score</span>
                <span className={`${s.scoreVal} ${(agent.bestScore ?? 0) > 0 ? s.scoreGood : ""}`}>
                  {agent.bestScore === null ? "—" : agent.bestScore.toFixed(2)}
                </span>
              </div>
              <div className={s.scoreItem}>
                <span className={s.scoreLabel}>Capital efficiency</span>
                <span className={s.scoreVal}>
                  {points.length ? `${points[points.length - 1].capEff.toFixed(1)}%` : "—"}
                </span>
              </div>
              <div className={s.scoreItem}>
                <span className={s.scoreLabel}>Episodes</span>
                <span className={s.scoreVal}>{agent.episodes.length}</span>
              </div>
              <div className={s.scoreItem}>
                <span className={s.scoreLabel}>Policy version</span>
                <span className={s.scoreVal}>v{agent.bestPolicy?.version ?? 1}</span>
              </div>
              <div className={s.scoreItem}>
                <span className={s.scoreLabel}>On 0G Storage</span>
                <span className={s.scoreVal}>{archived}</span>
              </div>
            </div>

            <LearningChart points={points} />

            <div className={s.sectionTitle}>Experiments — newest first</div>
            <div className={s.epList}>
              {[...agent.episodes].reverse().map((e) => (
                <div key={e.index} className={`${s.ep} ${e.accepted ? s.epAccepted : s.epRejected}`}>
                  <div className={s.epHead}>
                    <span className={s.epTitle}>
                      Episode {e.index} · v{e.policy.version}
                      {e.mode ? (
                        <span className={s.tag} style={{ marginLeft: 8, color: MODE_COLORS[e.mode] }}>{e.mode}</span>
                      ) : null}
                      {e.accepted ? " · adopted" : " · discarded"}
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
                    {e.actions.filter((a) => a.txHash).slice(0, 2).map((a, i) => (
                      <a key={i} className={s.link} href={`${SEPOLIA_TX}${a.txHash}`} target="_blank" rel="noreferrer">sepolia tx ↗</a>
                    ))}
                    {e.rootHash ? <span className={s.tag} title={e.rootHash}>0G: {e.rootHash.slice(0, 12)}…</span> : null}
                  </div>
                </div>
              ))}
            </div>
          </>
        ) : null}
      </div>
    </div>
  );
}
