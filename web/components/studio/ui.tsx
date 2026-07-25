"use client";

import { Fragment, type ReactNode } from "react";
import { formatUnits } from "viem";
import { useAccount, useReadContract } from "wagmi";
import type { NetworkConfig } from "@/config/networks";
import { readErc20Balance, readHeadroom, readTotalReserved } from "@/lib/contracts";
import s from "@/app/studio/studio.module.css";

export function fmt(value: bigint | undefined, decimals: number, maxFrac = 3): string {
  if (value === undefined) return "-";
  const [whole, frac] = formatUnits(value, decimals).split(".");
  if (!frac) return whole;
  const trimmed = frac.slice(0, maxFrac).replace(/0+$/, "");
  return trimmed ? `${whole}.${trimmed}` : whole;
}

export function Coin({ glyph, alt }: { glyph: string; alt?: boolean }) {
  return <span className={alt ? `${s.coin} ${s.coinAlt}` : s.coin}>{glyph}</span>;
}

export function Line({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className={s.line}>
      <span className={s.lineLabel}>{label}</span>
      <span className={s.pill}>{children}</span>
    </div>
  );
}

/**
 * Stepper that enforces order: a step is `done`, the single `active` step, or
 * `locked`. Locked steps cannot be viewed or acted on, so nobody can jump to
 * a later step before the on-chain prerequisites are met.
 */
export function Stepper({
  steps,
  currentIdx,
  viewing,
  onView,
}: {
  steps: string[];
  currentIdx: number;
  viewing: number;
  onView: (i: number) => void;
}) {
  return (
    <div className={s.stepper}>
      {steps.map((name, i) => {
        const done = i < currentIdx;
        const active = i === currentIdx;
        const locked = i > currentIdx;
        const circleCls = done
          ? `${s.circle} ${s.circleDone}`
          : active
            ? `${s.circle} ${s.circleActive}`
            : `${s.circle} ${s.circleLocked}`;
        return (
          <Fragment key={name}>
            {i > 0 && <div className={i <= currentIdx ? `${s.bar} ${s.barDone}` : s.bar} />}
            <button className={s.node} disabled={locked} onClick={() => !locked && onView(i)} title={name}>
              <span className={circleCls}>{done ? "✓" : locked ? "🔒" : i + 1}</span>
              <span className={i === viewing ? `${s.name} ${s.nameActive}` : s.name}>{name}</span>
            </button>
          </Fragment>
        );
      })}
    </div>
  );
}

export function StepNav({
  steps,
  viewing,
  currentIdx,
  onView,
}: {
  steps: string[];
  viewing: number;
  currentIdx: number;
  onView: (i: number) => void;
}) {
  const canBack = viewing > 0;
  const canNext = viewing < currentIdx; // only forward to reached steps
  return (
    <div className={s.nav}>
      <button className={s.navBtn} disabled={!canBack} onClick={() => onView(viewing - 1)}>
        ‹ {canBack ? steps[viewing - 1] : "Back"}
      </button>
      <button className={`${s.navBtn} ${s.navNext}`} disabled={!canNext} onClick={() => onView(viewing + 1)}>
        {canNext ? `${steps[viewing + 1]} ›` : "Next"}
      </button>
    </div>
  );
}

/** Compact live position: wallet balance, reserved, free, and the headroom gauge. */
export function PositionBar({ net }: { net: NetworkConfig }) {
  const { address, isConnected } = useAccount();
  const enabled = isConnected && !!address;
  const maker = (address ?? "0x0000000000000000000000000000000000000000") as `0x${string}`;
  const q = { chainId: net.chainId, query: { enabled, refetchInterval: 4000 } };

  const wallet = useReadContract({ ...readErc20Balance(net.collateral.address, maker), ...q });
  const reserved = useReadContract({ ...readTotalReserved(net, maker), ...q });
  const headroom = useReadContract({ ...readHeadroom(net, maker), ...q });

  const d = net.collateral.decimals;
  const sym = net.collateral.symbol;
  const r = reserved.data ?? BigInt(0);
  const h = headroom.data ?? BigInt(0);
  const total = r + h;
  const pct = total === BigInt(0) ? 0 : Number((r * BigInt(10000)) / total) / 100;

  return (
    <div className={s.posBar}>
      <div className={s.posItem}>
        <span className={s.posLabel}>Wallet {sym}</span>
        <span className={s.posVal}>{enabled ? fmt(wallet.data, d) : "-"}</span>
      </div>
      <div className={s.posItem}>
        <span className={s.posLabel}>Reserved</span>
        <span className={s.posVal}>{enabled ? fmt(r, d) : "-"}</span>
      </div>
      <div className={s.posItem}>
        <span className={s.posLabel}>Free</span>
        <span className={`${s.posVal} ${s.posValGood}`}>{enabled ? fmt(h, d) : "-"}</span>
      </div>
      <div className={s.posGauge}>
        <div className={s.posTrack}>
          <div className={s.posFill} style={{ width: `${pct}%` }} />
        </div>
        <div className={s.posCaption}>{enabled ? `${pct.toFixed(0)}% of your collateral is committed` : "Connect a wallet to see your position"}</div>
      </div>
    </div>
  );
}
