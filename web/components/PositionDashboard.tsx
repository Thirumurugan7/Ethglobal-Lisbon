"use client";

import type { CSSProperties } from "react";
import { formatUnits } from "viem";
import { useAccount, useReadContract } from "wagmi";
import type { NetworkConfig } from "@/config/networks";
import {
  demoStrategyHash,
  readErc20Balance,
  readErc20Decimals,
  readHeadroom,
  readOptionSupply,
  readOptionTokenOf,
  readRawBalances,
  readTotalReserved,
} from "@/lib/contracts";

const REFRESH_MS = 4000;
const ZERO_ADDRESS = "0x0000000000000000000000000000000000000000" as const;
const ZERO_HASH = `0x${"0".repeat(64)}` as const;

function fmt(value: bigint | undefined, decimals: number, maxFrac = 4): string {
  if (value === undefined) return "-";
  const [whole, frac] = formatUnits(value, decimals).split(".");
  if (!frac) return whole;
  const trimmed = frac.slice(0, maxFrac).replace(/0+$/, "");
  return trimmed ? `${whole}.${trimmed}` : whole;
}

export function PositionDashboard({ network }: { network: NetworkConfig }) {
  const { address, isConnected } = useAccount();
  const maker = address ?? ZERO_ADDRESS;
  const enabled = isConnected && !!address;

  const collateralBalance = useReadContract({
    ...readErc20Balance(network.collateral.address, maker),
    chainId: network.chainId,
    query: { enabled, refetchInterval: REFRESH_MS },
  });

  const strikeBalance = useReadContract({
    ...readErc20Balance(network.strike.address, maker),
    chainId: network.chainId,
    query: { enabled, refetchInterval: REFRESH_MS },
  });

  const reserved = useReadContract({
    ...readTotalReserved(network, maker),
    chainId: network.chainId,
    query: { enabled, refetchInterval: REFRESH_MS },
  });

  const headroom = useReadContract({
    ...readHeadroom(network, maker),
    chainId: network.chainId,
    query: { enabled, refetchInterval: REFRESH_MS },
  });

  const demoHash = address ? demoStrategyHash(network, address) : ZERO_HASH;

  const shipped = useReadContract({
    ...readRawBalances(network, network.addresses.coveredCall, demoHash, network.collateral.address, maker),
    chainId: network.chainId,
    query: { enabled, refetchInterval: REFRESH_MS },
  });

  const optionToken = useReadContract({
    ...readOptionTokenOf(network, demoHash),
    chainId: network.chainId,
    query: { enabled, refetchInterval: REFRESH_MS },
  });

  const hasOptionSeries = !!optionToken.data && optionToken.data.toLowerCase() !== ZERO_ADDRESS;

  const optionDecimals = useReadContract({
    ...readErc20Decimals((optionToken.data ?? ZERO_ADDRESS) as `0x${string}`),
    chainId: network.chainId,
    query: { enabled: hasOptionSeries, refetchInterval: REFRESH_MS },
  });

  const optionSupply = useReadContract({
    ...readOptionSupply((optionToken.data ?? ZERO_ADDRESS) as `0x${string}`),
    chainId: network.chainId,
    query: { enabled: hasOptionSeries, refetchInterval: REFRESH_MS },
  });

  if (!enabled) {
    return (
      <div style={styles.card}>
        <p style={{ margin: 0, color: "var(--muted)" }}>
          Connect a wallet to view your shared-collateral position on {network.name}.
        </p>
      </div>
    );
  }

  const reservedVal = reserved.data ?? BigInt(0);
  const headroomVal = headroom.data ?? BigInt(0);
  const total = reservedVal + headroomVal;
  const pct = total === BigInt(0) ? 0 : Number((reservedVal * BigInt(10_000)) / total) / 100;

  return (
    <div style={styles.card}>
      <h2 style={styles.h2}>Position — {network.name}</h2>

      <div style={styles.grid}>
        <Stat label={`Wallet ${network.collateral.symbol}`} value={fmt(collateralBalance.data, network.collateral.decimals)} />
        <Stat label={`Wallet ${network.strike.symbol}`} value={fmt(strikeBalance.data, network.strike.decimals)} />
        <Stat label="Reserved" value={`${fmt(reservedVal, network.collateral.decimals)} ${network.collateral.symbol}`} />
        <Stat label="Headroom" value={`${fmt(headroomVal, network.collateral.decimals)} ${network.collateral.symbol}`} />
      </div>

      <div style={{ marginTop: "1.5rem" }}>
        <div style={styles.barLabel}>
          <span>
            Reserved {fmt(reservedVal, network.collateral.decimals)} {network.collateral.symbol}
          </span>
          <span>
            Headroom {fmt(headroomVal, network.collateral.decimals)} {network.collateral.symbol}
          </span>
        </div>
        <div style={styles.barTrack}>
          <div style={{ ...styles.barFill, width: `${pct}%` }} />
        </div>
        <div style={{ fontSize: "0.8rem", color: "var(--muted)", marginTop: "0.35rem" }}>
          {pct.toFixed(1)}% of shared collateral reserved
        </div>
      </div>

      <div style={{ marginTop: "1.5rem" }}>
        <h3 style={styles.h3}>Demo option series</h3>
        {hasOptionSeries ? (
          <Stat
            label="Option tokens outstanding"
            value={fmt(optionSupply.data, optionDecimals.data ?? network.collateral.decimals)}
          />
        ) : (
          <p style={{ margin: 0, color: "var(--faint)", fontSize: "0.9rem" }}>No option series minted yet for the demo strategy.</p>
        )}
      </div>

      <div style={{ marginTop: "1rem", fontSize: "0.8rem", color: "var(--faint)" }}>
        Shipped to CoveredCall (demo strategy): {fmt(shipped.data ? shipped.data[0] : undefined, network.collateral.decimals)}{" "}
        {network.collateral.symbol}
      </div>
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <div style={styles.statLabel}>{label}</div>
      <div style={styles.statValue}>{value}</div>
    </div>
  );
}

const styles: Record<string, CSSProperties> = {
  card: {
    border: "1px solid var(--border)",
    borderRadius: "var(--radius)",
    padding: "1.75rem",
    background: "var(--surface)",
    boxShadow: "var(--shadow)",
  },
  h2: {
    margin: "0 0 1.25rem 0",
    fontSize: "1.15rem",
    fontWeight: 700,
  },
  h3: {
    margin: "0 0 0.5rem 0",
    fontSize: "0.95rem",
    color: "var(--muted)",
  },
  grid: {
    display: "grid",
    gridTemplateColumns: "repeat(auto-fit, minmax(130px, 1fr))",
    gap: "1rem",
  },
  statLabel: {
    fontSize: "0.7rem",
    color: "var(--faint)",
    textTransform: "uppercase",
    letterSpacing: "0.05em",
    fontWeight: 600,
  },
  statValue: {
    fontSize: "1.35rem",
    fontWeight: 700,
    marginTop: "0.15rem",
    letterSpacing: "-0.01em",
  },
  barLabel: {
    display: "flex",
    justifyContent: "space-between",
    fontSize: "0.8rem",
    color: "var(--muted)",
    marginBottom: "0.4rem",
  },
  barTrack: {
    width: "100%",
    height: "16px",
    borderRadius: "999px",
    background: "var(--surface-2)",
    border: "1px solid var(--border)",
    overflow: "hidden",
  },
  barFill: {
    height: "100%",
    background: "linear-gradient(90deg, var(--accent), var(--accent-2))",
    borderRadius: "999px",
    transition: "width 300ms ease",
  },
};
