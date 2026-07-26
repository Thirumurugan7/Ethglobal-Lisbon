"use client";

import { useState, type CSSProperties } from "react";
import { useAccount } from "wagmi";
import type { NetworkConfig } from "@/config/networks";

type Status = { kind: "idle" } | { kind: "busy"; label: string } | { kind: "ok"; message: string } | { kind: "error"; message: string };

// Renders only on the mainnet fork: a "not permanent" banner plus the two
// admin-RPC-backed actions (faucet + time-warp) that make the fork demo
// self-contained. The dashboard's own 4s polling picks up new balances /
// accrued aEthWETH after each call, no manual refresh wired here.
export function ForkControls({ net }: { net: NetworkConfig }) {
  const { address } = useAccount();
  const [status, setStatus] = useState<Status>({ kind: "idle" });

  if (!net.isFork) return null;

  async function runFaucet() {
    if (!address) {
      setStatus({ kind: "error", message: "Connect a wallet first." });
      return;
    }
    setStatus({ kind: "busy", label: "Funding from faucet…" });
    try {
      const res = await fetch("/api/faucet", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ address }),
      });
      const body = await res.json();
      if (!res.ok || !body.ok) throw new Error(body.error ?? `faucet failed (${res.status})`);
      setStatus({ kind: "ok", message: `Faucet sent ${net.strike.symbol} + ${net.collateral.symbol}.` });
    } catch (err) {
      setStatus({ kind: "error", message: err instanceof Error ? err.message : String(err) });
    }
  }

  async function runTimeWarp() {
    setStatus({ kind: "busy", label: "Warping +30 days…" });
    try {
      const res = await fetch("/api/time-warp", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ days: 30 }),
      });
      const body = await res.json();
      if (!res.ok || !body.ok) throw new Error(body.error ?? `time-warp failed (${res.status})`);
      setStatus({ kind: "ok", message: "Fork clock advanced 30 days. Headroom should grow shortly." });
    } catch (err) {
      setStatus({ kind: "error", message: err instanceof Error ? err.message : String(err) });
    }
  }

  const busy = status.kind === "busy";

  return (
    <div style={styles.card}>
      <div style={styles.banner}>Mainnet Fork is local and not permanent. State resets when the fork restarts.</div>
      <div style={styles.row}>
        <button style={styles.button} disabled={busy} onClick={runFaucet}>
          {status.kind === "busy" && status.label.startsWith("Funding") ? "funding…" : "\u{1F4A7} Faucet"}
        </button>
        <button style={styles.button} disabled={busy} onClick={runTimeWarp}>
          {status.kind === "busy" && status.label.startsWith("Warping") ? "warping…" : "⏩ +30 days"}
        </button>
      </div>
      {status.kind === "ok" && <div style={styles.ok}>{status.message}</div>}
      {status.kind === "error" && <div style={styles.error}>{status.message}</div>}
    </div>
  );
}

const styles: Record<string, CSSProperties> = {
  card: {
    border: "1px solid var(--warn-border)",
    background: "var(--warn-bg)",
    borderRadius: "var(--radius)",
    padding: "1.25rem",
    marginTop: "2rem",
    display: "flex",
    flexDirection: "column",
    gap: "0.75rem",
  },
  banner: {
    fontSize: "0.85rem",
    color: "var(--warn)",
    fontWeight: 600,
  },
  row: {
    display: "flex",
    gap: "0.5rem",
  },
  button: {
    padding: "0.5rem 0.95rem",
    borderRadius: "10px",
    border: "1px solid var(--warn-border)",
    background: "var(--surface)",
    color: "var(--warn)",
    fontSize: "0.85rem",
    fontWeight: 600,
    cursor: "pointer",
  },
  ok: {
    fontSize: "0.82rem",
    color: "var(--success)",
  },
  error: {
    fontSize: "0.82rem",
    color: "var(--danger)",
  },
};
