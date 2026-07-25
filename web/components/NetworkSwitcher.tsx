"use client";

import { useState, type CSSProperties } from "react";
import { useAccount, useSwitchChain } from "wagmi";
import { NETWORKS } from "@/config/networks";
import { useNetwork } from "@/app/network-context";

const TRUST_LABEL: Record<"sepolia" | "fork", string> = {
  sepolia: "Sepolia — public testnet",
  fork: "Mainnet Fork — local, not permanent",
};

// Header control: flips which NetworkConfig the studio reads from, and tries
// to move the connected wallet's chain to match via wagmi. On the fork chain,
// an unrecognized wallet will attempt to add it; if that throws, we surface a
// manual-add hint rather than swallowing the error.
export function NetworkSwitcher() {
  const { netKey, setNetKey } = useNetwork();
  const { isConnected } = useAccount();
  const { switchChain, isPending } = useSwitchChain();
  const [hint, setHint] = useState<string | null>(null);

  function selectNet(key: "sepolia" | "fork") {
    setNetKey(key);
    setHint(null);
    if (!isConnected) return;
    switchChain(
      { chainId: NETWORKS[key].chainId },
      {
        onError: () => {
          if (key === "fork") {
            setHint("Add the Mainnet Fork network to your wallet: RPC http://localhost:8545, chain id 31337.");
          } else {
            setHint(`Switch your wallet to ${NETWORKS[key].name} manually.`);
          }
        },
      },
    );
  }

  return (
    <div style={styles.wrap}>
      <div style={styles.toggle}>
        {(["sepolia", "fork"] as const).map((key) => (
          <button
            key={key}
            onClick={() => selectNet(key)}
            disabled={isPending}
            style={key === netKey ? styles.buttonActive : styles.button}
          >
            {NETWORKS[key].name}
          </button>
        ))}
      </div>
      <div style={styles.badge}>{TRUST_LABEL[netKey]}</div>
      {hint && <div style={styles.hint}>{hint}</div>}
    </div>
  );
}

const styles: Record<string, CSSProperties> = {
  wrap: {
    display: "flex",
    flexDirection: "column",
    gap: "0.35rem",
    fontFamily: "system-ui, sans-serif",
  },
  toggle: {
    display: "flex",
    border: "1px solid var(--border-strong)",
    borderRadius: "10px",
    overflow: "hidden",
    width: "fit-content",
    background: "var(--surface)",
  },
  button: {
    padding: "0.45rem 0.85rem",
    border: "none",
    background: "transparent",
    color: "var(--muted)",
    fontSize: "0.85rem",
    fontWeight: 600,
    cursor: "pointer",
  },
  buttonActive: {
    padding: "0.45rem 0.85rem",
    border: "none",
    background: "var(--accent)",
    color: "var(--accent-contrast)",
    fontSize: "0.85rem",
    fontWeight: 600,
    cursor: "pointer",
  },
  badge: {
    fontSize: "0.75rem",
    color: "var(--muted)",
  },
  hint: {
    fontSize: "0.75rem",
    color: "var(--danger)",
    maxWidth: "24rem",
  },
};
