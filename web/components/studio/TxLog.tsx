"use client";

import { createContext, useCallback, useContext, useState, type ReactNode } from "react";
import type { Hex } from "viem";
import type { NetworkConfig } from "@/config/networks";
import s from "@/app/studio/studio.module.css";

type Entry = { hash: Hex; label: string; status: "pending" | "success" | "error" };

type TxLogCtx = { entries: Entry[]; add: (hash: Hex, label: string) => void; setStatus: (hash: Hex, status: Entry["status"]) => void };

const Ctx = createContext<TxLogCtx>({ entries: [], add: () => {}, setStatus: () => {} });

export function useTxLog() {
  return useContext(Ctx);
}

export function TxLogProvider({ children }: { children: ReactNode }) {
  const [entries, setEntries] = useState<Entry[]>([]);

  const add = useCallback((hash: Hex, label: string) => {
    setEntries((prev) => (prev.some((e) => e.hash === hash) ? prev : [{ hash, label, status: "pending" as const }, ...prev].slice(0, 15)));
  }, []);

  const setStatus = useCallback((hash: Hex, status: Entry["status"]) => {
    setEntries((prev) => prev.map((e) => (e.hash === hash ? { ...e, status } : e)));
  }, []);

  return <Ctx.Provider value={{ entries, add, setStatus }}>{children}</Ctx.Provider>;
}

/** Persistent list of every transaction submitted this session, with an explorer link that never disappears. */
export function ActivityLog({ net }: { net: NetworkConfig }) {
  const { entries } = useTxLog();
  if (entries.length === 0) return null;

  const color = (st: Entry["status"]) => (st === "success" ? "var(--success)" : st === "error" ? "var(--danger)" : "var(--warn)");

  return (
    <div className={s.activity}>
      <div className={s.activityHead}>
        <span className={s.activityTitle}>Transactions</span>
        <span className={s.activityCount}>{entries.length} this session</span>
      </div>
      {entries.map((e) => (
        <div key={e.hash} className={s.activityRow}>
          <span className={s.activityLeft}>
            <span className={s.activityDot} style={{ background: color(e.status) }} />
            <span className={s.activityLabel}>{e.label}</span>
            <span className={s.activityHash}>
              {e.hash.slice(0, 8)}…{e.hash.slice(-6)}
            </span>
          </span>
          {net.explorer ? (
            <a className={s.activityLink} href={`${net.explorer}/tx/${e.hash}`} target="_blank" rel="noreferrer">
              View on Etherscan ↗
            </a>
          ) : (
            <span className={s.activityHash}>local fork</span>
          )}
        </div>
      ))}
    </div>
  );
}
