import type { CSSProperties } from "react";

const AQUA = ["#2f8af5", "#7c5cff", "#ff4d6a"] as const;

function Grad({ id }: { id: string }) {
  return (
    <linearGradient id={id} x1="0" y1="0" x2="24" y2="24" gradientUnits="userSpaceOnUse">
      <stop offset="0" stopColor={AQUA[0]} />
      <stop offset="0.55" stopColor={AQUA[1]} />
      <stop offset="1" stopColor={AQUA[2]} />
    </linearGradient>
  );
}

/** Superpose brand mark: two overlapping states (superposition) sharing one space. */
export function Logo({ size = 26, style }: { size?: number; style?: CSSProperties }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" style={style} aria-hidden>
      <defs>
        <Grad id="spGrad" />
        <clipPath id="spLens">
          <circle cx="9" cy="12" r="6" />
        </clipPath>
      </defs>
      <circle cx="9" cy="12" r="6" stroke="url(#spGrad)" strokeWidth="1.7" fill="none" />
      <circle cx="15" cy="12" r="6" stroke="url(#spGrad)" strokeWidth="1.7" fill="none" />
      {/* the shared region: both states at once */}
      <circle cx="15" cy="12" r="6" fill="url(#spGrad)" clipPath="url(#spLens)" opacity="0.92" />
    </svg>
  );
}

const base = { fill: "none", strokeWidth: 1.7, strokeLinecap: "round", strokeLinejoin: "round" } as const;

/** Covered call: a shield (covered) with an up arrow (call). */
export function IconCall({ size = 24 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden>
      <defs>
        <Grad id="gCall" />
      </defs>
      <path d="M12 3.2 19 6v5.2c0 4.2-2.9 7.3-7 8.4-4.1-1.1-7-4.2-7-8.4V6l7-2.8Z" stroke="url(#gCall)" {...base} />
      <path d="M12 15.2V9.4m-2.4 2.4L12 9.2l2.4 2.6" stroke="url(#gCall)" {...base} />
    </svg>
  );
}

/** Guarded AMM: a two-way swap. */
export function IconAmm({ size = 24 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden>
      <defs>
        <Grad id="gAmm" />
      </defs>
      <path d="M4.5 9h11m0 0-3-3m3 3-3 3" stroke="url(#gAmm)" {...base} />
      <path d="M19.5 15h-11m0 0 3-3m-3 3 3 3" stroke="url(#gAmm)" {...base} />
    </svg>
  );
}

/** Tokenized option: a coin with a gem inside. */
export function IconToken({ size = 24 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden>
      <defs>
        <Grad id="gTok" />
      </defs>
      <circle cx="12" cy="12" r="8.4" stroke="url(#gTok)" {...base} />
      <path d="M12 7.4 15 12l-3 4.6L9 12l3-4.6Z" stroke="url(#gTok)" {...base} />
    </svg>
  );
}

/** Wallet glyph for the architecture diagram. */
export function IconWallet({ size = 22 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden>
      <defs>
        <Grad id="gWallet" />
      </defs>
      <rect x="3" y="6" width="18" height="13" rx="3" stroke="url(#gWallet)" {...base} />
      <path d="M3 9h13a2 2 0 0 1 2 2v2a2 2 0 0 1-2 2H3" stroke="url(#gWallet)" {...base} />
      <circle cx="16.5" cy="12.5" r="1.15" fill="url(#gWallet)" />
    </svg>
  );
}

/** Spark glyph for the AI advisor. */
export function IconSpark({ size = 24 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden>
      <defs>
        <Grad id="gSpark" />
      </defs>
      <path d="M12 3.5c.6 3.6 1.4 4.4 5 5-3.6.6-4.4 1.4-5 5-.6-3.6-1.4-4.4-5-5 3.6-.6 4.4-1.4 5-5Z" stroke="url(#gSpark)" {...base} />
      <path d="M18.5 13.5c.3 1.6.7 2 2.3 2.3-1.6.3-2 .7-2.3 2.3-.3-1.6-.7-2-2.3-2.3 1.6-.3 2-.7 2.3-2.3Z" stroke="url(#gSpark)" {...base} />
    </svg>
  );
}

/** Loop glyph for the self-improving agent. */
export function IconLoop({ size = 24 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden>
      <defs>
        <Grad id="gLoop" />
      </defs>
      <path d="M20 12a8 8 0 1 1-2.3-5.6" stroke="url(#gLoop)" {...base} />
      <path d="M18 3.5V7h-3.5" stroke="url(#gLoop)" {...base} />
      <circle cx="12" cy="12" r="2.4" stroke="url(#gLoop)" {...base} />
    </svg>
  );
}

/** Small shield glyph for the guard sections. */
export function IconShield({ size = 20 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden>
      <defs>
        <Grad id="gShield" />
      </defs>
      <path d="M12 3.2 19 6v5.2c0 4.2-2.9 7.3-7 8.4-4.1-1.1-7-4.2-7-8.4V6l7-2.8Z" stroke="url(#gShield)" {...base} />
      <path d="m9.2 12 2 2 3.6-3.8" stroke="url(#gShield)" {...base} />
    </svg>
  );
}
