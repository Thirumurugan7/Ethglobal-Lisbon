"use client";

import type { CSSProperties, ReactNode } from "react";
import { ConnectButton } from "@rainbow-me/rainbowkit";
import { PositionDashboard } from "@/components/PositionDashboard";
import { ForkControls } from "@/components/ForkControls";
import { MintControls } from "@/components/MintControls";
import { NetworkSwitcher } from "@/components/NetworkSwitcher";
import { BuyOptionPanel } from "@/components/panels/BuyOptionPanel";
import { ExercisePanel } from "@/components/panels/ExercisePanel";
import { SellCallPanel } from "@/components/panels/SellCallPanel";
import { ShipPanel } from "@/components/panels/ShipPanel";
import { TokenizePanel } from "@/components/panels/TokenizePanel";
import { TradeAmmPanel } from "@/components/panels/TradeAmmPanel";
import { useNetwork } from "@/app/network-context";

function Flow({ tag, title, blurb, children }: { tag: string; title: string; blurb: string; children: ReactNode }) {
  return (
    <section style={styles.flow}>
      <div style={styles.flowHead}>
        <span style={styles.tag}>{tag}</span>
        <h2 style={styles.flowTitle}>{title}</h2>
      </div>
      <p style={styles.blurb}>{blurb}</p>
      <div style={styles.grid}>{children}</div>
    </section>
  );
}

export default function Home() {
  const { net } = useNetwork();

  return (
    <main style={{ padding: "3rem", fontFamily: "system-ui, sans-serif", maxWidth: "1240px" }}>
      <h1>Aqua Shared-Collateral Studio</h1>
      <p style={{ color: "#555", maxWidth: "720px" }}>
        One pool of collateral, staying in your wallet, backs several strategies at once — a covered call, an AMM, a
        tokenized option — with a SolvencyGuard that makes over-commitment impossible. Three independent flows below;
        the headline is running two of them on the <em>same</em> coins.
      </p>

      <div style={styles.header}>
        <NetworkSwitcher />
        <ConnectButton />
      </div>

      <MintControls net={net} />
      <PositionDashboard network={net} />

      <Flow
        tag="Flow A"
        title="Covered Call — a private option you sell"
        blurb="Back the option with coins, sell it for a premium (locks 1 coin), then the buyer exercises (frees it). Runs on its own."
      >
        <ShipPanel net={net} only="call" />
        <SellCallPanel net={net} />
        <ExercisePanel net={net} />
      </Flow>

      <Flow
        tag="Flow B"
        title="Guarded AMM — a mini-exchange on your coins"
        blurb="Seed a swap pool, let a taker trade against it (you earn the fee). The guard permits pulls only up to what you haven't promised elsewhere. Needs 'Fund demo taker' in setup."
      >
        <ShipPanel net={net} only="amm" />
        <TradeAmmPanel net={net} />
      </Flow>

      <div style={styles.headline}>
        ★ <strong>The headline:</strong> ship <em>both</em> Flow A&apos;s call leg and Flow B&apos;s AMM leg on the same
        coins, sell the call, then over-pull the AMM — the guard blocks it, because those coins are promised to the
        option. That&apos;s the whole thesis: one pile of collateral, two income streams, provably safe.
      </div>

      <Flow
        tag="Flow C"
        title="Tokenized Option — the option as a tradeable ERC-20"
        blurb="Fully independent (separate contract). One panel ships + sells + mints the option token; a holder can exercise it. This is what feeds the SwapVM secondary market."
      >
        <TokenizePanel net={net} />
        <BuyOptionPanel net={net} />
      </Flow>

      <ForkControls net={net} />
    </main>
  );
}

const styles: Record<string, CSSProperties> = {
  header: {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    flexWrap: "wrap",
    gap: "1rem",
    margin: "1.5rem 0 2rem 0",
  },
  flow: {
    border: "1px solid #e5e7eb",
    borderRadius: "14px",
    padding: "1.25rem 1.5rem 1.5rem",
    margin: "2rem 0",
    background: "#fafafa",
  },
  flowHead: { display: "flex", alignItems: "baseline", gap: "0.75rem", flexWrap: "wrap" },
  tag: {
    fontSize: "0.72rem",
    fontWeight: 700,
    letterSpacing: "0.06em",
    textTransform: "uppercase",
    color: "#fff",
    background: "#4338ca",
    borderRadius: "999px",
    padding: "0.2rem 0.6rem",
  },
  flowTitle: { fontSize: "1.15rem", margin: 0 },
  blurb: { color: "#555", fontSize: "0.9rem", margin: "0.5rem 0 1.1rem", maxWidth: "760px" },
  grid: {
    display: "grid",
    gridTemplateColumns: "repeat(auto-fit, minmax(340px, 1fr))",
    gap: "1.25rem",
  },
  headline: {
    border: "1px solid #c7d2fe",
    background: "#eef2ff",
    borderRadius: "14px",
    padding: "1.1rem 1.4rem",
    margin: "2rem 0",
    color: "#3730a3",
    fontSize: "0.95rem",
    lineHeight: 1.5,
  },
};
