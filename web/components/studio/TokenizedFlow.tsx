"use client";

import { useEffect, useState } from "react";
import { maxUint256, parseUnits } from "viem";
import { useAccount, useReadContract, useWriteContract } from "wagmi";
import type { NetworkConfig } from "@/config/networks";
import { erc20Abi, iAquaAbi, tokenizedCoveredCallAppAbi } from "@/lib/abis";
import {
  demoStrategy,
  demoStrategyHash,
  encodeCallStrategy,
  readErc20Allowance,
  readErc20Balance,
  readOptionSupply,
  readOptionTokenOf,
  readRawBalances,
} from "@/lib/contracts";
import { TxStatus } from "../TxStatus";
import { Coin, Line, Stepper, StepNav, fmt } from "./ui";
import s from "@/app/studio/studio.module.css";

const ZERO = "0x0000000000000000000000000000000000000000" as const;
const STEPS = ["Ship", "Mint", "Redeem"];

export function TokenizedFlow({ net }: { net: NetworkConfig }) {
  const { address } = useAccount();
  const maker = (address ?? ZERO) as `0x${string}`;
  const strategy = demoStrategy(net, maker);
  const hash = demoStrategyHash(net, maker);
  const q = { chainId: net.chainId, query: { enabled: !!address, refetchInterval: 4000 } };

  const shipped = useReadContract({ ...readRawBalances(net, net.addresses.tokenizedCall, hash, net.collateral.address, maker), ...q });
  const optionToken = useReadContract({ ...readOptionTokenOf(net, hash), ...q });
  const hasSeries = !!optionToken.data && optionToken.data !== ZERO;
  const supply = useReadContract({
    ...readOptionSupply((optionToken.data ?? ZERO) as `0x${string}`),
    chainId: net.chainId,
    query: { enabled: hasSeries, refetchInterval: 4000 },
  });
  const optBalance = useReadContract({
    ...readErc20Balance((optionToken.data ?? ZERO) as `0x${string}`, maker),
    chainId: net.chainId,
    query: { enabled: hasSeries && !!address, refetchInterval: 4000 },
  });
  const allowColl = useReadContract({ ...readErc20Allowance(net.collateral.address, maker, net.addresses.aqua), ...q });
  const allowStrike = useReadContract({ ...readErc20Allowance(net.strike.address, maker, net.addresses.tokenizedCall), ...q });

  const notional = strategy.notional;
  const isShipped = (shipped.data?.[0] ?? BigInt(0)) >= notional;
  const isMinted = hasSeries;
  const outstanding = supply.data ?? BigInt(0);
  const isRedeemed = isMinted && outstanding === BigInt(0);
  const currentIdx = !isShipped ? 0 : !isMinted ? 1 : !isRedeemed ? 2 : 3;

  const [viewing, setViewing] = useState(currentIdx);
  useEffect(() => setViewing(currentIdx), [currentIdx]);

  const approveColl = useWriteContract();
  const ship = useWriteContract();
  const approveStrike = useWriteContract();
  const mint = useWriteContract();
  const redeem = useWriteContract();

  const [amt, setAmt] = useState("");
  const amtDefault = fmt(optBalance.data || notional, net.collateral.decimals);
  let amtParsed = BigInt(0);
  try {
    amtParsed = parseUnits(amt || amtDefault, net.collateral.decimals);
  } catch {
    amtParsed = BigInt(0);
  }
  const redeemCost = (amtParsed * strategy.strike + (BigInt(10) ** BigInt(18) - BigInt(1))) / BigInt(10) ** BigInt(18);

  const collApproved = (allowColl.data ?? BigInt(0)) >= notional;
  const strikeForMint = (allowStrike.data ?? BigInt(0)) >= strategy.premium;
  const strikeForRedeem = (allowStrike.data ?? BigInt(0)) >= redeemCost;

  function doApprove(w: ReturnType<typeof useWriteContract>, token: `0x${string}`, spender: `0x${string}`) {
    w.writeContract({ address: token, abi: erc20Abi, functionName: "approve", args: [spender, maxUint256], chainId: net.chainId });
  }
  function doShip() {
    ship.writeContract({
      address: net.addresses.aqua,
      abi: iAquaAbi,
      functionName: "ship",
      args: [net.addresses.tokenizedCall, encodeCallStrategy(strategy), [net.collateral.address, net.strike.address], [notional, BigInt(0)]],
      chainId: net.chainId,
    });
  }
  function doMint() {
    mint.writeContract({ address: net.addresses.tokenizedCall, abi: tokenizedCoveredCallAppAbi, functionName: "buy", args: [strategy], chainId: net.chainId });
  }
  function doRedeem() {
    if (amtParsed <= BigInt(0)) return;
    redeem.writeContract({ address: net.addresses.tokenizedCall, abi: tokenizedCoveredCallAppAbi, functionName: "exercise", args: [strategy, amtParsed], chainId: net.chainId });
  }

  const cSym = net.collateral.symbol;
  const sSym = net.strike.symbol;
  const nF = fmt(notional, net.collateral.decimals);

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "1.25rem" }}>
      <Stepper steps={STEPS} currentIdx={currentIdx} viewing={viewing} onView={setViewing} />

      {currentIdx >= 3 ? (
        <div className={s.doneNote}>✓ This option series is fully redeemed. Open Setup and hit New position to run it again.</div>
      ) : viewing < currentIdx ? (
        <div className={s.doneNote}>✓ {STEPS[viewing]} is already done. Use Next to continue.</div>
      ) : viewing === 0 ? (
        <div className={s.trade}>
          <div className={s.tradeHead}>
            <div className={s.tradeTitle}>Ship the collateral</div>
            <div className={s.tradeSub}>Allocate coins to back a tokenized option. They stay in your wallet.</div>
          </div>
          <Line label="You allocate">
            <Coin glyph="Ξ" /> {nF} {cSym}
          </Line>
          <div className={s.outcome}>
            <span className={s.outcomeArrow}>➜</span>
            <span>Next you mint the option as an ERC-20 that anyone can hold, resell, or redeem.</span>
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
          <TxStatus hash={ship.data} net={net} label="Ship collateral" />
        </div>
      ) : viewing === 1 ? (
        <div className={s.trade}>
          <div className={s.tradeHead}>
            <div className={s.tradeTitle}>Mint the option token</div>
            <div className={s.tradeSub}>Pay the premium to yourself and mint the ERC-20 option. Reserves the collateral.</div>
          </div>
          <Line label="You collect">
            <Coin glyph="$" alt /> {fmt(strategy.premium, net.strike.decimals)} {sSym}
          </Line>
          <Line label="Option tokens minted">
            {nF} aCALL
          </Line>
          <div className={s.outcome}>
            <span className={s.outcomeArrow}>➜</span>
            <span>
              Reserves <span className={s.grow}>{nF} {cSym}</span>. The token is transferable and resellable on a SwapVM market.
            </span>
          </div>
          <div className={`${s.actions} ${s.actionsSplit}`}>
            <button className={s.approveBtn} disabled={strikeForMint || approveStrike.isPending} onClick={() => doApprove(approveStrike, net.strike.address, net.addresses.tokenizedCall)}>
              <span className={s.badge}>{strikeForMint ? "✓" : "1"}</span> {strikeForMint ? `${sSym} approved` : `Approve ${sSym}`}
            </button>
            <button className={s.primary} disabled={!strikeForMint || mint.isPending} onClick={doMint}>
              <span className={s.badgeLight}>2</span> {mint.isPending ? "confirm in wallet…" : "Mint option token"}
            </button>
          </div>
          {mint.error && <div className={s.errorBox}>{mint.error.message}</div>}
          <TxStatus hash={approveStrike.data} net={net} label={`Approve ${sSym}`} />
          <TxStatus hash={mint.data} net={net} label="Mint option token" />
        </div>
      ) : (
        <div className={s.trade}>
          <div className={s.tradeHead}>
            <div className={s.tradeTitle}>Redeem the option</div>
            <div className={s.tradeSub}>A token holder pays the strike and pulls the collateral. Burns the redeemed tokens.</div>
          </div>
          {hasSeries && (
            <Line label="You hold">
              {fmt(optBalance.data, net.collateral.decimals)} aCALL
            </Line>
          )}
          <label className={s.field}>
            Amount to redeem
            <input className={s.input} placeholder={amtDefault} value={amt} onChange={(e) => setAmt(e.target.value)} />
          </label>
          <Line label="You pay">
            <Coin glyph="$" alt /> {fmt(redeemCost, net.strike.decimals)} {sSym}
          </Line>
          <div className={`${s.actions} ${s.actionsSplit}`}>
            <button className={s.approveBtn} disabled={strikeForRedeem || approveStrike.isPending} onClick={() => doApprove(approveStrike, net.strike.address, net.addresses.tokenizedCall)}>
              <span className={s.badge}>{strikeForRedeem ? "✓" : "1"}</span> {strikeForRedeem ? `${sSym} approved` : `Approve ${sSym}`}
            </button>
            <button className={s.primary} disabled={!strikeForRedeem || redeem.isPending || amtParsed <= BigInt(0)} onClick={doRedeem}>
              <span className={s.badgeLight}>2</span> {redeem.isPending ? "confirm in wallet…" : "Redeem"}
            </button>
          </div>
          {redeem.error && <div className={s.errorBox}>{redeem.error.message}</div>}
          <TxStatus hash={approveStrike.data} net={net} label={`Approve ${sSym}`} />
          <TxStatus hash={redeem.data} net={net} label="Redeem option" />
        </div>
      )}

      <StepNav steps={STEPS} viewing={viewing} currentIdx={currentIdx} onView={setViewing} />
    </div>
  );
}
