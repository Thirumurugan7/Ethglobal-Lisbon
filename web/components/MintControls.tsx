"use client";

import type { CSSProperties } from "react";
import { parseUnits } from "viem";
import { useAccount, useWriteContract } from "wagmi";
import type { NetworkConfig } from "@/config/networks";
import { erc20Abi } from "@/lib/abis";
import { resetDemoSalt } from "@/lib/contracts";
import { TxStatus } from "./TxStatus";

// Renders only on Sepolia (public testnet): the mock sWETH / sUSDC are
// deploy-once tokens with a public mint(). This is the Sepolia "faucet", you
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
    <div style={styles.wrap}>
      <div style={styles.group}>
        <div style={styles.label}>1 · Wallet tokens</div>
        <p style={styles.desc}>
          Public-mint test tokens. You must hold real {net.collateral.symbol} and {net.strike.symbol} before shipping.
          Aqua allocates a virtual balance, but the guard checks your real balance.
        </p>
        <div style={styles.row}>
          <button style={styles.button} disabled={!address || mintCollateral.isPending} onClick={doMintCollateral}>
            {mintCollateral.isPending ? "minting…" : `Mint ${COLLATERAL_MINT} ${net.collateral.symbol}`}
          </button>
          <button style={styles.button} disabled={!address || mintStrike.isPending} onClick={doMintStrike}>
            {mintStrike.isPending ? "minting…" : `Mint ${STRIKE_MINT} ${net.strike.symbol}`}
          </button>
        </div>
        {mintCollateral.error && <div style={styles.error}>{mintCollateral.error.message}</div>}
        <TxStatus hash={mintCollateral.data} net={net} label={`Mint ${net.collateral.symbol}`} />
        {mintStrike.error && <div style={styles.error}>{mintStrike.error.message}</div>}
        <TxStatus hash={mintStrike.data} net={net} label={`Mint ${net.strike.symbol}`} />
      </div>

      <div style={styles.group}>
        <div style={styles.label}>2 · Demo taker (for the AMM)</div>
        <p style={styles.desc}>
          Funds the stand-in counterparty so it can pay for swaps against your pool. Only needed for the Guarded AMM.
        </p>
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
        <TxStatus hash={fundTakerC.data} net={net} label="Fund taker collateral" />
        {fundTakerS.error && <div style={styles.error}>{fundTakerS.error.message}</div>}
        <TxStatus hash={fundTakerS.data} net={net} label="Fund taker cash" />
      </div>

      <div style={styles.group}>
        <div style={styles.label}>Reset</div>
        <p style={styles.desc}>
          Each option/AMM identity runs through its lifecycle once (Aqua strategies are immutable). Start a fresh,
          collision-free identity anytime.
        </p>
        <div style={styles.row}>
          <button
            style={styles.buttonGhost}
            onClick={() => {
              resetDemoSalt();
              window.location.reload();
            }}
          >
            ↺ New position (fresh identity)
          </button>
        </div>
      </div>
    </div>
  );
}

const styles: Record<string, CSSProperties> = {
  wrap: { display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(260px, 1fr))", gap: "1.25rem" },
  group: { display: "flex", flexDirection: "column", gap: "0.5rem" },
  label: {
    fontSize: "0.72rem",
    fontWeight: 700,
    letterSpacing: "0.04em",
    textTransform: "uppercase",
    color: "var(--muted)",
  },
  desc: { fontSize: "0.8rem", color: "var(--muted)", lineHeight: 1.5, margin: 0 },
  row: { display: "flex", gap: "0.5rem", flexWrap: "wrap", marginTop: "0.15rem" },
  button: {
    padding: "0.5rem 0.9rem",
    borderRadius: "10px",
    border: "1px solid var(--accent)",
    background: "var(--accent-soft)",
    color: "var(--accent)",
    fontSize: "0.83rem",
    fontWeight: 600,
    cursor: "pointer",
  },
  buttonGhost: {
    padding: "0.5rem 0.9rem",
    borderRadius: "10px",
    border: "1px solid var(--border-strong)",
    background: "var(--surface)",
    color: "var(--text)",
    fontSize: "0.83rem",
    fontWeight: 600,
    cursor: "pointer",
  },
  error: { fontSize: "0.82rem", color: "var(--danger)", wordBreak: "break-word" },
};
