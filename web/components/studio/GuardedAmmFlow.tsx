"use client";

import { useEffect, useState } from "react";
import { maxUint256, parseUnits } from "viem";
import { useAccount, useReadContract, useWriteContract } from "wagmi";
import type { NetworkConfig } from "@/config/networks";
import { erc20Abi, iAquaAbi, takerHarnessAbi } from "@/lib/abis";
import {
  demoXycSeedAmounts,
  demoXycStrategy,
  demoXycStrategyHash,
  encodeXycStrategy,
  readErc20Allowance,
  readRawBalances,
} from "@/lib/contracts";
import { formatError, isHeadroomRevert } from "../panels/errors";
import { TxStatus } from "../TxStatus";
import { Coin, Line, Stepper, StepNav } from "./ui";
import s from "@/app/studio/studio.module.css";

const ZERO = "0x0000000000000000000000000000000000000000" as const;
const STEPS = ["Provide liquidity", "Trade"];

export function GuardedAmmFlow({ net }: { net: NetworkConfig }) {
  const { address } = useAccount();
  const maker = (address ?? ZERO) as `0x${string}`;
  const strategy = demoXycStrategy(net, maker);
  const hash = demoXycStrategyHash(net, maker);
  const q = { chainId: net.chainId, query: { enabled: !!address, refetchInterval: 4000 } };

  const pool = useReadContract({ ...readRawBalances(net, net.addresses.guardedXyc, hash, net.collateral.address, maker), ...q });
  const allowColl = useReadContract({ ...readErc20Allowance(net.collateral.address, maker, net.addresses.aqua), ...q });
  const allowStrike = useReadContract({ ...readErc20Allowance(net.strike.address, maker, net.addresses.aqua), ...q });

  const isShipped = (pool.data?.[1] ?? 0) > 0;
  const currentIdx = isShipped ? 1 : 0;

  const [viewing, setViewing] = useState(currentIdx);
  useEffect(() => setViewing(currentIdx), [currentIdx]);

  const approveColl = useWriteContract();
  const approveStrike = useWriteContract();
  const ship = useWriteContract();
  const swap = useWriteContract();

  const [amountOut, setAmountOut] = useState("0.1");
  const [amountInMax, setAmountInMax] = useState("5000");

  const collApproved = (allowColl.data ?? BigInt(0)) >= (demoXycSeedAmounts(net)[net.collateral.address.toLowerCase() < net.strike.address.toLowerCase() ? 0 : 1]);
  const strikeApproved = (allowStrike.data ?? BigInt(0)) > BigInt(0);

  function doApprove(w: ReturnType<typeof useWriteContract>, token: `0x${string}`) {
    w.writeContract({ address: token, abi: erc20Abi, functionName: "approve", args: [net.addresses.aqua, maxUint256], chainId: net.chainId });
  }
  function doShip() {
    const [amt0, amt1] = demoXycSeedAmounts(net);
    ship.writeContract({
      address: net.addresses.aqua,
      abi: iAquaAbi,
      functionName: "ship",
      args: [net.addresses.guardedXyc, encodeXycStrategy(strategy), [strategy.token0, strategy.token1], [amt0, amt1]],
      chainId: net.chainId,
    });
  }
  function doSwap() {
    let out: bigint;
    let inMax: bigint;
    try {
      out = parseUnits(amountOut || "0", net.collateral.decimals);
      inMax = parseUnits(amountInMax || "0", net.strike.decimals);
    } catch {
      return;
    }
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
  const cSym = net.collateral.symbol;
  const sSym = net.strike.symbol;
  const bothApproved = collApproved && strikeApproved;

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "1.25rem" }}>
      <Stepper steps={STEPS} currentIdx={currentIdx} viewing={viewing} onView={setViewing} />

      {viewing === 0 ? (
        <div className={s.trade}>
          <div className={s.tradeHead}>
            <div className={s.tradeTitle}>Provide AMM liquidity</div>
            <div className={s.tradeSub}>Seed a swap pool on your coins. Traders pay a fee to swap against it.</div>
          </div>
          <Line label="You seed">
            <Coin glyph="Ξ" /> 1 {cSym}
          </Line>
          <Line label="Paired with">
            <Coin glyph="$" alt /> 2000 {sSym}
          </Line>
          <div className={s.outcome}>
            <span className={s.outcomeArrow}>➜</span>
            <span>The guard lets traders pull coins only up to your free headroom, never below what you have reserved elsewhere.</span>
          </div>
          <div className={s.actions}>
            <div style={{ display: "flex", gap: "0.6rem", flexWrap: "wrap" }}>
              <button className={s.approveBtn} disabled={collApproved || approveColl.isPending} onClick={() => doApprove(approveColl, net.collateral.address)}>
                <span className={s.badge}>{collApproved ? "✓" : "1"}</span> {collApproved ? `${cSym} approved` : `Approve ${cSym}`}
              </button>
              <button className={s.approveBtn} disabled={strikeApproved || approveStrike.isPending} onClick={() => doApprove(approveStrike, net.strike.address)}>
                <span className={s.badge}>{strikeApproved ? "✓" : "2"}</span> {strikeApproved ? `${sSym} approved` : `Approve ${sSym}`}
              </button>
            </div>
            <button className={s.primary} disabled={!bothApproved || ship.isPending} onClick={doShip}>
              <span className={s.badgeLight}>3</span> {ship.isPending ? "confirm in wallet…" : "Provide liquidity"}
            </button>
          </div>
          {ship.error && <div className={s.errorBox}>{ship.error.message}</div>}
          <TxStatus hash={ship.data} net={net} label="Provide AMM liquidity" />
        </div>
      ) : (
        <div className={s.trade}>
          <div className={s.tradeHead}>
            <div className={s.tradeTitle}>Trade against the pool</div>
            <div className={s.tradeSub}>
              A demo taker pulls {cSym} out and pays {sSym} in. Fund the demo taker in Setup first. Pull more than your
              free headroom to watch the guard block it.
            </div>
          </div>
          <div style={{ display: "flex", gap: "0.6rem", flexWrap: "wrap" }}>
            <label className={s.field} style={{ flex: 1 }}>
              Pull out ({cSym})
              <input className={s.input} value={amountOut} onChange={(e) => setAmountOut(e.target.value)} />
            </label>
            <label className={s.field} style={{ flex: 1 }}>
              Max pay ({sSym})
              <input className={s.input} value={amountInMax} onChange={(e) => setAmountInMax(e.target.value)} />
            </label>
          </div>
          <button className={s.primary} disabled={swap.isPending} onClick={doSwap}>
            {swap.isPending ? "confirm in wallet…" : "Swap out"}
          </button>
          {swap.error && blocked && (
            <div className={s.guardBox}>
              🛡 Guard blocked it, as designed
              <div className={s.guardBoxSub}>
                That pull would drop your wallet below the collateral you reserved for the call. Shared collateral stays solvent.
              </div>
            </div>
          )}
          {swap.error && !blocked && <div className={s.errorBox}>{formatError(swap.error)}</div>}
          <TxStatus hash={swap.data} net={net} label="AMM swap" />
        </div>
      )}

      <StepNav steps={STEPS} viewing={viewing} currentIdx={currentIdx} onView={setViewing} />
    </div>
  );
}
