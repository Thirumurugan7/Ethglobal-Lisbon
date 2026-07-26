"use client";

import { useState } from "react";
import s from "@/app/agent/agent.module.css";

export type Point = {
  index: number;
  score: number;
  capEff: number;
  mode: "EXPLOIT" | "EXPLORE" | "ESCAPE" | null;
  accepted: boolean;
  reverts: string[];
};

/** Categorical slots 1-3 of the validated palette, in fixed order. Mode is an
 *  identity, so it gets categorical hues — never a ramp, never rank-ordered. */
export const MODE_COLORS: Record<string, string> = {
  EXPLOIT: "var(--series-1)",
  EXPLORE: "var(--series-2)",
  ESCAPE: "var(--series-3)",
};
const MODES = ["EXPLOIT", "EXPLORE", "ESCAPE"] as const;

const W = 720;
const H = 210;
const PAD = { t: 14, r: 16, b: 26, l: 44 };

/** Returns both the tick values AND the snapped domain, so the axis always
 *  brackets the data: the top tick sits at or above the largest value. */
function niceScale(lo: number, hi: number, count = 4): { ticks: number[]; lo: number; hi: number } {
  if (!Number.isFinite(lo) || !Number.isFinite(hi) || lo === hi) {
    return { ticks: [lo], lo: lo - 1, hi: lo + 1 };
  }
  const raw = (hi - lo) / count;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((v) => v >= raw) ?? mag * 10;
  const snappedLo = Math.floor(lo / step) * step;
  const snappedHi = Math.ceil(hi / step) * step;
  const out: number[] = [];
  for (let v = snappedLo; v <= snappedHi + 1e-9; v += step) out.push(Number(v.toFixed(6)));
  return { ticks: out, lo: snappedLo, hi: snappedHi };
}

interface PlotProps {
  points: Point[];
  value: (p: Point) => number;
  label: string;
  /** Draw the running maximum as a step line. Only meaningful for score. */
  showBest?: boolean;
  format?: (n: number) => string;
  /** Tooltips show the real value; axis labels stay round. */
  precise?: (n: number) => string;
}

function Plot({ points, value, label, showBest = false, format = (n) => n.toFixed(0), precise }: PlotProps) {
  const [hover, setHover] = useState<number | null>(null);

  if (points.length === 0) {
    return <div className={s.empty}>No episodes yet — launch the agent to start plotting.</div>;
  }

  const values = points.map(value);
  const scale = niceScale(Math.min(...values, 0), Math.max(...values, 1), 4);
  const padded = { lo: scale.lo, hi: scale.hi };

  const iw = W - PAD.l - PAD.r;
  const ih = H - PAD.t - PAD.b;
  const x = (i: number) => PAD.l + (points.length === 1 ? iw / 2 : (i / (points.length - 1)) * iw);
  const y = (v: number) => PAD.t + ih - ((v - padded.lo) / (padded.hi - padded.lo)) * ih;

  const ticks = scale.ticks;

  // Running maximum — the "best so far" the agent actually keeps.
  let best = Number.NEGATIVE_INFINITY;
  const bestPath = points
    .map((p, i) => {
      best = Math.max(best, value(p));
      return `${i === 0 ? "M" : "L"}${x(i)},${y(best)}`;
    })
    .join(" ");

  const linePath = points.map((p, i) => `${i === 0 ? "M" : "L"}${x(i)},${y(value(p))}`).join(" ");
  const hovered = hover !== null ? points[hover] : null;

  return (
    <div className={s.plotWrap}>
      <svg viewBox={`0 0 ${W} ${H}`} className={s.plot} role="img" aria-label={label}>
        {/* Recessive grid — present for reading values, never competing with data. */}
        {ticks.map((t) => (
          <g key={t}>
            <line x1={PAD.l} x2={W - PAD.r} y1={y(t)} y2={y(t)} className={s.grid} />
            <text x={PAD.l - 8} y={y(t)} className={s.axisText} textAnchor="end" dominantBaseline="middle">
              {format(t)}
            </text>
          </g>
        ))}

        {showBest ? <path d={bestPath} className={s.bestLine} /> : null}
        <path d={linePath} className={s.valueLine} />

        {/* Handlers live on the GROUP, so both the invisible column and the
            visible dot itself respond — putting them only on the hit-rect
            means hovering the mark you can actually see does nothing. */}
        {points.map((p, i) => (
          <g
            key={p.index}
            onMouseEnter={() => setHover(i)}
            onMouseLeave={() => setHover(null)}
            onFocus={() => setHover(i)}
            onBlur={() => setHover(null)}
            tabIndex={0}
            role="button"
            aria-label={`Episode ${p.index}, ${label} ${format(value(p))}`}
          >
            {/* Hit target deliberately larger than the visible mark. */}
            <rect x={x(i) - 14} y={PAD.t} width={28} height={ih} fill="transparent" />
            <circle
              cx={x(i)} cy={y(value(p))} r={hover === i ? 7 : 5}
              fill={p.mode ? MODE_COLORS[p.mode] : "var(--muted)"}
              className={s.dot}
            />
            {p.reverts.length > 0 ? (
              <circle cx={x(i)} cy={y(value(p))} r={10} className={s.revertRing} />
            ) : null}
          </g>
        ))}

        {points.map((p, i) =>
          i % Math.ceil(points.length / 8) === 0 || i === points.length - 1 ? (
            <text key={`x${p.index}`} x={x(i)} y={H - 8} className={s.axisText} textAnchor="middle">
              {p.index}
            </text>
          ) : null,
        )}

        {hovered ? <line x1={x(hover!)} x2={x(hover!)} y1={PAD.t} y2={PAD.t + ih} className={s.crosshair} /> : null}
      </svg>

      {hovered ? (
        <div className={s.tip} style={{ left: `${(x(hover!) / W) * 100}%` }}>
          <strong>Episode {hovered.index}</strong>
          <span>{label}: {(precise ?? format)(value(hovered))}</span>
          <span>mode: {hovered.mode ?? "seed"}</span>
          <span>{hovered.accepted ? "adopted" : "discarded"}</span>
          {hovered.reverts.length > 0 ? <span className={s.tipBad}>{hovered.reverts.join(", ")}</span> : null}
        </div>
      ) : null}
    </div>
  );
}

