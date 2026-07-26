"use client";

import { useState } from "react";
import { maxUint256 } from "viem";
import { useAccount, useWriteContract } from "wagmi";
import type { NetworkConfig } from "@/config/networks";
import { erc20Abi, iAquaAbi } from "@/lib/abis";
import {
  demoStrategy,
  demoXycSeedAmounts,
  demoXycStrategy,
  encodeCallStrategy,
  encodeXycStrategy,
} from "@/lib/contracts";
import { TxStatus } from "../TxStatus";
import { ActionButton } from "./ActionButton";
import { panelStyles as styles } from "./styles";
import { useNetworkGate } from "./useGate";

type Leg = "call" | "amm";

// ShipPanel, the maker seeds shared collateral into a strategy app via
// AQUA.ship(). Two legs: the CoveredCall demo strategy (feeds
// PositionDashboard's reads) or the GuardedXYC AMM pool.
export function ShipPanel({ net, only }: { net: NetworkConfig; only?: Leg }) {
  const { address } = useAccount();
  const { ready, disabledReason } = useNetworkGate(net);
  const [leg, setLeg] = useState<Leg>(only ?? "call");

  const approveCollateral = useWriteContract();
  const approveStrike = useWriteContract();
  const ship = useWriteContract();

  function doApproveCollateral() {
    approveCollateral.writeContract({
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
      args: [net.addresses.aqua, maxUint256],
      chainId: net.chainId,
    });
  }

  function doShip() {
    if (!address) return;
    if (leg === "call") {
      const strategy = demoStrategy(net, address);
      ship.writeContract({
        address: net.addresses.aqua,
        abi: iAquaAbi,
        functionName: "ship",
        // Ship BOTH tokens (strike amount 0) so the strike asset is a registered
        // token in the strategy, otherwise exercise() reverts when it routes the
        // strike payment through Aqua (PushToNonActiveStrategyPrevented).
        args: [
          net.addresses.coveredCall,
          encodeCallStrategy(strategy),
          [net.collateral.address, net.strike.address],
          [strategy.notional, BigInt(0)],
        ],
        chainId: net.chainId,
      });
    } else {
      const strategy = demoXycStrategy(net, address);
      const [amt0, amt1] = demoXycSeedAmounts(net);
      ship.writeContract({
        address: net.addresses.aqua,
        abi: iAquaAbi,
        functionName: "ship",
        args: [net.addresses.guardedXyc, encodeXycStrategy(strategy), [strategy.token0, strategy.token1], [amt0, amt1]],
        chainId: net.chainId,
      });
    }
  }

  return (
    <div style={styles.card}>
      <h3 style={styles.h3}>
        {only === "call" ? "Ship the call collateral" : only === "amm" ? "Ship the AMM liquidity" : "Ship collateral"}
      </h3>
      <p style={styles.hint}>
        {only === "amm"
          ? "Seed the AMM pool with coins and cash. Tokens stay in your wallet; this only allocates them."
          : "Back the option with coins. Tokens stay in your wallet; this only allocates them."}
      </p>

      {!only && (
        <div style={styles.row}>
          <label>
            <input type="radio" checked={leg === "call"} onChange={() => setLeg("call")} /> Call leg (CoveredCall)
          </label>
          <label>
            <input type="radio" checked={leg === "amm"} onChange={() => setLeg("amm")} /> AMM leg (GuardedXYC)
          </label>
        </div>
      )}

      <div style={styles.row}>
        <ActionButton
          ready={ready}
          disabledReason={disabledReason}
          label={`Approve ${net.collateral.symbol}`}
          onClick={doApproveCollateral}
          variant="secondary"
          busy={approveCollateral.isPending}
        />
        {leg === "amm" && (
          <ActionButton
            ready={ready}
            disabledReason={disabledReason}
            label={`Approve ${net.strike.symbol}`}
            onClick={doApproveStrike}
            variant="secondary"
            busy={approveStrike.isPending}
          />
        )}
        <ActionButton
          ready={ready}
          disabledReason={disabledReason}
          label={leg === "call" ? "Ship call leg" : "Ship AMM leg"}
          onClick={doShip}
          busy={ship.isPending}
        />
      </div>

      {approveCollateral.error && <div style={styles.errorBox}>{approveCollateral.error.message}</div>}
      <TxStatus hash={approveCollateral.data} net={net} />
      {leg === "amm" && (
        <>
          {approveStrike.error && <div style={styles.errorBox}>{approveStrike.error.message}</div>}
          <TxStatus hash={approveStrike.data} net={net} />
        </>
      )}
      {ship.error && <div style={styles.errorBox}>{ship.error.message}</div>}
      <TxStatus hash={ship.data} net={net} />
    </div>
  );
}
