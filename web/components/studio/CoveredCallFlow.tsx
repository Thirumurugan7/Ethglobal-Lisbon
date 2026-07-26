"use client";

import { useEffect, useState } from "react";
import { maxUint256, parseUnits } from "viem";
import { useAccount, useReadContract, useWriteContract } from "wagmi";
import type { NetworkConfig } from "@/config/networks";
import { coveredCallAppAbi, erc20Abi, iAquaAbi } from "@/lib/abis";
import {
  demoStrategy,
  demoStrategyHash,
  encodeCallStrategy,
  readCallState,
  readErc20Allowance,
  readRawBalances,
} from "@/lib/contracts";
import { TxStatus } from "../TxStatus";
import { Coin, Line, Stepper, StepNav, fmt } from "./ui";
import s from "@/app/studio/studio.module.css";

const ZERO = "0x0000000000000000000000000000000000000000" as const;
const STEPS = ["Ship", "Sell", "Exercise"];

export function CoveredCallFlow({ net }: { net: NetworkConfig }) {
  const { address } = useAccount();
  const maker = (address ?? ZERO) as `0x${string}`;
  const strategy = demoStrategy(net, maker);
  const hash = demoStrategyHash(net, maker);
  const q = { chainId: net.chainId, query: { enabled: !!address, refetchInterval: 4000 } };

  const shipped = useReadContract({ ...readRawBalances(net, net.addresses.coveredCall, hash, net.collateral.address, maker), ...q });
  const call = useReadContract({ ...readCallState(net, hash), ...q });
  const allowColl = useReadContract({ ...readErc20Allowance(net.collateral.address, maker, net.addresses.aqua), ...q });
  const allowStrike = useReadContract({ ...readErc20Allowance(net.strike.address, maker, net.addresses.coveredCall), ...q });

  const notional = strategy.notional;
  const isShipped = (shipped.data?.[0] ?? BigInt(0)) >= notional;
  const holder = call.data?.[0] ?? ZERO;
  const outstanding = call.data?.[1] ?? BigInt(0);
  const settled = call.data?.[2] ?? false;
  const isSold = holder !== ZERO;
  const isExercised = isSold && (settled || outstanding === BigInt(0));
  const currentIdx = !isShipped ? 0 : !isSold ? 1 : !isExercised ? 2 : 3;

  const [viewing, setViewing] = useState(currentIdx);
  useEffect(() => setViewing(currentIdx), [currentIdx]);

  const approveColl = useWriteContract();
  const ship = useWriteContract();
  const approveStrike = useWriteContract();
  const buy = useWriteContract();
  const exercise = useWriteContract();

  const [exitAmt, setExitAmt] = useState("");
  const exitDefault = fmt(outstanding || notional, net.collateral.decimals);
  let exitParsed = BigInt(0);
  try {
    exitParsed = parseUnits(exitAmt || exitDefault, net.collateral.decimals);
  } catch {
    exitParsed = BigInt(0);
  }
  const exitCost = (exitParsed * strategy.strike + (BigInt(10) ** BigInt(18) - BigInt(1))) / BigInt(10) ** BigInt(18);

  const collApproved = (allowColl.data ?? BigInt(0)) >= notional;
  const strikeForPremium = (allowStrike.data ?? BigInt(0)) >= strategy.premium;
  const strikeForExit = (allowStrike.data ?? BigInt(0)) >= exitCost;

  function doApprove(w: ReturnType<typeof useWriteContract>, token: `0x${string}`, spender: `0x${string}`) {
    w.writeContract({ address: token, abi: erc20Abi, functionName: "approve", args: [spender, maxUint256], chainId: net.chainId });
  }
  function doShip() {
    ship.writeContract({
      address: net.addresses.aqua,
      abi: iAquaAbi,
      functionName: "ship",
      args: [net.addresses.coveredCall, encodeCallStrategy(strategy), [net.collateral.address, net.strike.address], [notional, BigInt(0)]],
      chainId: net.chainId,
    });
  }
  function doBuy() {
    buy.writeContract({ address: net.addresses.coveredCall, abi: coveredCallAppAbi, functionName: "buy", args: [strategy], chainId: net.chainId });
  }
  function doExercise() {
    if (exitParsed <= BigInt(0)) return;
    exercise.writeContract({ address: net.addresses.coveredCall, abi: coveredCallAppAbi, functionName: "exercise", args: [strategy, exitParsed], chainId: net.chainId });
  }

  const cSym = net.collateral.symbol;
  const sSym = net.strike.symbol;
  const nF = fmt(notional, net.collateral.decimals);

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "1.25rem" }}>
      <Stepper steps={STEPS} currentIdx={currentIdx} viewing={viewing} onView={setViewing} />

      {currentIdx >= 3 ? (
        <div className={s.doneNote}>✓ This call ran its full lifecycle. Open Setup and hit New position to run it again.</div>
      ) : viewing < currentIdx ? (
        <div className={s.doneNote}>✓ {STEPS[viewing]} is already done. Use Next to continue.</div>
      ) : viewing === 0 ? (
        <div className={s.trade}>
          <div className={s.tradeHead}>
            <div className={s.tradeTitle}>Ship the call collateral</div>
            <div className={s.tradeSub}>Allocate coins to back the option. They stay in your wallet the whole time.</div>
          </div>
          <Line label="You allocate">
            <Coin glyph="Ξ" /> {nF} {cSym}
          </Line>
          <div className={s.outcome}>
            <span className={s.outcomeArrow}>➜</span>
            <span>Nothing is reserved yet. Your collateral stays fully free until you sell the call.</span>
          </div>
          <div className={`${s.actions} ${s.actionsSplit}`}>
            <button className={s.approveBtn} disabled={collApproved || approveColl.isPending} onClick={() => doApprove(approveColl, net.collateral.address, net.addresses.aqua)}>
              <span className={s.badge}>{collApproved ? "✓" : "1"}</span> {collApproved ? `${cSym} approved` : `Approve ${cSym}`}
            </button>
            <button className={s.primary} disabled={!collApproved || ship.isPending} onClick={doShip}>
              <span className={s.badgeLight}>2</span> {ship.isPending ? "confirm in wallet…" : "Ship collateral"}
            </button>
          </div>
          {ship.error && <div className={s.errorBox}>{ship.error.message}</div>}
          <TxStatus hash={approveColl.data} net={net} label={`Approve ${cSym}`} />
          <TxStatus hash={ship.data} net={net} label="Ship collateral" />
        </div>
      ) : viewing === 1 ? (
        <div className={s.trade}>
          <div className={s.tradeHead}>
            <div className={s.tradeTitle}>Sell the call</div>
            <div className={s.tradeSub}>Collect the premium now. The buyer may exercise any time before expiry.</div>
          </div>
          <Line label="You lock as collateral">
            <Coin glyph="Ξ" /> {nF} {cSym}
          </Line>
          <Line label="You collect now">
            <Coin glyph="$" alt /> {fmt(strategy.premium, net.strike.decimals)} {sSym}
          </Line>
          <Line label={`Strike (buyer pays to exercise)`}>
            {fmt(strategy.strike, net.strike.decimals)} {sSym}
          </Line>
          <div className={s.outcome}>
            <span className={s.outcomeArrow}>➜</span>
            <span>
              This reserves <span className={s.grow}>{nF} {cSym}</span> as collateral. The rest of your balance stays free for other strategies.
            </span>
          </div>
          <div className={`${s.actions} ${s.actionsSplit}`}>
            <button className={s.approveBtn} disabled={strikeForPremium || approveStrike.isPending} onClick={() => doApprove(approveStrike, net.strike.address, net.addresses.coveredCall)}>
              <span className={s.badge}>{strikeForPremium ? "✓" : "1"}</span> {strikeForPremium ? `${sSym} approved` : `Approve ${sSym}`}
            </button>
            <button className={s.primary} disabled={!strikeForPremium || buy.isPending} onClick={doBuy}>
              <span className={s.badgeLight}>2</span> {buy.isPending ? "confirm in wallet…" : "Sell, collect premium"}
            </button>
          </div>
          {buy.error && <div className={s.errorBox}>{buy.error.message}</div>}
          <TxStatus hash={approveStrike.data} net={net} label={`Approve ${sSym}`} />
          <TxStatus hash={buy.data} net={net} label="Sell the call" />
        </div>
      ) : (
        <div className={s.trade}>
          <div className={s.tradeHead}>
            <div className={s.tradeTitle}>Exercise the call</div>
            <div className={s.tradeSub}>Pay the strike to pull the collateral out. This frees the reservation.</div>
          </div>
          <label className={s.field}>
            Collateral to pull ({cSym})
            <input className={s.input} placeholder={exitDefault} value={exitAmt} onChange={(e) => setExitAmt(e.target.value)} />
          </label>
          <Line label="You pay">
            <Coin glyph="$" alt /> {fmt(exitCost, net.strike.decimals)} {sSym}
          </Line>
          <div className={s.outcome}>
            <span className={s.outcomeArrow}>➜</span>
            <span>You receive the collateral in your wallet and the reservation is released.</span>
          </div>
          <div className={`${s.actions} ${s.actionsSplit}`}>
            <button className={s.approveBtn} disabled={strikeForExit || approveStrike.isPending} onClick={() => doApprove(approveStrike, net.strike.address, net.addresses.coveredCall)}>
              <span className={s.badge}>{strikeForExit ? "✓" : "1"}</span> {strikeForExit ? `${sSym} approved` : `Approve ${sSym}`}
            </button>
            <button className={s.primary} disabled={!strikeForExit || exercise.isPending || exitParsed <= BigInt(0)} onClick={doExercise}>
              <span className={s.badgeLight}>2</span> {exercise.isPending ? "confirm in wallet…" : "Exercise"}
            </button>
          </div>
          {exercise.error && <div className={s.errorBox}>{exercise.error.message}</div>}
          <TxStatus hash={approveStrike.data} net={net} label={`Approve ${sSym}`} />
          <TxStatus hash={exercise.data} net={net} label="Exercise the call" />
        </div>
      )}

      <StepNav steps={STEPS} viewing={viewing} currentIdx={currentIdx} onView={setViewing} />
    </div>
  );
}
