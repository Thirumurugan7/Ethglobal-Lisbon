"use client";

import { useEffect, type CSSProperties } from "react";
import type { Hex } from "viem";
import { useWaitForTransactionReceipt } from "wagmi";
import type { NetworkConfig } from "@/config/networks";
import { useTxLog } from "./studio/TxLog";

export function TxStatus({ hash, net, label }: { hash?: Hex; net: NetworkConfig; label?: string }) {
  const receipt = useWaitForTransactionReceipt({ hash });
  const { add, setStatus } = useTxLog();

  // Record into the persistent activity log so the explorer link survives even
  // after the step advances and this inline status unmounts.
  useEffect(() => {
    if (hash) add(hash, label ?? "Transaction");
  }, [hash, label, add]);
  useEffect(() => {
    if (!hash) return;
    if (receipt.isSuccess) setStatus(hash, "success");
    else if (receipt.isError) setStatus(hash, "error");
  }, [hash, receipt.isSuccess, receipt.isError, setStatus]);

  if (!hash) return null;

  if (receipt.isPending) {
    return (
      <div style={styles.pending}>
        <span style={styles.spinner} /> confirming…
      </div>
    );
  }

  if (receipt.isError) {
    return <div style={styles.error}>✗ transaction failed</div>;
  }

  if (receipt.isSuccess) {
    return (
      <div style={styles.success}>
        ✓ confirmed ·{" "}
        {net.explorer ? (
          <a href={`${net.explorer}/tx/${hash}`} target="_blank" rel="noreferrer" style={styles.link}>
            view on Etherscan
          </a>
        ) : (
          `local fork tx ${hash}`
        )}
      </div>
    );
  }

  return null;
}

const styles: Record<string, CSSProperties> = {
  pending: {
    display: "flex",
    alignItems: "center",
    gap: "0.5rem",
    fontSize: "0.85rem",
    color: "var(--muted)",
    marginTop: "0.5rem",
  },
  success: {
    fontSize: "0.85rem",
    color: "var(--success)",
    marginTop: "0.5rem",
  },
  error: {
    fontSize: "0.85rem",
    color: "var(--danger)",
    marginTop: "0.5rem",
  },
  link: {
    color: "var(--accent)",
  },
  spinner: {
    display: "inline-block",
    width: "0.8rem",
    height: "0.8rem",
    border: "2px solid var(--border-strong)",
    borderTopColor: "var(--accent)",
    borderRadius: "50%",
    animation: "spin 0.8s linear infinite",
  },
};
