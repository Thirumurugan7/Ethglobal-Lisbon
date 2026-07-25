"use client";

import { useState, type CSSProperties, type ReactNode } from "react";
import Link from "next/link";
import { ConnectButton } from "@rainbow-me/rainbowkit";
import { Logo } from "@/components/icons";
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

type FlowKey = "call" | "amm" | "tok";

export default function Home() {
  const { net } = useNetwork();
  const [flow, setFlow] = useState<FlowKey>("call");

  const flows: Record<FlowKey, { label: string; sub: string; blurb: ReactNode; panels: ReactNode }> = {
    call: {
      label: "Covered Call",
      sub: "sell an option",
      blurb: "Back an option with your coins, sell it for a premium (locks 1 coin), and the buyer exercises it later.",
      panels: (
        <>
          <ShipPanel net={net} only="call" />
          <SellCallPanel net={net} />
          <ExercisePanel net={net} />
        </>
      ),
    },
    amm: {
      label: "Guarded AMM",
      sub: "run a swap pool",
      blurb: (
        <>
          Seed a swap pool on your coins and earn fees. The SolvencyGuard permits pulls only up to what you haven&apos;t
          promised elsewhere — <strong>ship a call in the same session, then over-pull here to watch the guard block it.</strong>
        </>
      ),
      panels: (
        <>
          <ShipPanel net={net} only="amm" />
          <TradeAmmPanel net={net} />
        </>
      ),
    },
    tok: {
      label: "Tokenized Option",
      sub: "mint a tradeable ERC-20",
      blurb: "The option as a fungible ERC-20 anyone can hold, resell, or redeem — settled through Aqua on exercise.",
      panels: (
        <>
          <TokenizePanel net={net} />
          <BuyOptionPanel net={net} />
        </>
      ),
    },
  };

  const active = flows[flow];

  return (
    <>
      <header style={s.appbar}>
        <Link href="/" style={{ ...s.brand, textDecoration: "none", color: "inherit" }}>
          <Logo size={28} />
          <div>
            <div style={s.brandName}>Aqua Studio</div>
            <div style={s.brandSub}>← back to home</div>
          </div>
        </Link>
        <div style={s.headerRight}>
          <NetworkSwitcher />
          <ConnectButton showBalance={false} chainStatus="icon" accountStatus="address" />
        </div>
      </header>

      <main style={s.container}>
        <PositionDashboard network={net} />

        <details style={s.setup}>
          <summary style={s.setupSummary}>
            <span>⚙ &nbsp;Testnet setup</span>
            <span style={s.setupHint}>mint tokens · fund the demo taker · new position</span>
          </summary>
          <div style={{ marginTop: "1rem" }}>
            <MintControls net={net} />
          </div>
        </details>

        <section style={s.actions}>
          <div style={s.actionsHead}>
            <h2 style={s.actionsTitle}>Strategies</h2>
            <div style={s.segmented} role="tablist">
              {(Object.keys(flows) as FlowKey[]).map((key) => {
                const isActive = key === flow;
                return (
                  <button
                    key={key}
                    role="tab"
                    aria-selected={isActive}
                    onClick={() => setFlow(key)}
                    style={isActive ? s.segActive : s.seg}
                  >
                    <span style={s.segLabel}>{flows[key].label}</span>
                    <span style={{ ...s.segSub, opacity: isActive ? 0.85 : 0.6 }}>{flows[key].sub}</span>
                  </button>
                );
              })}
            </div>
          </div>

          <p style={s.flowBlurb}>{active.blurb}</p>
          <div style={s.grid}>{active.panels}</div>
        </section>

        <ForkControls net={net} />

        <footer style={s.footer}>
          One pool of collateral, staying in your wallet, backs every strategy above at once — the SolvencyGuard makes
          over-commitment impossible.
        </footer>
      </main>
    </>
  );
}

const s: Record<string, CSSProperties> = {
  appbar: {
    position: "sticky",
    top: 0,
    zIndex: 20,
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: "1rem",
    flexWrap: "wrap",
    padding: "0.9rem 1.5rem",
    borderBottom: "1px solid var(--border)",
    background: "color-mix(in srgb, var(--bg) 82%, transparent)",
    backdropFilter: "blur(10px)",
  },
  brand: { display: "flex", alignItems: "center", gap: "0.7rem" },
  logo: {
    fontSize: "1.5rem",
    lineHeight: 1,
    color: "var(--accent)",
  },
  brandName: { fontWeight: 700, fontSize: "1.02rem", letterSpacing: "-0.01em" },
  brandSub: { fontSize: "0.75rem", color: "var(--muted)" },
  headerRight: { display: "flex", alignItems: "center", gap: "0.75rem", flexWrap: "wrap" },
  container: {
    maxWidth: "1080px",
    margin: "0 auto",
    padding: "2rem 1.5rem 4rem",
    display: "flex",
    flexDirection: "column",
    gap: "1.5rem",
  },
  setup: {
    border: "1px solid var(--border)",
    borderRadius: "var(--radius)",
    background: "var(--surface)",
    padding: "0.9rem 1.1rem",
    boxShadow: "var(--shadow-sm)",
  },
  setupSummary: {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: "1rem",
    cursor: "pointer",
    fontWeight: 600,
    fontSize: "0.9rem",
    listStyle: "none",
  },
  setupHint: { fontSize: "0.78rem", color: "var(--muted)", fontWeight: 400 },
  actions: {
    display: "flex",
    flexDirection: "column",
    gap: "1rem",
  },
  actionsHead: {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: "1rem",
    flexWrap: "wrap",
  },
  actionsTitle: { fontSize: "1.1rem", fontWeight: 700, margin: 0 },
  segmented: {
    display: "flex",
    gap: "0.3rem",
    padding: "0.3rem",
    borderRadius: "12px",
    background: "var(--surface-2)",
    border: "1px solid var(--border)",
    flexWrap: "wrap",
  },
  seg: {
    display: "flex",
    flexDirection: "column",
    alignItems: "flex-start",
    lineHeight: 1.15,
    padding: "0.45rem 0.85rem",
    border: "none",
    borderRadius: "9px",
    background: "transparent",
    color: "var(--muted)",
    cursor: "pointer",
    fontWeight: 600,
  },
  segActive: {
    display: "flex",
    flexDirection: "column",
    alignItems: "flex-start",
    lineHeight: 1.15,
    padding: "0.45rem 0.85rem",
    border: "none",
    borderRadius: "9px",
    background: "var(--surface)",
    color: "var(--text)",
    cursor: "pointer",
    fontWeight: 700,
    boxShadow: "var(--shadow-sm)",
  },
  segLabel: { fontSize: "0.85rem" },
  segSub: { fontSize: "0.68rem", fontWeight: 500 },
  flowBlurb: { color: "var(--muted)", fontSize: "0.9rem", margin: 0, maxWidth: "760px", lineHeight: 1.55 },
  grid: {
    display: "grid",
    gridTemplateColumns: "repeat(auto-fit, minmax(320px, 1fr))",
    gap: "1.1rem",
  },
  footer: {
    marginTop: "1rem",
    paddingTop: "1.5rem",
    borderTop: "1px solid var(--border)",
    color: "var(--muted)",
    fontSize: "0.85rem",
    lineHeight: 1.55,
    maxWidth: "760px",
  },
};
