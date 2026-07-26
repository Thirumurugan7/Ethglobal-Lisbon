"use client";

import { useState } from "react";
import Link from "next/link";
import { useAccount, useChainId } from "wagmi";
import { ConnectButton } from "@rainbow-me/rainbowkit";
import { Logo } from "@/components/icons";
import { NetworkSwitcher } from "@/components/NetworkSwitcher";
import { MintControls } from "@/components/MintControls";
import { ForkControls } from "@/components/ForkControls";
import { PositionBar } from "@/components/studio/ui";
import { RiskAdvisor } from "@/components/studio/RiskAdvisor";
import { TxLogProvider, ActivityLog } from "@/components/studio/TxLog";
import { CoveredCallFlow } from "@/components/studio/CoveredCallFlow";
import { GuardedAmmFlow } from "@/components/studio/GuardedAmmFlow";
import { TokenizedFlow } from "@/components/studio/TokenizedFlow";
import { useNetwork } from "@/app/network-context";
import s from "./studio.module.css";

type Strat = "call" | "amm" | "tok";

const STRATS: { key: Strat; label: string }[] = [
  { key: "call", label: "Covered Call" },
  { key: "amm", label: "Guarded AMM" },
  { key: "tok", label: "Tokenized" },
];

export default function Studio() {
  const { net } = useNetwork();
  const { isConnected } = useAccount();
  const chainId = useChainId();
  const [strat, setStrat] = useState<Strat>("call");
  const wrongChain = isConnected && chainId !== net.chainId;

  return (
    <div className={s.app}>
      <header className={s.header}>
        <Link href="/" className={s.brand} style={{ textDecoration: "none", color: "inherit" }}>
          <Logo size={28} />
          <div>
            <div className={s.brandName}>Superpose</div>
            <div className={s.brandSub}>‹ back to home</div>
          </div>
        </Link>
        <div className={s.headerRight}>
          <Link href="/agent" className={s.brandSub} style={{ textDecoration: "none" }}>
            Agent Studio →
          </Link>
          <NetworkSwitcher />
          <ConnectButton showBalance={false} chainStatus="icon" accountStatus="address" />
        </div>
      </header>

      <TxLogProvider>
      <div className={s.container}>
        <PositionBar net={net} />

        {!isConnected ? (
          <div className={s.trade} style={{ alignItems: "center", textAlign: "center", gap: "0.8rem" }}>
            <div className={s.tradeTitle}>Connect your wallet to start</div>
            <div className={s.tradeSub} style={{ maxWidth: "22rem" }}>
              Then mint test tokens and walk any strategy. Steps unlock in order, so you always know what is next.
            </div>
            <ConnectButton showBalance={false} />
          </div>
        ) : wrongChain ? (
          <div className={s.lockNote}>
            🔒 Your wallet is on the wrong network. Switch it to <strong style={{ marginLeft: 4 }}>{net.name}</strong> using the toggle above.
          </div>
        ) : (
          <>
            <RiskAdvisor net={net} />

            <details className={s.setup}>
              <summary className={s.setupSummary}>
                <span>⚙ Setup</span>
                <span className={s.setupHint}>mint tokens · fund the demo taker · new position</span>
              </summary>
              <div style={{ marginTop: "1rem" }}>
                <MintControls net={net} />
                {net.isFork ? null : null}
              </div>
            </details>

            <div className={s.strategyBar}>
              {STRATS.map((x) => (
                <button key={x.key} className={x.key === strat ? s.sBtnOn : s.sBtn} onClick={() => setStrat(x.key)}>
                  {x.label}
                </button>
              ))}
            </div>

            {strat === "call" ? (
              <CoveredCallFlow net={net} />
            ) : strat === "amm" ? (
              <GuardedAmmFlow net={net} />
            ) : (
              <TokenizedFlow net={net} />
            )}

            <ForkControls net={net} />
          </>
        )}

        <ActivityLog net={net} />
      </div>
      </TxLogProvider>
    </div>
  );
}
