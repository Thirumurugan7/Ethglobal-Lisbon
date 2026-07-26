"use client";

import { createContext, useContext, useMemo, useState, type ReactNode } from "react";
import { NETWORKS, type NetworkConfig } from "@/config/networks";

type NetKey = "sepolia" | "fork";

type NetworkContextValue = {
  netKey: NetKey;
  setNetKey: (key: NetKey) => void;
  net: NetworkConfig;
};

const NetworkContext = createContext<NetworkContextValue | null>(null);

// Lifts the "which network is the studio pointed at" state above the
// dashboard + action panels, so NetworkSwitcher can flip both the UI's data
// source and (via wagmi) the connected wallet's chain in one place.
export function NetworkProvider({ children }: { children: ReactNode }) {
  const [netKey, setNetKey] = useState<NetKey>("sepolia");

  const value = useMemo<NetworkContextValue>(
    () => ({ netKey, setNetKey, net: NETWORKS[netKey] }),
    [netKey],
  );

  return <NetworkContext.Provider value={value}>{children}</NetworkContext.Provider>;
}

export function useNetwork(): NetworkContextValue {
  const ctx = useContext(NetworkContext);
  if (!ctx) throw new Error("useNetwork must be used within a NetworkProvider");
  return ctx;
}
