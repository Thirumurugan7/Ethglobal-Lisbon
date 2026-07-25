"use client";

import type { CSSProperties } from "react";
import { parseUnits } from "viem";
import { useAccount, useWriteContract } from "wagmi";
import type { NetworkConfig } from "@/config/networks";
import { erc20Abi } from "@/lib/abis";
import { resetDemoSalt } from "@/lib/contracts";
import { TxStatus } from "./TxStatus";

// Renders only on Sepolia (public testnet): the mock sWETH / sUSDC are
// deploy-once tokens with a public mint(). This is the Sepolia "faucet" — you
// must hold real tokens in your wallet before shipping/selling, because Aqua's
// ship() allocates a *virtual* balance and the SolvencyGuard checks your REAL
// balanceOf. Without minting, the dashboard reads 0 and buy()/exercise() revert
// on the premium/strike transfer. On the fork this is replaced by ForkControls.
const COLLATERAL_MINT = "100"; // e.g. 100 sWETH
const STRIKE_MINT = "500000"; // e.g. 500,000 sUSDC
const TAKER_COLLATERAL = "100"; // sWETH to the demo taker (for swapIn)
const TAKER_STRIKE = "1000000"; // sUSDC to the demo taker (to pay swapOut input)

export function MintControls({ net }: { net: NetworkConfig }) {
  const { address } = useAccount();
  const mintCollateral = useWriteContract();
  const mintStrike = useWriteContract();
  const fundTakerC = useWriteContract();
  const fundTakerS = useWriteContract();

  if (net.isFork) return null;

  function doMintCollateral() {
    if (!address) return;
    mintCollateral.writeContract({
      address: net.collateral.address,
      abi: erc20Abi,
      functionName: "mint",
      args: [address, parseUnits(COLLATERAL_MINT, net.collateral.decimals)],
      chainId: net.chainId,
    });
  }

  function doMintStrike() {
    if (!address) return;
    mintStrike.writeContract({
      address: net.strike.address,
      abi: erc20Abi,
      functionName: "mint",
      args: [address, parseUnits(STRIKE_MINT, net.strike.decimals)],
      chainId: net.chainId,
    });
  }

  function doFundTaker() {
    fundTakerC.writeContract({
      address: net.collateral.address,
      abi: erc20Abi,
      functionName: "mint",
      args: [net.addresses.uiTaker, parseUnits(TAKER_COLLATERAL, net.collateral.decimals)],
      chainId: net.chainId,
    });
    fundTakerS.writeContract({
      address: net.strike.address,
      abi: erc20Abi,
      functionName: "mint",
      args: [net.addresses.uiTaker, parseUnits(TAKER_STRIKE, net.strike.decimals)],
      chainId: net.chainId,
    });
  }

  return (
    <div style={styles.card}>
      <div style={styles.banner}>
        Step 0 — mint test tokens. These are public-mint mock tokens; you must hold real {net.collateral.symbol} /{" "}
        {net.strike.symbol} before shipping (Aqua ships a virtual balance, the guard checks your real balance).
      </div>
      <div style={styles.row}>
        <button style={styles.button} disabled={!address || mintCollateral.isPending} onClick={doMintCollateral}>
          {mintCollateral.isPending ? "minting…" : `Mint ${COLLATERAL_MINT} ${net.collateral.symbol}`}
        </button>
        <button style={styles.button} disabled={!address || mintStrike.isPending} onClick={doMintStrike}>
          {mintStrike.isPending ? "minting…" : `Mint ${STRIKE_MINT} ${net.strike.symbol}`}
        </button>
      </div>
      {mintCollateral.error && <div style={styles.error}>{mintCollateral.error.message}</div>}
      <TxStatus hash={mintCollateral.data} net={net} />
      {mintStrike.error && <div style={styles.error}>{mintStrike.error.message}</div>}
      <TxStatus hash={mintStrike.data} net={net} />

      <div style={styles.banner}>
        For the AMM panel (3): fund the demo taker so it can pay for swaps. Two txs — {net.collateral.symbol} +{" "}
        {net.strike.symbol} to the UITaker.
      </div>
      <div style={styles.row}>
        <button
          style={styles.button}
          disabled={!address || fundTakerC.isPending || fundTakerS.isPending}
          onClick={doFundTaker}
        >
          {fundTakerC.isPending || fundTakerS.isPending ? "funding…" : "Fund demo taker"}
        </button>
      </div>
      {fundTakerC.error && <div style={styles.error}>{fundTakerC.error.message}</div>}
      <TxStatus hash={fundTakerC.data} net={net} />
      {fundTakerS.error && <div style={styles.error}>{fundTakerS.error.message}</div>}
      <TxStatus hash={fundTakerS.data} net={net} />

      <div style={styles.banner}>
        Each option/AMM identity can be run through its lifecycle once (Aqua strategies are immutable). Start a fresh,
        collision-free demo identity anytime:
      </div>
      <div style={styles.row}>
        <button
          style={styles.button}
          onClick={() => {
            resetDemoSalt();
            window.location.reload();
          }}
        >
          ↺ New position (fresh identity)
        </button>
      </div>
    </div>
  );
}

const styles: Record<string, CSSProperties> = {
  card: {
    border: "1px solid var(--info-border)",
    background: "var(--info-bg)",
    borderRadius: "var(--radius)",
    padding: "1.25rem",
    marginBottom: "1.5rem",
    display: "flex",
    flexDirection: "column",
    gap: "0.75rem",
  },
  banner: { fontSize: "0.85rem", color: "var(--info)", fontWeight: 600, lineHeight: 1.5 },
  row: { display: "flex", gap: "0.5rem", flexWrap: "wrap" },
  button: {
    padding: "0.5rem 0.95rem",
    borderRadius: "10px",
    border: "1px solid var(--accent)",
    background: "var(--surface)",
    color: "var(--accent)",
    fontSize: "0.85rem",
    fontWeight: 600,
    cursor: "pointer",
  },
  error: { fontSize: "0.82rem", color: "var(--danger)", wordBreak: "break-word" },
};
