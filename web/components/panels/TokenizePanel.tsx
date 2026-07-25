"use client";

import { formatUnits, maxUint256 } from "viem";
import { useAccount, useReadContract, useWriteContract } from "wagmi";
import type { NetworkConfig } from "@/config/networks";
import { erc20Abi, iAquaAbi, tokenizedCoveredCallAppAbi } from "@/lib/abis";
import {
  demoStrategy,
  demoStrategyHash,
  encodeCallStrategy,
  readErc20Balance,
  readErc20Decimals,
  readOptionTokenOf,
} from "@/lib/contracts";
import { TxStatus } from "../TxStatus";
import { ActionButton } from "./ActionButton";
import { formatError } from "./errors";
import { panelStyles as styles } from "./styles";
import { useNetworkGate } from "./useGate";

const ZERO_ADDRESS = "0x0000000000000000000000000000000000000000" as const;
const ZERO_HASH = `0x${"0".repeat(64)}` as const;

// TokenizePanel — ships the demo strategy to TokenizedCoveredCallApp, then
// buys it (which mints the ERC-20 OptionToken instead of an internal
// position). Reads optionTokenOf(demoStrategyHash) to show the minted series.
export function TokenizePanel({ net }: { net: NetworkConfig }) {
  const { address } = useAccount();
  const { ready, disabledReason } = useNetworkGate(net);
  const maker = address ?? ZERO_ADDRESS;

  const strategy = address ? demoStrategy(net, address) : undefined;
  const hash = address ? demoStrategyHash(net, address) : ZERO_HASH;

  const approve = useWriteContract();
  const approveStrike = useWriteContract();
  const ship = useWriteContract();
  const buy = useWriteContract();

  const optionToken = useReadContract({
    ...readOptionTokenOf(net, hash),
    chainId: net.chainId,
    query: { enabled: !!address, refetchInterval: 4000 },
  });

  const hasOptionSeries = !!optionToken.data && optionToken.data.toLowerCase() !== ZERO_ADDRESS;

  const optionDecimals = useReadContract({
    ...readErc20Decimals((optionToken.data ?? ZERO_ADDRESS) as `0x${string}`),
    chainId: net.chainId,
    query: { enabled: hasOptionSeries },
  });

  const optionBalance = useReadContract({
    ...readErc20Balance((optionToken.data ?? ZERO_ADDRESS) as `0x${string}`, maker),
    chainId: net.chainId,
    query: { enabled: hasOptionSeries && !!address, refetchInterval: 4000 },
  });

  function doApprove() {
    approve.writeContract({
      address: net.collateral.address,
      abi: erc20Abi,
      functionName: "approve",
      args: [net.addresses.aqua, maxUint256],
      chainId: net.chainId,
    });
  }

  function doApproveStrike() {
    approveStrike.writeContract({
      address: net.strike.address,
      abi: erc20Abi,
      functionName: "approve",
      args: [net.addresses.tokenizedCall, maxUint256],
      chainId: net.chainId,
    });
  }

  function doShip() {
    if (!strategy) return;
    ship.writeContract({
      address: net.addresses.aqua,
      abi: iAquaAbi,
      functionName: "ship",
      // Ship BOTH tokens (strike amount 0) so the strike asset is registered —
      // exercise() pushes the strike through Aqua and reverts otherwise.
      args: [
        net.addresses.tokenizedCall,
        encodeCallStrategy(strategy),
        [net.collateral.address, net.strike.address],
        [strategy.notional, BigInt(0)],
      ],
      chainId: net.chainId,
    });
  }

  function doBuy() {
    if (!strategy) return;
    buy.writeContract({
      address: net.addresses.tokenizedCall,
      abi: tokenizedCoveredCallAppAbi,
      functionName: "buy",
      args: [strategy],
      chainId: net.chainId,
    });
  }

  return (
    <div style={styles.card}>
      <h3 style={styles.h3}>Tokenize + sell (mint the option token)</h3>
      <p style={styles.hint}>
        Four steps in order: allow the two tokens, allocate the collateral, then mint. The last button issues the
        option as a tradeable ERC-20.
      </p>

      <div style={styles.row}>
        <ActionButton
          ready={ready}
          disabledReason={disabledReason}
          label={`1 · Approve ${net.collateral.symbol}`}
          onClick={doApprove}
          variant="secondary"
          busy={approve.isPending}
        />
        <ActionButton
          ready={ready}
          disabledReason={disabledReason}
          label="2 · Ship collateral"
          onClick={doShip}
          variant="secondary"
          busy={ship.isPending}
        />
        <ActionButton
          ready={ready}
          disabledReason={disabledReason}
          label={`3 · Approve ${net.strike.symbol}`}
          onClick={doApproveStrike}
          variant="secondary"
          busy={approveStrike.isPending}
        />
        <ActionButton ready={ready} disabledReason={disabledReason} label="4 · Mint the option token" onClick={doBuy} busy={buy.isPending} />
      </div>

      {approve.error && <div style={styles.errorBox}>{formatError(approve.error)}</div>}
      <TxStatus hash={approve.data} net={net} />
      {approveStrike.error && <div style={styles.errorBox}>{formatError(approveStrike.error)}</div>}
      <TxStatus hash={approveStrike.data} net={net} />
      {ship.error && <div style={styles.errorBox}>{formatError(ship.error)}</div>}
      <TxStatus hash={ship.data} net={net} />
      {buy.error && <div style={styles.errorBox}>{formatError(buy.error)}</div>}
      <TxStatus hash={buy.data} net={net} />

      {hasOptionSeries && (
        <div style={styles.row}>
          <span style={styles.fact}>Option token: {optionToken.data}</span>
          <span style={styles.fact}>
            Your balance: {formatUnits(optionBalance.data ?? BigInt(0), optionDecimals.data ?? net.collateral.decimals)}
          </span>
        </div>
      )}
    </div>
  );
}
