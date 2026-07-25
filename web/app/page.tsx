"use client";

import { ConnectButton } from "@rainbow-me/rainbowkit";

export default function Home() {
  return (
    <main style={{ padding: "3rem", fontFamily: "system-ui, sans-serif" }}>
      <h1>Aqua Shared-Collateral Studio</h1>
      <p>Connect a wallet to get started.</p>
      <ConnectButton />
    </main>
  );
}
