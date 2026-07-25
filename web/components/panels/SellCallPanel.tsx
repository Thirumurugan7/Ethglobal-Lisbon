"use client";

import { formatUnits, maxUint256 } from "viem";
import { useAccount, useWriteContract } from "wagmi";
import type { NetworkConfig } from "@/config/networks";
import { coveredCallAppAbi, erc20Abi } from "@/lib/abis";
import { demoStrategy } from "@/lib/contracts";
import { TxStatus } from "../TxStatus";
import { ActionButton } from "./ActionButton";
import { formatError } from "./errors";
import { panelStyles as styles } from "./styles";
import { useNetworkGate } from "./useGate";

// SellCallPanel — the buyer pays premium and locks in the demo call.
// Requires ShipPanel's call leg to have shipped first (buy() reverts on an
// unshipped strategy hash).
export function SellCallPanel({ net }: { net: NetworkConfig }) {
  const { address } = useAccount();
  const { ready, disabledReason } = useNetworkGate(net);

  const approve = useWriteContract();
  const buy = useWriteContract();

  const strategy = address ? demoStrategy(net, address) : undefined;

  function doApprove() {
    approve.writeContract({
      address: net.strike.address,
      abi: erc20Abi,
      functionName: "approve",
      args: [net.addresses.coveredCall, maxUint256],
      chainId: net.chainId,
    });
  }

  function doBuy() {
    if (!strategy) return;
    buy.writeContract({
      address: net.addresses.coveredCall,
      abi: coveredCallAppAbi,
      functionName: "buy",
      args: [strategy],
      chainId: net.chainId,
    });
  }

  return (
    <div style={styles.card}>
      <h3 style={styles.h3}>Sell the call (collect premium)</h3>
      <p style={styles.hint}>
        Requires the call leg shipped first (panel 1). Pays premium in {net.strike.symbol} to the maker — in this
        single-wallet demo that&apos;s the same address, so it&apos;s a self-transfer.
      </p>

      {strategy && (
        <div style={styles.row}>
          <span style={styles.fact}>
            Notional: {formatUnits(strategy.notional, net.collateral.decimals)} {net.collateral.symbol}
          </span>
          <span style={styles.fact}>
            Strike: {formatUnits(strategy.strike, net.strike.decimals)} {net.strike.symbol}
          </span>
          <span style={styles.fact}>
            Premium: {formatUnits(strategy.premium, net.strike.decimals)} {net.strike.symbol}
          </span>
        </div>
      )}

      <div style={styles.row}>
        <ActionButton
          ready={ready}
          disabledReason={disabledReason}
          label={`Approve ${net.strike.symbol}`}
          onClick={doApprove}
          variant="secondary"
          busy={approve.isPending}
        />
        <ActionButton ready={ready} disabledReason={disabledReason} label="Buy (pay premium)" onClick={doBuy} busy={buy.isPending} />
      </div>

      {approve.error && <div style={styles.errorBox}>{formatError(approve.error)}</div>}
      <TxStatus hash={approve.data} net={net} />
      {buy.error && (
        <div style={styles.errorBox}>Buy failed — did you ship the call leg first (panel 1)? {formatError(buy.error)}</div>
      )}
      <TxStatus hash={buy.data} net={net} />
    </div>
  );
}
