"use client";

import { useState } from "react";
import { formatUnits, maxUint256, parseUnits } from "viem";
import { useAccount, useWriteContract } from "wagmi";
import type { NetworkConfig } from "@/config/networks";
import { coveredCallAppAbi, erc20Abi } from "@/lib/abis";
import { demoStrategy } from "@/lib/contracts";
import { TxStatus } from "../TxStatus";
import { ActionButton } from "./ActionButton";
import { formatError } from "./errors";
import { panelStyles as styles } from "./styles";
import { useNetworkGate } from "./useGate";

// ExercisePanel — pay strike, pull collateral out of the shipped call.
// Requires the call bought first (panel 2).
export function ExercisePanel({ net }: { net: NetworkConfig }) {
  const { address } = useAccount();
  const { ready, disabledReason } = useNetworkGate(net);

  const strategy = address ? demoStrategy(net, address) : undefined;
  const defaultAmount = strategy ? formatUnits(strategy.notional, net.collateral.decimals) : "";
  const [collateralOut, setCollateralOut] = useState("");

  const approve = useWriteContract();
  const exercise = useWriteContract();

  function doApprove() {
    approve.writeContract({
      address: net.strike.address,
      abi: erc20Abi,
      functionName: "approve",
      args: [net.addresses.coveredCall, maxUint256],
      chainId: net.chainId,
    });
  }

  function doExercise() {
    if (!strategy) return;
    let amount: bigint;
    try {
      amount = parseUnits(collateralOut || defaultAmount || "0", net.collateral.decimals);
    } catch {
      return;
    }
    exercise.writeContract({
      address: net.addresses.coveredCall,
      abi: coveredCallAppAbi,
      functionName: "exercise",
      args: [strategy, amount],
      chainId: net.chainId,
    });
  }

  return (
    <div style={styles.card}>
      <h3 style={styles.h3}>Exercise the call</h3>
      <p style={styles.hint}>Pay the strike to pull the collateral out. Requires the call to have been sold first.</p>

      <div style={styles.row}>
        <label style={styles.field}>
          Collateral out ({net.collateral.symbol})
          <input
            style={styles.input}
            placeholder={defaultAmount}
            value={collateralOut}
            onChange={(e) => setCollateralOut(e.target.value)}
          />
        </label>
      </div>

      <div style={styles.row}>
        <ActionButton
          ready={ready}
          disabledReason={disabledReason}
          label={`Approve ${net.strike.symbol}`}
          onClick={doApprove}
          variant="secondary"
          busy={approve.isPending}
        />
        <ActionButton ready={ready} disabledReason={disabledReason} label="Exercise" onClick={doExercise} busy={exercise.isPending} />
      </div>

      {approve.error && <div style={styles.errorBox}>{formatError(approve.error)}</div>}
      <TxStatus hash={approve.data} net={net} />
      {exercise.error && <div style={styles.errorBox}>{formatError(exercise.error)}</div>}
      <TxStatus hash={exercise.data} net={net} />
    </div>
  );
}
