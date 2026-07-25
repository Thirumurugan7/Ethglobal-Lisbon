"use client";

import type { CSSProperties } from "react";
import type { Hex } from "viem";
import { useWaitForTransactionReceipt } from "wagmi";
import type { NetworkConfig } from "@/config/networks";

export function TxStatus({ hash, net }: { hash?: Hex; net: NetworkConfig }) {
  const receipt = useWaitForTransactionReceipt({ hash });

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
        ✓ confirmed —{" "}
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
    color: "#666",
    marginTop: "0.5rem",
  },
  success: {
    fontSize: "0.85rem",
    color: "#15803d",
    marginTop: "0.5rem",
  },
  error: {
    fontSize: "0.85rem",
    color: "#b91c1c",
    marginTop: "0.5rem",
  },
  link: {
    color: "#2563eb",
  },
  spinner: {
    display: "inline-block",
    width: "0.8rem",
    height: "0.8rem",
    border: "2px solid #ccc",
    borderTopColor: "#2563eb",
    borderRadius: "50%",
    animation: "spin 0.8s linear infinite",
  },
};
