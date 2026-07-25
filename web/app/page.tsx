"use client";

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

export default function Home() {
  const { net } = useNetwork();

  return (
    <main style={{ padding: "3rem", fontFamily: "system-ui, sans-serif" }}>
      <h1>Aqua Shared-Collateral Studio</h1>
      <p>Connect a wallet to get started.</p>
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          flexWrap: "wrap",
          gap: "1rem",
          marginBottom: "2rem",
        }}
      >
        <NetworkSwitcher />
        <ConnectButton />
      </div>
      <MintControls net={net} />
      <PositionDashboard network={net} />

      <h2 style={{ margin: "2.5rem 0 1rem 0", fontSize: "1.1rem" }}>Actions — {net.name}</h2>
      <div
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(auto-fit, minmax(360px, 1fr))",
          gap: "1.25rem",
          maxWidth: "1200px",
        }}
      >
        <ShipPanel net={net} />
        <SellCallPanel net={net} />
        <TradeAmmPanel net={net} />
        <ExercisePanel net={net} />
        <TokenizePanel net={net} />
        <BuyOptionPanel net={net} />
      </div>

      <ForkControls net={net} />
    </main>
  );
}