export function LearningChart({ points }: { points: Point[] }) {
  const [showTable, setShowTable] = useState(false);

  return (
    <div className={s.charts}>
      <div className={s.chartHead}>
        <div>
          <div className={s.chartTitle}>Score per episode</div>
          <div className={s.chartSub}>Grey step line is the best kept so far — what the agent mutates from.</div>
        </div>
        <button className={s.tableToggle} onClick={() => setShowTable((v) => !v)}>
          {showTable ? "show chart" : "show table"}
        </button>
      </div>

      {/* Legend is always present for >= 2 identities, so mode is never
          conveyed by colour alone. */}
      <div className={s.legend}>
        {MODES.map((m) => (
          <span key={m} className={s.legendItem}>
            <span className={s.swatch} style={{ background: MODE_COLORS[m] }} />
            {m.toLowerCase()}
          </span>
        ))}
        <span className={s.legendItem}>
          <span className={s.swatchRing} /> reverted
        </span>
      </div>

      {showTable ? (
        <div className={s.tableWrap}>
          <table className={s.table}>
            <thead>
              <tr><th>ep</th><th>mode</th><th>score</th><th>cap. eff.</th><th>kept</th><th>reverts</th></tr>
            </thead>
            <tbody>
              {[...points].reverse().map((p) => (
                <tr key={p.index}>
                  <td>{p.index}</td>
                  <td>{p.mode ?? "seed"}</td>
                  <td>{p.score.toFixed(2)}</td>
                  <td>{p.capEff.toFixed(2)}</td>
                  <td>{p.accepted ? "yes" : "no"}</td>
                  <td>{p.reverts.join(", ") || "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <>
          <Plot points={points} value={(p) => p.score} label="score" showBest format={(n) => n.toFixed(0)} precise={(n) => n.toFixed(2)} />
          {/* Separate plot, never a second y-axis: score and capital efficiency
              are different measures, so they get small multiples sharing x. */}
          <div className={s.chartTitle} style={{ marginTop: "0.8rem" }}>Capital efficiency</div>
          <div className={s.chartSub}>Percent of the wallet reserved and working. The score&apos;s largest term.</div>
          <Plot points={points} value={(p) => p.capEff} label="cap. efficiency" format={(n) => `${n.toFixed(0)}%`} precise={(n) => `${n.toFixed(2)}%`} />
        </>
      )}
    </div>
  );
}
