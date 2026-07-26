"use client";

import { useAccount, useChainId } from "wagmi";
import type { NetworkConfig } from "@/config/networks";

// Shared "is this panel usable right now" gate for the action panels: needs a
// connected wallet on the right chain. Returns a `disabledReason` (or
// undefined when ready) so panels can label their action button consistently
// ("Connect wallet" / "Switch to {net.name}").
export function useNetworkGate(net: NetworkConfig) {
  const { address, isConnected } = useAccount();
  const chainId = useChainId();

  const disabledReason = !isConnected || !address ? "Connect wallet" : chainId !== net.chainId ? `Switch to ${net.name}` : undefined;

  return { address, isConnected, ready: !disabledReason, disabledReason };
}
