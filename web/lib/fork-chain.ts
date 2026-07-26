import { defineChain } from "viem";
import { NETWORKS } from "@/config/networks";

// Server-safe duplicate of lib/wagmi.ts's `anvilFork` chain definition.
// The API routes (app/api/faucet, app/api/time-warp) need a viem Chain for
// their test clients but must NOT import lib/wagmi.ts directly — that module
// calls RainbowKit's getDefaultConfig() at module scope, which throws when
// evaluated in a server bundle ("Attempted to call getDefaultConfig() from
// the server").
export const anvilFork = defineChain({
  id: 31337,
  name: "Mainnet Fork",
  nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
  rpcUrls: {
    default: { http: [NETWORKS.fork.rpcUrl] },
  },
});
