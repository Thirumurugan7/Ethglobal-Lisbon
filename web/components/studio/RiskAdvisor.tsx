"use client";

import { useState } from "react";
import { formatUnits } from "viem";
import { useAccount, useReadContract } from "wagmi";
import type { NetworkConfig } from "@/config/networks";
import {
  demoStrategy,
  demoStrategyHash,
  demoXycStrategyHash,
  readCallState,
  readErc20Balance,
  readHeadroom,
  readOptionTokenOf,
  readRawBalances,
  readTotalReserved,
} from "@/lib/contracts";
import s from "@/app/studio/studio.module.css";

const ZERO = "0x0000000000000000000000000000000000000000" as const;

type Assessment = {
  riskLevel: string;
  headline: string;
  summary: string;
  findings: string[];
  actions: string[];
};

function num(v: bigint | undefined, d: number): number {
  return v === undefined ? 0 : Number(formatUnits(v, d));
}

export function RiskAdvisor({ net }: { net: NetworkConfig }) {
  const { address } = useAccount();
  const maker = (address ?? ZERO) as `0x${string}`;
  const q = { chainId: net.chainId, query: { enabled: !!address, refetchInterval: 5000 } };

  const wallet = useReadContract({ ...readErc20Balance(net.collateral.address, maker), ...q });
  const reserved = useReadContract({ ...readTotalReserved(net, maker), ...q });
  const headroom = useReadContract({ ...readHeadroom(net, maker), ...q });
  const callState = useReadContract({ ...readCallState(net, demoStrategyHash(net, maker)), ...q });
  const ammPool = useReadContract({ ...readRawBalances(net, net.addresses.guardedXyc, demoXycStrategyHash(net, maker), net.collateral.address, maker), ...q });
  const optToken = useReadContract({ ...readOptionTokenOf(net, demoStrategyHash(net, maker)), ...q });

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<{ assessment: Assessment; model: string; usage: { total_tokens?: number } | null } | null>(null);

  function buildSnapshot() {
    const strat = demoStrategy(net, maker);
    const d = net.collateral.decimals;
    const r = num(reserved.data, d);
    const h = num(headroom.data, d);
    const holder = callState.data?.[0] ?? ZERO;
    const outstanding = callState.data?.[1];
    const daysToExpiry = Math.max(0, Math.round((strat.expiry - Date.now() / 1000) / 86400));
    return {
      collateral: net.collateral.symbol,
      walletBalance: num(wallet.data, d),
      reserved: r,
      headroom: h,
      pctCommitted: r + h === 0 ? 0 : Math.round((r / (r + h)) * 100),
      coveredCall: {
        sold: holder !== ZERO,
        outstanding: num(outstanding, d),
        strike: num(strat.strike, net.strike.decimals),
        premium: num(strat.premium, net.strike.decimals),
        notional: num(strat.notional, d),
        daysToExpiry,
      },
      guardedAmm: { liquidityShipped: (ammPool.data?.[1] ?? 0) > 0 },
      tokenizedOption: { minted: !!optToken.data && optToken.data !== ZERO },
    };
  }

  async function analyze() {
    if (!address) return;
    setLoading(true);
    setError(null);
    setResult(null);
    try {
      const res = await fetch("/api/advisor", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ snapshot: buildSnapshot() }),
      });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error ?? `request failed (${res.status})`);
      setResult(body);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }

  const level = result?.assessment.riskLevel?.toUpperCase() ?? "";
  const levelClass =
    level === "HIGH" ? s.riskHigh : level === "MEDIUM" ? s.riskMed : level === "LOW" ? s.riskLow : s.riskUnknown;

  return (
    <div className={s.advisor}>
      <div className={s.advisorHead}>
        <div>
          <div className={s.advisorTitle}>AI Risk Manager</div>
          <div className={s.advisorSub}>Reads your live position and assesses shared-collateral risk. Advisory only.</div>
        </div>
        <button className={s.primary} style={{ padding: "0.6rem 1rem" }} disabled={!address || loading} onClick={analyze}>
          {loading ? "Analyzing on 0G…" : "Analyze on 0G"}
        </button>
      </div>

      {error && <div className={s.errorBox}>{error}</div>}

      {result && (
        <div className={s.advisorBody}>
          <div className={s.advisorTop}>
            <span className={`${s.riskBadge} ${levelClass}`}>{level || "N/A"}</span>
            <span className={s.advisorHeadline}>{result.assessment.headline}</span>
          </div>
          <p className={s.advisorSummary}>{result.assessment.summary}</p>

          {result.assessment.findings?.length > 0 && (
            <div>
              <div className={s.advisorLabel}>Findings</div>
              <ul className={s.advisorList}>
                {result.assessment.findings.map((f, i) => (
                  <li key={i}>{f}</li>
                ))}
              </ul>
            </div>
          )}
          {result.assessment.actions?.length > 0 && (
            <div>
              <div className={s.advisorLabel}>Suggested actions (you decide, the guard still gates)</div>
              <ul className={s.advisorList}>
                {result.assessment.actions.map((a, i) => (
                  <li key={i}>{a}</li>
                ))}
              </ul>
            </div>
          )}

          <div className={s.advisorProvenance}>
            Reasoned on 0G Compute · model {result.model} · TEE-attested
            {result.usage?.total_tokens ? ` · ${result.usage.total_tokens} tokens` : ""}
          </div>
        </div>
      )}
    </div>
  );
}
