"use client";

import { ConnectButton } from "@rainbow-me/rainbowkit";
import { PositionDashboard } from "@/components/PositionDashboard";
import { NETWORKS } from "@/config/networks";

export default function Home() {
  return (
    <main style={{ padding: "3rem", fontFamily: "system-ui, sans-serif" }}>
      <h1>Aqua Shared-Collateral Studio</h1>
      <p>Connect a wallet to get started.</p>
      <div style={{ marginBottom: "2rem" }}>
        <ConnectButton />
      </div>
      <PositionDashboard network={NETWORKS.sepolia} />
    </main>
  );
}
