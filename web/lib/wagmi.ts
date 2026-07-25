import { getDefaultConfig } from "@rainbow-me/rainbowkit";
import { defineChain } from "viem";
import { sepolia } from "wagmi/chains";
import { NETWORKS } from "@/config/networks";

export const anvilFork = defineChain({
  id: 31337,
  name: "Mainnet Fork",
  nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
  rpcUrls: {
    default: { http: [NETWORKS.fork.rpcUrl] },
  },
});

export const config = getDefaultConfig({
  appName: "Aqua Shared-Collateral Studio",
  // NOTE: placeholder WalletConnect Cloud project id for this studio demo —
  // swap for a real one before any production deployment.
  projectId: "studio-demo",
  chains: [sepolia, anvilFork],
  ssr: true,
});
