"use client";

import { useState } from "react";
import { parseUnits } from "viem";
import { useAccount, useWriteContract } from "wagmi";
import type { NetworkConfig } from "@/config/networks";
import { takerHarnessAbi } from "@/lib/abis";
import { demoXycStrategy } from "@/lib/contracts";
import { TxStatus } from "../TxStatus";
import { ActionButton } from "./ActionButton";
import { formatError, isHeadroomRevert } from "./errors";
import { panelStyles as styles } from "./styles";
import { useNetworkGate } from "./useGate";

// TradeAmmPanel — calls the pre-deployed TakerHarness, which pulls liquidity
// out of the GuardedXYC pool through Aqua. The SolvencyGuard polices this:
// an over-pull beyond the maker's headroom reverts with InsufficientHeadroom,
// which this panel renders as a designed success, not a raw error.
export function TradeAmmPanel({ net }: { net: NetworkConfig }) {
  const { address } = useAccount();
  const { ready, disabledReason } = useNetworkGate(net);

  const [amountOut, setAmountOut] = useState("0.1");
  const [amountInMax, setAmountInMax] = useState("5000");

  const swap = useWriteContract();

  function doSwap() {
    if (!address) return;
    const strategy = demoXycStrategy(net, address);
    let out: bigint;
    let inMax: bigint;
    try {
      out = parseUnits(amountOut || "0", net.collateral.decimals);
      inMax = parseUnits(amountInMax || "0", net.strike.decimals);
    } catch {
      return;
    }
    // Pull collateral OUT, pay strike IN. token0/token1 are sorted by address,
    // so which side collateral lands on differs per network (fork vs Sepolia).
    // swapExactOut with zeroForOne=false takes token1 in / gives token0 out;
    // pick the direction that outputs collateral regardless of the sort.
    const zeroForOne = strategy.token1.toLowerCase() === net.collateral.address.toLowerCase();
    swap.writeContract({
      address: net.addresses.uiTaker,
      abi: takerHarnessAbi,
      functionName: "swapOut",
      args: [net.addresses.guardedXyc, strategy, zeroForOne, out, inMax],
      chainId: net.chainId,
    });
  }

  const blocked = swap.error ? isHeadroomRevert(swap.error) : false;

  return (
    <div style={styles.card}>
      <h3 style={styles.h3}>3. Trade the AMM (guard demo)</h3>
      <p style={styles.hint}>
        Prereqs: ship the <strong>AMM leg</strong> (panel 1) and <strong>Fund demo taker</strong> (step 0). Pulls{" "}
        {net.collateral.symbol} out of the GuardedXYC pool via the demo taker; the taker pays {net.strike.symbol} in
        (keep max-in above the pool price). Pull more than your headroom to see the SolvencyGuard block it.
      </p>

      <div style={styles.row}>
        <label style={styles.field}>
          Amount out ({net.collateral.symbol})
          <input style={styles.input} value={amountOut} onChange={(e) => setAmountOut(e.target.value)} />
        </label>
        <label style={styles.field}>
          Max amount in ({net.strike.symbol})
          <input style={styles.input} value={amountInMax} onChange={(e) => setAmountInMax(e.target.value)} />
        </label>
      </div>

      <div style={styles.row}>
        <ActionButton ready={ready} disabledReason={disabledReason} label="Swap out" onClick={doSwap} busy={swap.isPending} />
      </div>

      {swap.error && blocked && (
        <div style={styles.successBox}>
          🛡 Guard blocked it — as designed
          <div style={{ marginTop: "0.25rem", fontWeight: 400 }}>
            The SolvencyGuard reverted this pull because it would exceed the maker&apos;s reserved headroom. Shared
            collateral stays solvent.
          </div>
        </div>
      )}
      {swap.error && !blocked && <div style={styles.errorBox}>{formatError(swap.error)}</div>}
      <TxStatus hash={swap.data} net={net} />
    </div>
  );
}
