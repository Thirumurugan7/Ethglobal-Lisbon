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
        <div style={styles.headRow}>
          <h2 style={styles.title}>Your Position</h2>
          <span style={styles.netBadge}>{network.name}</span>
        </div>
        <p style={{ margin: "0.5rem 0 0", color: "var(--muted)" }}>
          Connect a wallet to view your shared-collateral position.
        </p>
      </div>
    );
  }

  const reservedVal = reserved.data ?? BigInt(0);
  const headroomVal = headroom.data ?? BigInt(0);
  const total = reservedVal + headroomVal;
  const pct = total === BigInt(0) ? 0 : Number((reservedVal * BigInt(10_000)) / total) / 100;
  const cSym = network.collateral.symbol;
  const cDec = network.collateral.decimals;

  return (
    <div style={styles.card}>
      <div style={styles.headRow}>
        <div style={styles.titleWrap}>
          <span style={styles.liveDot} />
          <h2 style={styles.title}>Your Position</h2>
        </div>
        <span style={styles.netBadge}>{network.name}</span>
      </div>

      <div style={styles.tiles}>
        <Tile label={`Wallet ${cSym}`} value={fmt(collateralBalance.data, cDec)} accent />
        <Tile label={`Wallet ${network.strike.symbol}`} value={fmt(strikeBalance.data, network.strike.decimals)} />
        <Tile label="Reserved" value={fmt(reservedVal, cDec)} unit={cSym} />
        <Tile label="Free (headroom)" value={fmt(headroomVal, cDec)} unit={cSym} good />
      </div>

      <div style={styles.gaugeWrap}>
        <div style={styles.gaugeLabels}>
          <span style={styles.gaugeReserved}>■ Reserved {fmt(reservedVal, cDec)}</span>
          <span style={styles.gaugePct}>{pct.toFixed(1)}% committed</span>
          <span style={styles.gaugeFree}>Free {fmt(headroomVal, cDec)} ■</span>
        </div>
        <div style={styles.barTrack}>
          <div style={{ ...styles.barFill, width: `${pct}%` }} />
        </div>
        <div style={styles.gaugeCaption}>
          The guard blocks any withdrawal that would drop your wallet below the reserved amount.
        </div>
      </div>

      <div style={styles.meta}>
        <span style={styles.metaItem}>
          Shipped to call:{" "}
          <strong style={styles.metaStrong}>
            {fmt(shipped.data ? shipped.data[0] : undefined, cDec)} {cSym}
          </strong>
        </span>
        <span style={styles.metaDivider} />
        <span style={styles.metaItem}>
          Option tokens:{" "}
          <strong style={styles.metaStrong}>
            {hasOptionSeries ? fmt(optionSupply.data, optionDecimals.data ?? cDec) : "none yet"}
          </strong>
        </span>
      </div>
    </div>
  );
}

function Tile({ label, value, unit, accent, good }: { label: string; value: string; unit?: string; accent?: boolean; good?: boolean }) {
  return (
    <div style={{ ...styles.tile, ...(accent ? styles.tileAccent : null) }}>
      <div style={styles.tileLabel}>{label}</div>
      <div style={{ ...styles.tileValue, ...(good ? { color: "var(--success)" } : null) }}>
        {value}
        {unit ? <span style={styles.tileUnit}> {unit}</span> : null}
      </div>
    </div>
  );
}

const styles: Record<string, CSSProperties> = {
  card: {
    border: "1px solid var(--border)",
    borderRadius: "18px",
    padding: "1.5rem 1.6rem",
    background: "var(--surface)",
    boxShadow: "var(--shadow)",
  },
  headRow: { display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: "1.2rem" },
  titleWrap: { display: "flex", alignItems: "center", gap: "0.55rem" },
  liveDot: {
    width: "8px",
    height: "8px",
    borderRadius: "50%",
    background: "var(--success)",
    boxShadow: "0 0 0 3px color-mix(in srgb, var(--success) 25%, transparent)",
  },
  title: { fontSize: "1.05rem", fontWeight: 700, margin: 0 },
  netBadge: {
    fontSize: "0.72rem",
    fontWeight: 600,
    color: "var(--accent)",
    background: "var(--accent-soft)",
    borderRadius: "999px",
    padding: "0.25rem 0.7rem",
  },
  tiles: {
    display: "grid",
    gridTemplateColumns: "repeat(auto-fit, minmax(140px, 1fr))",
    gap: "0.7rem",
  },
  tile: {
    border: "1px solid var(--border)",
    borderRadius: "12px",
    padding: "0.85rem 0.95rem",
    background: "var(--surface-2)",
  },
  tileAccent: {
    background: "linear-gradient(160deg, var(--accent-soft), transparent)",
    borderColor: "color-mix(in srgb, var(--accent) 30%, var(--border))",
  },
  tileLabel: {
    fontSize: "0.7rem",
    color: "var(--faint)",
    textTransform: "uppercase",
    letterSpacing: "0.05em",
    fontWeight: 600,
  },
  tileValue: { fontSize: "1.4rem", fontWeight: 700, marginTop: "0.2rem", letterSpacing: "-0.02em" },
  tileUnit: { fontSize: "0.8rem", fontWeight: 600, color: "var(--muted)" },
  gaugeWrap: { marginTop: "1.4rem" },
  gaugeLabels: {
    display: "flex",
    justifyContent: "space-between",
    alignItems: "baseline",
    fontSize: "0.78rem",
    marginBottom: "0.45rem",
    gap: "0.5rem",
    flexWrap: "wrap",
  },
  gaugeReserved: { color: "var(--accent)", fontWeight: 600 },
  gaugeFree: { color: "var(--muted)", fontWeight: 600 },
  gaugePct: { color: "var(--text)", fontWeight: 700 },
  barTrack: {
    width: "100%",
    height: "18px",
    borderRadius: "999px",
    background: "var(--surface-2)",
    border: "1px solid var(--border)",
    overflow: "hidden",
  },
  barFill: {
    height: "100%",
    background: "linear-gradient(90deg, var(--accent), var(--accent-2))",
    borderRadius: "999px",
    transition: "width 350ms ease",
  },
  gaugeCaption: { fontSize: "0.76rem", color: "var(--faint)", marginTop: "0.5rem" },
  meta: {
    display: "flex",
    alignItems: "center",
    gap: "1rem",
    marginTop: "1.4rem",
    paddingTop: "1rem",
    borderTop: "1px solid var(--border)",
    fontSize: "0.82rem",
    color: "var(--muted)",
    flexWrap: "wrap",
  },
  metaItem: {},
  metaStrong: { color: "var(--text)" },
  metaDivider: { width: "1px", height: "1rem", background: "var(--border)" },
};
