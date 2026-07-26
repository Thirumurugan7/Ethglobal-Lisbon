"use client";

import { useState } from "react";
import { formatUnits, maxUint256, parseUnits } from "viem";
import { useAccount, useReadContract, useWriteContract } from "wagmi";
import type { NetworkConfig } from "@/config/networks";
import { erc20Abi, tokenizedCoveredCallAppAbi } from "@/lib/abis";
import {
  demoStrategy,
  demoStrategyHash,
  readErc20Balance,
  readErc20Decimals,
  readOptionSupply,
  readOptionTokenOf,
} from "@/lib/contracts";
import { TxStatus } from "../TxStatus";
import { ActionButton } from "./ActionButton";
import { formatError } from "./errors";
import { panelStyles as styles } from "./styles";
import { useNetworkGate } from "./useGate";

const ZERO_ADDRESS = "0x0000000000000000000000000000000000000000" as const;
const ZERO_HASH = `0x${"0".repeat(64)}` as const;

// BuyOptionPanel, minimal by design (YAGNI). Shows the tokenized option
// series minted by panel 5 (address, total supply, wallet balance) and an
// optional direct-exercise button. The proven secondary market for reselling
// this ERC-20 option is the SwapVM sub-project, this panel doesn't
// reimplement a market.
export function BuyOptionPanel({ net }: { net: NetworkConfig }) {
  const { address } = useAccount();
  const { ready, disabledReason } = useNetworkGate(net);
  const maker = address ?? ZERO_ADDRESS;

  const hash = address ? demoStrategyHash(net, address) : ZERO_HASH;
  const strategy = address ? demoStrategy(net, address) : undefined;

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

  const optionSupply = useReadContract({
    ...readOptionSupply((optionToken.data ?? ZERO_ADDRESS) as `0x${string}`),
    chainId: net.chainId,
    query: { enabled: hasOptionSeries, refetchInterval: 4000 },
  });

  const optionBalance = useReadContract({
    ...readErc20Balance((optionToken.data ?? ZERO_ADDRESS) as `0x${string}`, maker),
    chainId: net.chainId,
    query: { enabled: hasOptionSeries && !!address, refetchInterval: 4000 },
  });

  const decimals = optionDecimals.data ?? net.collateral.decimals;

  const [amount, setAmount] = useState("");
  const approve = useWriteContract();
  const exercise = useWriteContract();

  function doApprove() {
    approve.writeContract({
      address: net.strike.address,
      abi: erc20Abi,
      functionName: "approve",
      args: [net.addresses.tokenizedCall, maxUint256],
      chainId: net.chainId,
    });
  }

  function doExercise() {
    if (!strategy) return;
    let amt: bigint;
    try {
      amt = parseUnits(amount || "0", decimals);
    } catch {
      return;
    }
    exercise.writeContract({
      address: net.addresses.tokenizedCall,
      abi: tokenizedCoveredCallAppAbi,
      functionName: "exercise",
      args: [strategy, amt],
      chainId: net.chainId,
    });
  }

  return (
    <div style={styles.card}>
      <h3 style={styles.h3}>Hold / exercise the option token</h3>
      {hasOptionSeries ? (
        <>
          <p style={styles.hint}>
            Option token: {optionToken.data}. It&apos;s a transferable, resellable ERC-20. The SwapVM secondary
            market handles trading it. This panel just reads balances and can exercise directly.
          </p>
          <div style={styles.row}>
            <span style={styles.fact}>Total supply: {formatUnits(optionSupply.data ?? BigInt(0), decimals)}</span>
            <span style={styles.fact}>Your balance: {formatUnits(optionBalance.data ?? BigInt(0), decimals)}</span>
          </div>
          <div style={styles.row}>
            <label style={styles.field}>
              Amount to exercise
              <input style={styles.input} value={amount} onChange={(e) => setAmount(e.target.value)} />
            </label>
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
        </>
      ) : (
        <p style={styles.hint}>No option series minted yet. Use &ldquo;Tokenize + sell&rdquo; above first.</p>
      )}
    </div>
  );
}
